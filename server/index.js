import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { clerkMiddleware, clerkClient, getAuth } from '@clerk/express';
import { Storage } from '@google-cloud/storage';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';
import { spawn } from 'child_process';
import Stripe from 'stripe';
import { GoogleAuth } from 'google-auth-library';
import {
  addAgentMemoryEntry,
  checkGenerateAllowed,
  createWorkflowDefinition,
  createWorkflowNodeRun,
  createWorkflowRun,
  createWorkflowVersion,
  createSharedChatSnapshot,
  createGenerateRequest,
  ensureSchema,
  getAgentMemoryForConversations,
  getConversationHistoryPage,
  getWorkflowDefinitionById,
  getWorkflowRunById,
  getPlanByCode,
  getPlanCatalog,
  getRecentAgentMemory,
  getSharedChatSnapshot,
  getSuccessfulVideoRequestsForConversations,
  listWorkflowDefinitions,
  listWorkflowRuns,
  getUserByClerkId,
  getUserByEmail,
  getUserByStripeCustomerId,
  getSubscriptionStatus,
  getTopRatedGeneratePatterns,
  markStripeWebhookEventProcessed,
  markGenerateFailure,
  markGenerateSuccess,
  rateGenerateRequest,
  recordGenerationUsage,
  setUserStripeCustomerId,
  updateWorkflowNodeRun,
  updateWorkflowRunState,
  upsertStripeSubscription,
  upsertUser,
  publishWorkflowVersion,
} from './db.js';

const app = express();
const port = process.env.PORT || 8787;
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
app.set('trust proxy', true);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const skillsDirectory = path.resolve(__dirname, '../skills');

app.use(
  cors({
    origin: clientOrigin,
    credentials: true,
  })
);
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
const jsonParser = express.json({ limit: '12mb' });
app.use((req, res, next) => {
  if (req.path === '/api/stripe/webhook') {
    next();
    return;
  }
  jsonParser(req, res, next);
});
app.use(clerkMiddleware());

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!isStripeReady() || !stripeWebhookSecret) {
    res.status(500).send(stripeConfigError || 'Stripe webhook is not configured.');
    return;
  }

  const signature = req.headers['stripe-signature'];
  if (!signature) {
    res.status(400).send('Missing Stripe signature header');
    return;
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, stripeWebhookSecret);
  } catch (error) {
    res.status(400).send(`Webhook signature verification failed: ${error.message}`);
    return;
  }

  const acceptedEventTypes = new Set([
    'checkout.session.completed',
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
  ]);
  if (!acceptedEventTypes.has(event.type)) {
    res.json({ received: true, ignored: true });
    return;
  }

  const recorded = await markStripeWebhookEventProcessed({
    eventId: event.id,
    eventType: event.type,
    payload: event.data?.object || {},
  });
  if (!recorded) {
    res.json({ received: true, duplicate: true });
    return;
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const fallbackClerkUserId =
        String(session.metadata?.clerk_user_id || '').trim() || String(session.client_reference_id || '').trim();
      const stripeCustomerId = String(session.customer || '');
      if (fallbackClerkUserId && stripeCustomerId) {
        await setUserStripeCustomerId({
          clerkUserId: fallbackClerkUserId,
          stripeCustomerId,
        });
      }
      const stripeSubscriptionId = String(session.subscription || '');
      if (stripeSubscriptionId) {
        const subscription = await stripe.subscriptions.retrieve(stripeSubscriptionId, {
          expand: ['items.data.price'],
        });
        await syncStripeSubscriptionObject({
          subscriptionObject: subscription,
          eventId: event.id,
          eventType: event.type,
          fallbackClerkUserId,
        });
      }
    } else if (
      event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted'
    ) {
      const subscription = event.data.object;
      await syncStripeSubscriptionObject({
        subscriptionObject: subscription,
        eventId: event.id,
        eventType: event.type,
      });
    }
  } catch (error) {
    console.error('Stripe webhook handler error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to process Stripe webhook');
    return;
  }

  res.json({ received: true });
});


const storage = new Storage({
  projectId: process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT,
});
const defaultBlockedCountryCodes = ['RU', 'BY', 'KP', 'IR', 'SY', 'CU', 'SD'];
const configuredBlockedCountries = String(process.env.BLOCKED_COUNTRY_CODES || '')
  .split(',')
  .map((c) => c.trim().toUpperCase())
  .filter(Boolean);
const blockedCountryCodes = new Set(
  configuredBlockedCountries.length > 0 ? configuredBlockedCountries : defaultBlockedCountryCodes
);
const geoBlockEnabled = String(process.env.GEO_BLOCK_ENABLED || 'true') !== 'false';
const stripeSecretKey = String(process.env.STRIPE_SECRET_KEY || '').trim();
const stripeWebhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
const hasValidStripeSecretKey = /^sk_(test|live)_/.test(stripeSecretKey);
const stripe = hasValidStripeSecretKey
  ? new Stripe(stripeSecretKey, {
      apiVersion: '2024-06-20',
    })
  : null;
const stripeConfigError = !stripeSecretKey
  ? 'Stripe is not configured on server'
  : hasValidStripeSecretKey
    ? ''
    : 'Invalid STRIPE_SECRET_KEY format. Expected sk_test_... or sk_live_...';
const PRO_AGENT_BLOCKED_EMAIL_DOMAINS = new Set(['gmail.com', 'hotmail.com', 'apple.com']);
const DUNDAS_EMAIL_DOMAIN = 'dundas.life';
const DUNDAS_DEFAULT_EMAIL_ALLOWLIST = [
  'ahallen@uwaterloo.ca',
  'a49gao@uwaterloo.ca',
];
const DUNDAS_EMAIL_ALLOWLIST = new Set(
  [
    ...DUNDAS_DEFAULT_EMAIL_ALLOWLIST,
    ...String(process.env.DUNDAS_EMAIL_ALLOWLIST || '')
      .split(',')
      .map((email) => String(email || '').trim().toLowerCase())
      .filter(Boolean),
  ].map((email) => String(email || '').trim().toLowerCase())
);
const DUNDAS_TEXT_PATTERN = /\bdundas(?:\s+life|\.life)?\b/i;
const DUNDAS_REFERENCE_SOURCE_QUERIES = [
  { source: 'pinterest', queryPrefix: 'site:pinterest.com/pin OR site:pin.it OR site:i.pinimg.com' },
  { source: 'google_images', queryPrefix: '' },
];
const DUNDAS_REFERENCE_REQUIRED_SOCIAL_SOURCES = ['pinterest'];
const DUNDAS_MAX_REFERENCE_RESULTS = 4;
const dundasImageValidatorTimeoutRaw = Number(process.env.DUNDAS_IMAGE_VALIDATOR_TIMEOUT_MS || 7000);
const dundasImageValidatorMaxCallsRaw = Number(process.env.DUNDAS_IMAGE_VALIDATOR_MAX_CALLS || 12);
const DUNDAS_IMAGE_VALIDATOR_TIMEOUT_MS = Math.max(
  2500,
  Number.isFinite(dundasImageValidatorTimeoutRaw) ? dundasImageValidatorTimeoutRaw : 7000
);
const DUNDAS_IMAGE_VALIDATOR_MAX_CALLS = Math.max(
  DUNDAS_MAX_REFERENCE_RESULTS * 2,
  Number.isFinite(dundasImageValidatorMaxCallsRaw) ? dundasImageValidatorMaxCallsRaw : 12
);
const DUNDAS_REFERENCE_PERSON_ANGLE_QUERIES = [
  'single person selfie head and shoulders natural light',
  'single person upper body portrait with face clearly visible',
  'front camera selfie looking at camera in outdoor balcony natural background',
  'single professional woman or man talking to camera candid',
  'single person vlog style portrait natural daylight eye contact',
  'single person half body phone camera portrait looking at camera no text',
];
const DUNDAS_REFERENCE_NEGATIVE_TOKENS = [
  'logo',
  'logos',
  'watermark',
  'text',
  'subtitle',
  'captions',
  'poster',
  'flyer',
  'infographic',
  'meme',
  'quote',
  'screenshot',
  'vector',
  'illustration',
  'cartoon',
  'graphic',
  'animal',
  'wildlife',
  'mouse',
  'mice',
  'rat',
  'hamster',
  'cat',
  'dog',
  'pet',
  'bird',
  'insect',
  'landscape',
  'cityscape',
  'architecture',
  'interior',
  'car',
  'vehicle',
  'product',
  'street',
  'editorial',
  'fashion',
  'runway',
];
const DUNDAS_REFERENCE_EXCLUSION_PATTERN = /\b(logo|logos|watermark|text|subtitle|captions?|poster|flyer|infographic|meme|quote|screenshot|vector|illustration|cartoon|graphic|banner|thumbnail|icon|overlay)\b/i;
const DUNDAS_REFERENCE_PERSON_PATTERN = /\b(person|people|human|portrait|selfie|headshot|upper body|half body|face|woman|man|girl|boy|adult|professional|model|subject|vlog)\b/i;
const DUNDAS_REFERENCE_STRONG_PERSON_PATTERN = /\b(single person|selfie|headshot|head and shoulders|upper body|half body|face visible|front camera|woman|man|girl|boy|adult|professional|businesswoman|businessman|model|talking to camera)\b/i;
const DUNDAS_REFERENCE_SELFIE_STYLE_PATTERN = /\b(selfie|headshot|head and shoulders|upper body|half body|close[-\s]?up|front camera|vlog|talking to camera|portrait)\b/i;
const DUNDAS_REFERENCE_DIRECT_CAMERA_PATTERN = /\b(looking at camera|eye contact|front camera|selfie|talking to camera|to camera|webcam|vlog|phone camera|camera[-\s]?facing)\b/i;
const DUNDAS_REFERENCE_SELFIE_VIDEO_PATTERN = /\b(selfie|front camera|phone camera|vlog|talking to camera|speaking to camera|self[-\s]?recorded|direct to camera|camera[-\s]?facing|eye contact)\b/i;
const DUNDAS_REFERENCE_STYLE_NEGATIVE_PATTERN = /\b(looking away|side profile|profile view|profile shot|street photography|editorial|fashion shoot|runway|paparazzi|candid street|long shot|wide shot|full body far|from behind|back view)\b/i;
const DUNDAS_REFERENCE_SCENE_NEGATIVE_PATTERN = /\b(sink|drain|pebble|pebbles|stone|stones|pipe|faucet|toilet|bathtub|bathroom fixture|kitchen sink|garbage disposal)\b/i;
const DUNDAS_REFERENCE_NON_PERSON_PATTERN = /\b(mouse|mice|rat|hamster|cat|dog|pet|animal|wildlife|bird|insect|landscape|cityscape|architecture|building|interior|car|vehicle|product|object|document|letter|note|ebook|book|novel|chapter|forum screenshot|tweet|poster)\b/i;
const DUNDAS_REFERENCE_MULTI_PERSON_PATTERN = /\b(crowd|group|groups|wedding party|team photo|family reunion|class photo|many people|multiple people)\b/i;
const PINTEREST_PIN_PATH_PATTERN = /\/pin\//i;
const REDDIT_POST_PATH_PATTERN = /\/r\/[^/]+\/comments\/[^/]+/i;
const REDDIT_REFERENCE_EXCLUSION_PATTERN = /\b(prompt|nanobanana|midjourney|stable diffusion|flux|workflow|tutorial)\b/i;
const REDDIT_REFERENCE_PERSON_PATTERN = /\b(person|people|portrait|selfie|headshot|upper body|half body|candid|lifestyle|woman|man|guy|girl|model|family|couple|pov)\b/i;
const REDDIT_REFERENCE_PREFERRED_SUBREDDITS = new Set([
  'pics',
  'portraits',
  'itookapicture',
  'streetphotography',
  'photography',
]);
const GOOGLE_IMAGES_BLOCKED_DOMAINS = new Set([
  'google.com',
  'gstatic.com',
  'googleusercontent.com',
  'ggpht.com',
  'youtube.com',
  'ytimg.com',
  'reddit.com',
  'redd.it',
]);
const DUNDAS_EMERGENCY_REFERENCE_IMAGE_URLS = [
  'https://images.pexels.com/photos/774909/pexels-photo-774909.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/415829/pexels-photo-415829.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/3760857/pexels-photo-3760857.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/733872/pexels-photo-733872.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/614810/pexels-photo-614810.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/220453/pexels-photo-220453.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/91227/pexels-photo-91227.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/428338/pexels-photo-428338.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1181519/pexels-photo-1181519.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1181686/pexels-photo-1181686.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1181424/pexels-photo-1181424.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1181690/pexels-photo-1181690.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1181722/pexels-photo-1181722.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/2379004/pexels-photo-2379004.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1681010/pexels-photo-1681010.jpeg?auto=compress&cs=tinysrgb&w=1600',
  'https://images.pexels.com/photos/1184572/pexels-photo-1184572.jpeg?auto=compress&cs=tinysrgb&w=1600',
];
const DUNDAS_EMERGENCY_ROTATION_MEMORY_LIMIT = 18;
const dundasRecentEmergencyImageUrlsByUser = new Map();
const GOOGLE_IMAGES_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

const formatTimestamp = (value) =>
  new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const normalizeAgentMode = (value = '') =>
  String(value || '').trim().toLowerCase() === 'pro' ? 'pro' : 'quick';

const toBoolean = (value) => {
  if (typeof value === 'boolean') return value;
  const normalized = String(value || '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
};

const extractEmailDomain = (value = '') => {
  const normalized = String(value || '').trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex < 0 || atIndex === normalized.length - 1) return '';
  return normalized.slice(atIndex + 1).replace(/^www\./, '');
};

const isBlockedProfessionalDomain = (domain = '') => {
  if (!domain) return true;
  if (PRO_AGENT_BLOCKED_EMAIL_DOMAINS.has(domain)) return true;
  for (const blockedDomain of PRO_AGENT_BLOCKED_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${blockedDomain}`)) return true;
  }
  return false;
};

const isProfessionalEmail = (email = '') => {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  return !isBlockedProfessionalDomain(domain);
};

const resolveEffectiveAgentMode = ({ email = '' }) => {
  if (isProfessionalEmail(email)) return 'pro';
  return 'quick';
};

const isDundasLifeEmail = (email = '') => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (normalizedEmail && DUNDAS_EMAIL_ALLOWLIST.has(normalizedEmail)) return true;
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  return domain === DUNDAS_EMAIL_DOMAIN || domain.endsWith(`.${DUNDAS_EMAIL_DOMAIN}`);
};

const detectDundasFromText = (...values) => {
  const combined = values
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join('\n');
  if (!combined) return false;
  return DUNDAS_TEXT_PATTERN.test(combined);
};

const parseGcsUri = (videoUri) => {
  if (!videoUri || !videoUri.startsWith('gs://')) return null;
  const match = videoUri.match(/^gs:\/\/([^/]+)\/(.+)$/);
  if (!match) return null;
  return { bucketName: match[1], objectPath: match[2] };
};

const parseBucketFromOutputUri = () => {
  const outputUri = String(process.env.VERTEX_OUTPUT_GCS_URI || '');
  const parsed = parseGcsUri(outputUri.endsWith('/') ? `${outputUri}placeholder` : `${outputUri}/placeholder`);
  return parsed?.bucketName || null;
};

const parseDataUrl = (value = '') => {
  const match = String(value).match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], 'base64'),
  };
};

const normalizeFirstFrameAspectRatio = (value = '16:9') => {
  const ratio = String(value || '').trim();
  if (ratio === '9:16') return '9:16';
  if (ratio === '1:1') return '1:1';
  return '16:9';
};

const normalizeResolution = (value = '1080p') => {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === '720p' || normalized === '1080p' || normalized === '4k') return normalized;
  return '1080p';
};

const hashToUint32 = (value = '') => {
  const text = String(value || '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const createSeededRandom = (seedValue = '') => {
  let state = hashToUint32(seedValue) || 0x9e3779b9;
  return () => {
    state += 0x6d2b79f5;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), 1 | mixed);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

const shuffleWithSeed = (items = [], seedValue = '') => {
  const list = Array.isArray(items) ? [...items] : [];
  if (list.length < 2) return list;
  const random = createSeededRandom(seedValue);
  for (let index = list.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [list[index], list[swapIndex]] = [list[swapIndex], list[index]];
  }
  return list;
};

const normalizeFallbackRotationUserKey = (value = '') => {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized || 'anonymous';
};

const readRecentEmergencyFallbackImageHistory = (userKey = '') => {
  const history = dundasRecentEmergencyImageUrlsByUser.get(userKey);
  if (!Array.isArray(history)) return [];
  return history
    .map((item) => normalizeHttpUrl(item))
    .filter(Boolean)
    .slice(-DUNDAS_EMERGENCY_ROTATION_MEMORY_LIMIT);
};

const writeRecentEmergencyFallbackImageHistory = (userKey = '', imageUrls = []) => {
  if (!userKey) return;
  const normalizedRecent = readRecentEmergencyFallbackImageHistory(userKey);
  const normalizedIncoming = Array.isArray(imageUrls)
    ? imageUrls.map((item) => normalizeHttpUrl(item)).filter(Boolean)
    : [];
  const merged = normalizedRecent.concat(normalizedIncoming);
  const deduped = [];
  const seen = new Set();
  for (let index = merged.length - 1; index >= 0; index -= 1) {
    const item = merged[index];
    if (!item || seen.has(item)) continue;
    seen.add(item);
    deduped.unshift(item);
    if (deduped.length >= DUNDAS_EMERGENCY_ROTATION_MEMORY_LIMIT) break;
  }
  dundasRecentEmergencyImageUrlsByUser.set(userKey, deduped);
};

const selectEmergencyFallbackImageUrls = ({
  userId = '',
  requestSeed = '',
  limit = DUNDAS_MAX_REFERENCE_RESULTS,
} = {}) => {
  const cappedLimit = Math.max(1, Math.min(8, Number(limit || DUNDAS_MAX_REFERENCE_RESULTS)));
  const userKey = normalizeFallbackRotationUserKey(userId);
  const recent = new Set(readRecentEmergencyFallbackImageHistory(userKey));
  const shuffledPool = shuffleWithSeed(
    DUNDAS_EMERGENCY_REFERENCE_IMAGE_URLS,
    `${String(requestSeed || 'fallback').trim()}:emergency_fallback`
  );
  const prioritizedPool = shuffledPool
    .filter((url) => !recent.has(url))
    .concat(shuffledPool.filter((url) => recent.has(url)));
  const selected = prioritizedPool.slice(0, cappedLimit);
  writeRecentEmergencyFallbackImageHistory(userKey, selected);
  return selected;
};

const normalizeVertexModelId = (value = '') =>
  String(value || '')
    .trim()
    .replace(/^vertexai\//i, '')
    .replace(/^publishers\/google\/models\//i, '')
    .replace(/^models\//i, '')
    .replace(/^google\//i, '')
    .replace(/:predict$/i, '')
    .replace(/:generateContent$/i, '')
    .trim();

const normalizeGeminiModelId = (value = '') => normalizeVertexModelId(value);

const isGeminiImageGenerationModel = (value = '') => {
  const normalized = normalizeVertexModelId(value).toLowerCase();
  if (!normalized.startsWith('gemini-')) return false;
  return normalized.includes('flash-image') || normalized.includes('pro-image');
};

const resolveImageValidatorModelCandidates = () => {
  const configured = [
    process.env.VERTEX_IMAGE_VALIDATOR_MODEL_ID,
    process.env.VERTEX_GEMINI_MODEL_ID,
  ]
    .map((value) => normalizeGeminiModelId(value))
    .filter(Boolean);
  return [
    ...new Set(
      configured.concat([
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash',
        'gemini-1.5-flash',
      ])
    ),
  ];
};

const extractGeminiTextResponse = (payload = {}) => {
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const parts = candidates.flatMap((candidate) =>
    Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
  );
  return parts
    .map((part) => String(part?.text || '').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
};

const parseJsonObjectFromText = (value = '') => {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const candidates = [
    raw,
    raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim(),
    raw.replace(/^```\s*/i, '').replace(/```$/i, '').trim(),
  ].filter(Boolean);
  const objectPattern = /\{[\s\S]*\}/;
  for (const candidate of candidates) {
    const match = candidate.match(objectPattern);
    const toParse = String(match?.[0] || candidate).trim();
    if (!toParse) continue;
    try {
      const parsed = JSON.parse(toParse);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      continue;
    }
  }
  return null;
};

const toBooleanLike = (value) => {
  if (typeof value === 'boolean') return value;
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return null;
  if (['true', 'yes', '1', 'pass'].includes(normalized)) return true;
  if (['false', 'no', '0', 'fail'].includes(normalized)) return false;
  return null;
};

const loadReferenceImageForAnalysis = async ({
  referenceImageUri = '',
  referenceImageMimeType = '',
} = {}) => {
  const normalizedReferenceImageUri = String(referenceImageUri || '').trim();
  const hintedMimeType = normalizeMimeTypeCandidate(referenceImageMimeType);
  if (!normalizedReferenceImageUri) {
    return null;
  }

  const parsedGcs = parseGcsUri(normalizedReferenceImageUri);
  if (parsedGcs) {
    try {
      const file = storage.bucket(parsedGcs.bucketName).file(parsedGcs.objectPath);
      const [buffer] = await file.download();
      if (!buffer?.length || buffer.length > 8 * 1024 * 1024) return null;
      const [metadata] = await file.getMetadata();
      const contentType = normalizeMimeTypeCandidate(metadata?.contentType);
      return {
        buffer,
        mimeType: contentType || hintedMimeType || 'image/jpeg',
      };
    } catch {
      return null;
    }
  }

  const normalizedHttpUrl = normalizeHttpUrl(normalizedReferenceImageUri);
  if (!normalizedHttpUrl) return null;
  try {
    const response = await fetch(normalizedHttpUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
    });
    if (!response.ok) return null;
    const finalImageUrl = normalizeHttpUrl(String(response.url || normalizedHttpUrl).trim()) || normalizedHttpUrl;
    const headerMimeType = String(response.headers.get('content-type') || '').trim();
    const mimeType = resolveRemoteImageMimeType({
      headerMimeType: hintedMimeType || headerMimeType,
      imageUrl: finalImageUrl,
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer?.length || buffer.length > 8 * 1024 * 1024) return null;
    return { buffer, mimeType };
  } catch {
    return null;
  }
};

const deriveReferenceSearchHintWithAgent = async ({
  referenceImageUri = '',
  referenceImageMimeType = '',
  projectId = '',
  location = 'us-central1',
}) => {
  if (!projectId || !referenceImageUri) {
    return {
      searchHint: '',
      styleTags: [],
      confidence: 0,
      reason: 'reference_hint_skipped',
    };
  }
  const loaded = await loadReferenceImageForAnalysis({
    referenceImageUri,
    referenceImageMimeType,
  });
  if (!loaded?.buffer?.length) {
    return {
      searchHint: '',
      styleTags: [],
      confidence: 0,
      reason: 'reference_load_failed',
    };
  }

  try {
    const auth = new GoogleAuth({
      projectId,
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
    const client = await auth.getClient();
    const accessToken = await client.getAccessToken();
    const bearerToken = typeof accessToken === 'string' ? accessToken : accessToken?.token;
    if (!bearerToken) {
      return {
        searchHint: '',
        styleTags: [],
        confidence: 0,
        reason: 'token_unavailable',
      };
    }

    const prompt = [
      'You generate search keywords to find visually similar stock/social reference images.',
      'Do not identify people or infer sensitive traits.',
      'Focus only on visible style elements: framing, pose, background, lighting, wardrobe, camera style.',
      'Return JSON only with keys:',
      'search_hint (string), style_tags (array of strings), confidence (0..1), reason (string).',
      'The search_hint should be concise and optimized for image search.',
      'Prefer terms like: single person, selfie/front camera, head-and-shoulders or upper body, looking at camera, natural background, daylight, no text.',
    ].join('\n');

    const modelCandidates = resolveImageValidatorModelCandidates();
    for (const modelId of modelCandidates) {
      const endpoint = `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/publishers/google/models/${modelId}:generateContent`;
      let response = null;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearerToken}`,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: String(loaded.mimeType || 'image/jpeg').trim() || 'image/jpeg',
                      data: loaded.buffer.toString('base64'),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
            },
          }),
        });
      } catch {
        continue;
      }
      if (!response?.ok) continue;
      const payload = await response.json().catch(() => ({}));
      const responseText = extractGeminiTextResponse(payload);
      const parsed = parseJsonObjectFromText(responseText) || {};
      const searchHint = String(parsed.search_hint || '').trim();
      const styleTagsRaw = Array.isArray(parsed.style_tags) ? parsed.style_tags : [];
      const styleTags = styleTagsRaw
        .map((item) => String(item || '').trim().toLowerCase().replace(/\s+/g, '_'))
        .filter(Boolean)
        .slice(0, 8);
      const confidence = Number(parsed.confidence || 0);
      const reason = String(parsed.reason || '').trim();
      return {
        searchHint,
        styleTags,
        confidence: Number.isFinite(confidence) ? confidence : 0,
        reason,
      };
    }
  } catch {
    return {
      searchHint: '',
      styleTags: [],
      confidence: 0,
      reason: 'reference_hint_error',
    };
  }

  return {
    searchHint: '',
    styleTags: [],
    confidence: 0,
    reason: 'reference_hint_unavailable',
  };
};

const validatePersonPovImageWithAgent = async ({
  imageUrl = '',
  title = '',
  snippet = '',
  projectId = '',
  location = 'us-central1',
}) => {
  const normalizedImageUrl = normalizeHttpUrl(imageUrl);
  if (!normalizedImageUrl || !projectId) {
    return { accepted: null, reason: 'validator_skipped' };
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DUNDAS_IMAGE_VALIDATOR_TIMEOUT_MS);
  try {
    const imageResponse = await fetch(normalizedImageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
      signal: controller.signal,
    });
    if (!imageResponse.ok) {
      return { accepted: null, reason: `image_fetch_${imageResponse.status}` };
    }
    const finalImageUrl = normalizeHttpUrl(String(imageResponse.url || normalizedImageUrl).trim()) || normalizedImageUrl;
    const headerMimeType = String(imageResponse.headers.get('content-type') || '').trim();
    const mimeType = resolveRemoteImageMimeType({
      headerMimeType,
      imageUrl: finalImageUrl,
    });
    const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
    if (!imageBuffer?.length || imageBuffer.length > 4 * 1024 * 1024) {
      return { accepted: null, reason: 'image_payload_unusable' };
    }

    const auth = new GoogleAuth({
      projectId,
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
    const client = await auth.getClient();
    const accessToken = await client.getAccessToken();
    const bearerToken = typeof accessToken === 'string' ? accessToken : accessToken?.token;
    if (!bearerToken) {
      return { accepted: null, reason: 'token_unavailable' };
    }

    const modelCandidates = resolveImageValidatorModelCandidates();
    const evaluatorPrompt = [
      'You validate whether an image can be used as a realistic person POV reference.',
      'Target style: single person selfie-like portrait (head-and-shoulders or upper body), face clearly visible, natural background.',
      'Return only strict JSON with keys: has_person, single_person, face_visible, upper_body_or_headshot, direct_eye_contact, selfie_front_camera, person_pov_fit, text_heavy, confidence, reason.',
      'Rules:',
      '- has_person true only if a real human person is clearly visible in frame.',
      '- single_person true only if one person is the main visible subject.',
      '- face_visible true only if the face is clearly visible.',
      '- upper_body_or_headshot true only if composition is headshot/upper body/half body (not tiny full-body far away).',
      '- direct_eye_contact true only if subject is looking toward camera (not side-looking or looking away).',
      '- selfie_front_camera true only if framing feels selfie/front-camera/vlog style.',
      '- person_pov_fit true only if image is suitable as person/lifestyle/portrait first-frame reference and feels selfie/front-camera friendly.',
      '- Reject side-profile/editorial/street-photography framing even if a person is present.',
      '- text_heavy true for screenshots, notes, webpages, memes, posters, or dominant readable text.',
      '- If no visible person, set has_person=false and person_pov_fit=false.',
      '- If image is mostly objects, animals, documents, or text, reject.',
      `Title hint: ${String(title || '').trim() || 'n/a'}`,
      `Snippet hint: ${String(snippet || '').trim() || 'n/a'}`,
    ]
      .filter(Boolean)
      .join('\n');

    for (const modelId of modelCandidates) {
      const endpoint = `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/publishers/google/models/${modelId}:generateContent`;
      let response = null;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearerToken}`,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: evaluatorPrompt },
                  {
                    inlineData: {
                      mimeType,
                      data: imageBuffer.toString('base64'),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
            },
          }),
          signal: controller.signal,
        });
      } catch {
        continue;
      }
      if (!response?.ok) continue;
      const payload = await response.json().catch(() => ({}));
      const responseText = extractGeminiTextResponse(payload);
      const parsed = parseJsonObjectFromText(responseText) || {};
      const hasPerson = toBooleanLike(parsed.has_person);
      const singlePerson = toBooleanLike(parsed.single_person);
      const faceVisible = toBooleanLike(parsed.face_visible);
      const upperBodyOrHeadshot = toBooleanLike(parsed.upper_body_or_headshot);
      const directEyeContact = toBooleanLike(parsed.direct_eye_contact);
      const selfieFrontCamera = toBooleanLike(parsed.selfie_front_camera);
      const povFit = toBooleanLike(parsed.person_pov_fit);
      const textHeavy = toBooleanLike(parsed.text_heavy);
      const confidence = Number(parsed.confidence || 0);
      const legacyAccepted = hasPerson === true && povFit === true && textHeavy !== true;
      const strictAccepted =
        legacyAccepted &&
        singlePerson === true &&
        faceVisible === true &&
        upperBodyOrHeadshot === true &&
        directEyeContact === true &&
        selfieFrontCamera === true;
      const compatibilityAccepted =
        legacyAccepted &&
        singlePerson === true &&
        faceVisible === true &&
        upperBodyOrHeadshot === true &&
        (
          (directEyeContact === true && selfieFrontCamera == null) ||
          (selfieFrontCamera === true && directEyeContact == null)
        );
      const accepted = strictAccepted || compatibilityAccepted;
      return {
        accepted,
        reason: String(parsed.reason || '').trim(),
        confidence: Number.isFinite(confidence) ? confidence : 0,
        hasPerson: hasPerson === true,
        singlePerson: singlePerson === true,
        faceVisible: faceVisible === true,
        upperBodyOrHeadshot: upperBodyOrHeadshot === true,
        directEyeContact: directEyeContact === true,
        selfieFrontCamera: selfieFrontCamera === true,
        povFit: povFit === true,
        textHeavy: textHeavy === true,
      };
    }
    return { accepted: null, reason: 'validator_model_unavailable' };
  } catch {
    return { accepted: null, reason: 'validator_error' };
  } finally {
    clearTimeout(timeoutId);
  }
};

const stripHtmlTags = (value = '') => String(value || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

const decodeDuckDuckGoUrl = (href = '') => {
  try {
    const absolute = href.startsWith('http') ? href : `https://duckduckgo.com${href}`;
    const parsed = new URL(absolute);
    const redirected = parsed.searchParams.get('uddg');
    return redirected ? decodeURIComponent(redirected) : absolute;
  } catch {
    return href;
  }
};

const searchDuckDuckGo = async (query = '', maxResults = 4) => {
  const normalizedQuery = String(query || '').trim();
  if (!normalizedQuery) return [];
  try {
    const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(normalizedQuery)}`;
    const response = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
    });
    if (!response.ok) return [];
    const html = await response.text();
    const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

    const links = [];
    let match;
    while ((match = linkRegex.exec(html)) !== null && links.length < maxResults) {
      links.push({
        url: decodeDuckDuckGoUrl(match[1]),
        title: stripHtmlTags(match[2]),
      });
    }

    const snippets = [];
    while ((match = snippetRegex.exec(html)) !== null && snippets.length < maxResults) {
      snippets.push(stripHtmlTags(match[1]));
    }

    return links.map((item, index) => ({
      ...item,
      snippet: snippets[index] || '',
    }));
  } catch (error) {
    console.warn('DuckDuckGo search failed:', error instanceof Error ? error.message : String(error));
    return [];
  }
};

const extractDomainFromUrl = (value = '') => {
  try {
    return new URL(String(value || '')).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

const isPinterestPinCandidateUrl = (value = '') => {
  try {
    const parsed = new URL(String(value || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = String(parsed.pathname || '').toLowerCase();
    if (host === 'pin.it' || host.endsWith('.pin.it')) return true;
    if (host === 'i.pinimg.com' || host.endsWith('.pinimg.com')) return true;
    if (host === 'pinterest.com' || host.endsWith('.pinterest.com')) {
      return PINTEREST_PIN_PATH_PATTERN.test(path);
    }
    return false;
  } catch {
    return false;
  }
};

const isPinterestDomain = (value = '') => {
  const host = String(value || '').toLowerCase().replace(/^www\./, '');
  return host === 'pinterest.com' || host.endsWith('.pinterest.com') || host === 'pin.it' || host.endsWith('.pin.it') || host === 'i.pinimg.com' || host.endsWith('.pinimg.com');
};

const normalizeHttpUrl = (value = '', baseUrl = '') => {
  const candidate = String(value || '').trim();
  if (!candidate) return '';
  try {
    const resolved = baseUrl ? new URL(candidate, baseUrl) : new URL(candidate);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return '';
    return resolved.toString();
  } catch {
    return '';
  }
};

const extractHtmlMetaTag = (html = '', property = '') => {
  const escaped = String(property || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return '';
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${escaped}["'][^>]*>`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = String(html || '').match(pattern);
    if (match?.[1]) return stripHtmlTags(match[1]).trim();
  }
  return '';
};

const extractTitleFromHtml = (html = '') => {
  const match = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? stripHtmlTags(match[1]).trim() : '';
};

const decodeHtmlEntityString = (value = '') =>
  String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#x3A;/gi, ':')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, '\'');

const isRedditDomain = (value = '') => {
  const host = String(value || '').toLowerCase().replace(/^www\./, '');
  return host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it' || host.endsWith('.redd.it');
};

const isPinImgDomain = (value = '') => {
  const host = String(value || '').toLowerCase().replace(/^www\./, '');
  return host === 'i.pinimg.com' || host.endsWith('.pinimg.com');
};

const buildRedditJsonEndpoint = (value = '') => {
  try {
    const parsed = new URL(String(value || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!(host === 'reddit.com' || host.endsWith('.reddit.com'))) return '';
    const pathname = String(parsed.pathname || '').replace(/\/+$/, '');
    if (!REDDIT_POST_PATH_PATTERN.test(pathname)) return '';
    const jsonPath = pathname.endsWith('.json') ? pathname : `${pathname}.json`;
    const query = parsed.searchParams.toString();
    return `${parsed.origin}${jsonPath}${query ? `?${query}&raw_json=1` : '?raw_json=1'}`;
  } catch {
    return '';
  }
};

const pickFirstValidImageUrl = (values = [], baseUrl = '', { requirePinImg = false } = {}) => {
  for (const raw of values) {
    const decoded = decodeHtmlEntityString(String(raw || '').trim());
    const normalized = normalizeHttpUrl(decoded, baseUrl);
    if (!normalized || !isLikelyReferenceImageUrl(normalized)) continue;
    if (requirePinImg && !isPinImgDomain(extractDomainFromUrl(normalized))) continue;
    return normalized;
  }
  return '';
};

const extractRedditPreviewFromPayload = (payload = null, sourcePageUrl = '') => {
  const postData = Array.isArray(payload)
    ? payload?.[0]?.data?.children?.[0]?.data
    : payload?.data?.children?.[0]?.data;
  if (!postData || typeof postData !== 'object') return '';
  const candidateUrls = [
    postData.url_overridden_by_dest,
    postData.url,
    postData.preview?.images?.[0]?.source?.url,
    postData.thumbnail,
  ];
  const mediaMetadata = postData.media_metadata && typeof postData.media_metadata === 'object'
    ? Object.values(postData.media_metadata)
    : [];
  for (const mediaItem of mediaMetadata) {
    candidateUrls.push(mediaItem?.s?.u, mediaItem?.s?.gif, mediaItem?.p?.[0]?.u);
  }
  return pickFirstValidImageUrl(candidateUrls, sourcePageUrl);
};

const fetchPinterestOEmbedPreviewImage = async (sourcePageUrl = '') => {
  const normalizedPageUrl = normalizeHttpUrl(sourcePageUrl);
  if (!normalizedPageUrl) return '';
  try {
    const endpoint = `https://www.pinterest.com/oembed.json?url=${encodeURIComponent(normalizedPageUrl)}`;
    const response = await fetch(endpoint, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
    });
    if (!response.ok) return '';
    const payload = await response.json();
    const thumbnailCandidate = pickFirstValidImageUrl(
      [payload?.thumbnail_url],
      normalizedPageUrl,
      { requirePinImg: true }
    );
    if (thumbnailCandidate) return thumbnailCandidate;
    const embedImageCandidate = extractFirstImageFromHtml(String(payload?.html || ''), normalizedPageUrl);
    if (!embedImageCandidate) return '';
    if (!isPinImgDomain(extractDomainFromUrl(embedImageCandidate))) return '';
    return embedImageCandidate;
  } catch {
    return '';
  }
};

const fetchRedditPostPreviewImage = async (sourcePageUrl = '') => {
  const normalizedPageUrl = normalizeHttpUrl(sourcePageUrl);
  if (!normalizedPageUrl) return '';
  const redditJsonUrl = buildRedditJsonEndpoint(normalizedPageUrl);
  if (!redditJsonUrl) return '';
  try {
    const response = await fetch(redditJsonUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
        Accept: 'application/json',
      },
    });
    if (!response.ok) return '';
    const payload = await response.json();
    return extractRedditPreviewFromPayload(payload, normalizedPageUrl);
  } catch {
    return '';
  }
};

const fetchRedditOEmbedPreviewImage = async (sourcePageUrl = '') => {
  const normalizedPageUrl = normalizeHttpUrl(sourcePageUrl);
  if (!normalizedPageUrl) return '';
  try {
    const endpoint = `https://www.reddit.com/oembed?url=${encodeURIComponent(normalizedPageUrl)}&format=json`;
    const response = await fetch(endpoint, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
    });
    if (!response.ok) return '';
    const payload = await response.json();
    return pickFirstValidImageUrl([payload?.thumbnail_url], normalizedPageUrl);
  } catch {
    return '';
  }
};

const searchRedditReferencePosts = async ({ query = '', maxResults = 12 } = {}) => {
  const normalizedQuery = String(query || '').trim();
  if (!normalizedQuery) return [];
  const cappedLimit = Math.max(1, Math.min(40, Number(maxResults || 12)));
  const endpoints = [
    `https://www.reddit.com/search.json?q=${encodeURIComponent(normalizedQuery)}&sort=relevance&limit=${cappedLimit}&type=link&raw_json=1`,
    ...Array.from(REDDIT_REFERENCE_PREFERRED_SUBREDDITS).map((subreddit) =>
      `https://www.reddit.com/r/${encodeURIComponent(subreddit)}/search.json?q=${encodeURIComponent(normalizedQuery)}&restrict_sr=on&sort=relevance&limit=8&type=link&raw_json=1`
    ),
  ];
  const references = [];
  const seenPermalinks = new Set();
  for (const endpoint of endpoints) {
    if (references.length >= cappedLimit) break;
    let payload = null;
    try {
      const response = await fetch(endpoint, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
          Accept: 'application/json',
        },
      });
      if (!response.ok) continue;
      const rawText = await response.text();
      try {
        payload = JSON.parse(rawText);
      } catch {
        continue;
      }
    } catch {
      continue;
    }
    const rows = Array.isArray(payload?.data?.children) ? payload.data.children : [];
    for (const row of rows) {
      if (references.length >= cappedLimit) break;
      const post = row?.data && typeof row.data === 'object' ? row.data : null;
      if (!post) continue;
      if (Boolean(post?.over_18)) continue;
      const hasImagePreview = Boolean(
        post?.post_hint === 'image' ||
        post?.preview?.images?.[0]?.source?.url ||
        post?.url_overridden_by_dest ||
        post?.url
      );
      if (!hasImagePreview) continue;
      const permalink = normalizeHttpUrl(post?.permalink ? `https://www.reddit.com${post.permalink}` : '');
      if (!permalink || !REDDIT_POST_PATH_PATTERN.test(new URL(permalink).pathname)) continue;
      const permalinkKey = permalink.toLowerCase();
      if (seenPermalinks.has(permalinkKey)) continue;
      const title = String(post?.title || '').trim();
      const snippet = String(post?.selftext || post?.subreddit_name_prefixed || '').replace(/\s+/g, ' ').trim();
      if (REDDIT_REFERENCE_EXCLUSION_PATTERN.test(`${title} ${snippet}`)) continue;
      const personCueScore = scoreLikelyPersonReference({
        title,
        snippet,
        url: permalink,
        imageUrl: String(post?.url_overridden_by_dest || post?.url || '').trim(),
      });
      if (personCueScore < 4) continue;
      const candidatePreviewImageUrl = pickFirstValidImageUrl(
        [
          post?.preview?.images?.[0]?.source?.url,
          post?.thumbnail,
          post?.url_overridden_by_dest,
          post?.url,
        ],
        permalink
      );
      if (!candidatePreviewImageUrl) continue;
      const previewScore = scoreLikelyPersonReference({
        title,
        snippet,
        url: permalink,
        imageUrl: candidatePreviewImageUrl,
      });
      if (!isLikelyCleanPersonReference({
        title,
        snippet,
        url: permalink,
        imageUrl: candidatePreviewImageUrl,
      }) && previewScore < 6) continue;
      seenPermalinks.add(permalinkKey);
      references.push({
        source: 'reddit',
        title: title || 'Reddit reference',
        url: permalink,
        domain: 'reddit.com',
        snippet,
        candidatePreviewImageUrl,
        sourcePageUrl: permalink,
      });
    }
  }
  return references;
};

const isLikelyReferenceImageUrl = (value = '') => {
  const normalized = String(value || '').toLowerCase();
  if (!normalized) return false;
  if (normalized.includes('logo') || normalized.includes('favicon') || normalized.includes('sprite')) return false;
  return /\.(png|jpe?g|webp|avif)(\?|#|$)/i.test(normalized) || normalized.includes('i.pinimg.com');
};

const isGoogleImagesBlockedDomain = (value = '') => {
  const host = String(value || '').toLowerCase().replace(/^www\./, '');
  if (!host) return true;
  for (const blocked of GOOGLE_IMAGES_BLOCKED_DOMAINS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
};

const decodeGoogleEscapedUrl = (value = '') => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return decodeHtmlEntityString(
    raw
      .replace(/\\u003d/gi, '=')
      .replace(/\\u0026/gi, '&')
      .replace(/\\u002f/gi, '/')
      .replace(/\\\//g, '/')
  );
};

const extractGoogleImageUrlsFromHtml = (html = '', maxResults = 24) => {
  const source = String(html || '');
  if (!source) return [];
  const limit = Math.max(1, Math.min(80, Number(maxResults || 24)));
  const candidates = new Set();
  const patterns = [
    /https?:\/\/[^\s"'<>\\]+/gi,
    /https?:\\\/\\\/[^\s"'<>\\]+/gi,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const decoded = decodeGoogleEscapedUrl(match?.[0] || '');
      const normalized = normalizeHttpUrl(decoded);
      if (!normalized) continue;
      if (!isLikelyReferenceImageUrl(normalized)) continue;
      const domain = extractDomainFromUrl(normalized);
      if (!domain || isGoogleImagesBlockedDomain(domain)) continue;
      candidates.add(normalized);
      if (candidates.size >= limit) break;
    }
    if (candidates.size >= limit) break;
  }
  return Array.from(candidates);
};

const searchGoogleImages = async (query = '', maxResults = 10, { seed = '' } = {}) => {
  const normalizedQuery = String(query || '').trim();
  if (!normalizedQuery) return [];
  const cappedLimit = Math.max(1, Math.min(24, Number(maxResults || 10)));
  const baseQuery = `${normalizedQuery} -logo -watermark -text -meme -poster -screenshot`;
  const requestSeed = String(seed || `${baseQuery}:${Date.now()}:${Math.random()}`).trim();
  const startOffsets = shuffleWithSeed([0, 10, 20, 30], `${requestSeed}:offsets`).slice(0, 3);
  const endpoints = [];
  for (const offset of startOffsets) {
    endpoints.push(`https://www.google.com/search?q=${encodeURIComponent(baseQuery)}&tbm=isch&hl=en&start=${offset}`);
    endpoints.push(`https://www.google.com/search?q=${encodeURIComponent(baseQuery)}&hl=en&udm=2&start=${offset}`);
  }
  const seen = new Set();
  const results = [];
  for (const endpoint of endpoints) {
    if (results.length >= cappedLimit) break;
    let html = '';
    try {
      const response = await fetch(endpoint, {
        headers: {
          'User-Agent': GOOGLE_IMAGES_USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (!response.ok) continue;
      html = await response.text();
    } catch {
      continue;
    }
    const imageUrls = extractGoogleImageUrlsFromHtml(html, cappedLimit * 3);
    for (const imageUrl of imageUrls) {
      if (results.length >= cappedLimit) break;
      const key = String(imageUrl || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const domain = extractDomainFromUrl(imageUrl);
      const personCueScore = scoreLikelyPersonReference({
        title: 'Google Images reference',
        snippet: normalizedQuery,
        url: imageUrl,
        imageUrl,
      });
      if (personCueScore < 3) continue;
      results.push({
        source: 'google_images',
        title: 'Google Images reference',
        url: imageUrl,
        domain: domain || 'image',
        snippet: normalizedQuery,
        candidatePreviewImageUrl: imageUrl,
        sourcePageUrl: imageUrl,
      });
    }
  }
  return results;
};

const scoreLikelyPersonReference = ({
  title = '',
  snippet = '',
  url = '',
  imageUrl = '',
} = {}) => {
  const combined = [title, snippet, url, imageUrl]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!combined) return 0;
  if (DUNDAS_REFERENCE_EXCLUSION_PATTERN.test(combined)) return -10;
  let score = 0;
  const hasStrongPerson = DUNDAS_REFERENCE_STRONG_PERSON_PATTERN.test(combined);
  const hasSelfieStyle = DUNDAS_REFERENCE_SELFIE_STYLE_PATTERN.test(combined);
  const hasDirectCamera =
    DUNDAS_REFERENCE_DIRECT_CAMERA_PATTERN.test(combined) ||
    DUNDAS_REFERENCE_SELFIE_VIDEO_PATTERN.test(combined);
  if (hasStrongPerson) score += 6;
  if (hasSelfieStyle) score += 4;
  if (hasDirectCamera) score += 5;
  if (REDDIT_REFERENCE_PERSON_PATTERN.test(combined)) score += 2;
  if (DUNDAS_REFERENCE_PERSON_PATTERN.test(combined)) score += 1;
  if (!hasDirectCamera) score -= 2;
  if (DUNDAS_REFERENCE_NON_PERSON_PATTERN.test(combined)) score -= 7;
  if (DUNDAS_REFERENCE_MULTI_PERSON_PATTERN.test(combined)) score -= 4;
  if (DUNDAS_REFERENCE_STYLE_NEGATIVE_PATTERN.test(combined)) score -= 8;
  return score;
};

const hasStrongSelfiePersonCue = ({
  title = '',
  snippet = '',
  url = '',
  imageUrl = '',
} = {}) => {
  const combined = [title, snippet, url, imageUrl]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!combined) return false;
  if (DUNDAS_REFERENCE_EXCLUSION_PATTERN.test(combined)) return false;
  if (DUNDAS_REFERENCE_NON_PERSON_PATTERN.test(combined)) return false;
  if (DUNDAS_REFERENCE_MULTI_PERSON_PATTERN.test(combined)) return false;
  if (DUNDAS_REFERENCE_STYLE_NEGATIVE_PATTERN.test(combined)) return false;
  const hasStrongPerson = DUNDAS_REFERENCE_STRONG_PERSON_PATTERN.test(combined);
  const hasSelfieStyle = DUNDAS_REFERENCE_SELFIE_STYLE_PATTERN.test(combined);
  const hasDirectCamera =
    DUNDAS_REFERENCE_DIRECT_CAMERA_PATTERN.test(combined) ||
    DUNDAS_REFERENCE_SELFIE_VIDEO_PATTERN.test(combined);
  return hasStrongPerson && hasSelfieStyle && hasDirectCamera;
};

const isLikelyCleanPersonReference = ({
  title = '',
  snippet = '',
  url = '',
  imageUrl = '',
} = {}) => {
  const score = scoreLikelyPersonReference({ title, snippet, url, imageUrl });
  if (score < 9) return false;
  return hasStrongSelfiePersonCue({ title, snippet, url, imageUrl });
};

const extractFirstImageFromHtml = (html = '', baseUrl = '') => {
  const source = String(html || '');
  if (!source) return '';
  const candidates = [];

  const imageMeta = decodeHtmlEntityString(
    extractHtmlMetaTag(source, 'og:image') || extractHtmlMetaTag(source, 'twitter:image')
  );
  if (imageMeta) candidates.push(imageMeta);

  const imgTagRegex = /<img[^>]+src=["']([^"']+)["']/gi;
  let imgTagMatch;
  while ((imgTagMatch = imgTagRegex.exec(source)) !== null && candidates.length < 24) {
    candidates.push(decodeHtmlEntityString(String(imgTagMatch[1] || '').trim()));
  }

  const absoluteImageRegex = /https?:\/\/[^"'\s<>]+/gi;
  let absoluteMatch;
  while ((absoluteMatch = absoluteImageRegex.exec(source)) !== null && candidates.length < 48) {
    const candidate = decodeHtmlEntityString(String(absoluteMatch[0] || '').trim());
    if (!candidate) continue;
    if (!isLikelyReferenceImageUrl(candidate)) continue;
    candidates.push(candidate);
  }

  const seen = new Set();
  for (const raw of candidates) {
    const normalized = normalizeHttpUrl(raw, baseUrl);
    if (!normalized) continue;
    if (!isLikelyReferenceImageUrl(normalized)) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    return normalized;
  }
  return '';
};

const fetchUrlMetadata = async (url = '') => {
  const normalized = normalizeHttpUrl(url);
  if (!normalized) return {};
  try {
    const response = await fetch(normalized, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
    });
    if (!response.ok) return {};
    const finalUrl = normalizeHttpUrl(String(response.url || '').trim() || normalized, normalized);
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('image/')) {
      return {
        title: '',
        description: '',
        image: finalUrl || normalized,
      };
    }
    if (!contentType.includes('text/html')) return {};
    const html = await response.text();
    const metaImageCandidate =
      extractHtmlMetaTag(html, 'og:image') ||
      extractHtmlMetaTag(html, 'og:image:secure_url') ||
      extractHtmlMetaTag(html, 'twitter:image') ||
      extractHtmlMetaTag(html, 'twitter:image:src');
    const metaImage = normalizeHttpUrl(
      decodeHtmlEntityString(metaImageCandidate),
      finalUrl || normalized
    );
    return {
      title: extractTitleFromHtml(html),
      description: extractHtmlMetaTag(html, 'og:description') || extractHtmlMetaTag(html, 'description'),
      image: metaImage || extractFirstImageFromHtml(html, finalUrl || normalized),
    };
  } catch {
    return {};
  }
};

const collectDundasVisualReferences = async ({
  prompt = '',
  userResponse = '',
  previousPlan = '',
  referenceSearchHint = '',
  referenceStyleTags = [],
  preferGoogleImages = false,
  userId = '',
  bucketName = '',
  apiBaseUrl = '',
  projectId = '',
  location = 'us-central1',
}) => {
  const seed = [prompt, userResponse, previousPlan, referenceSearchHint]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
  const normalizedSeed = seed || 'dundas life insurance client story';
  const normalizedReferenceHint = String(referenceSearchHint || '').trim();
  const normalizedReferenceTags = Array.isArray(referenceStyleTags)
    ? referenceStyleTags.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 8)
    : [];
  const referenceTagHint = normalizedReferenceTags.join(' ');
  const requestSeed = `${normalizedSeed}|${Date.now()}|${Math.random()}`;
  const naturalSettingSuffix = 'realistic single person front-facing selfie video still portrait upper body face visible direct eye contact natural background no text';
  const exclusionSuffix = DUNDAS_REFERENCE_NEGATIVE_TOKENS.map((token) => `-${token}`).join(' ');
  const sampledAngleQueries = shuffleWithSeed(
    DUNDAS_REFERENCE_PERSON_ANGLE_QUERIES,
    `${requestSeed}:angles`
  ).slice(0, 3);

  const collected = [];
  const sourcePriority = preferGoogleImages
    ? new Map([
      ['google_images', 0],
      ['pinterest', 1],
    ])
    : new Map([
      ['pinterest', 0],
      ['google_images', 1],
    ]);
  const sourceTargetMinimums = preferGoogleImages
    ? new Map([
      ['google_images', 2],
      ['pinterest', 0],
    ])
    : new Map(
      DUNDAS_REFERENCE_REQUIRED_SOCIAL_SOURCES.map((source) => [source, 1])
    );
  const queryVariants = Array.from(new Set([
    `${normalizedSeed} ${naturalSettingSuffix}`.trim(),
    `${normalizedSeed} single person selfie speaking to camera front camera natural light no text`.trim(),
    'single person head and shoulders selfie portrait looking at camera phone camera natural background no text'.trim(),
    'single person upper body selfie video still direct eye contact natural daylight no text'.trim(),
    normalizedReferenceHint
      ? `${normalizedReferenceHint} single person selfie portrait looking at camera natural background no text`
      : '',
    normalizedReferenceHint
      ? `${normalizedSeed} ${normalizedReferenceHint} no text`
      : '',
    referenceTagHint
      ? `${normalizedSeed} ${referenceTagHint} single person selfie portrait looking at camera no text`
      : '',
    ...sampledAngleQueries.map((angle) => `${normalizedSeed} ${String(angle || '').trim()} no text`.trim()),
  ].filter(Boolean)));
  const rotatedQueryVariants = shuffleWithSeed(queryVariants, `${requestSeed}:queries`);
  const googleQueryVariants = shuffleWithSeed(rotatedQueryVariants, `${requestSeed}:google_queries`)
    .slice(0, preferGoogleImages ? 5 : 3);
  for (const sourceConfig of DUNDAS_REFERENCE_SOURCE_QUERIES) {
    const queryVariantsForSource =
      sourceConfig.source === 'google_images' ? googleQueryVariants : rotatedQueryVariants;
    for (const queryBase of queryVariantsForSource) {
      if (sourceConfig.source === 'google_images') {
        const googleResults = await searchGoogleImages(queryBase, preferGoogleImages ? 18 : 12, {
          seed: `${requestSeed}:google:${queryBase}`,
        });
        for (const item of googleResults) {
          const url = normalizeHttpUrl(String(item?.url || '').trim());
          if (!url) continue;
          const domain = extractDomainFromUrl(url);
          if (!domain || isGoogleImagesBlockedDomain(domain)) continue;
          collected.push({
            source: 'google_images',
            title: String(item?.title || 'Google Images reference').trim(),
            url,
            domain,
            snippet: String(item?.snippet || '').trim(),
            candidatePreviewImageUrl: String(item?.candidatePreviewImageUrl || url).trim(),
            sourcePageUrl: String(item?.sourcePageUrl || url).trim(),
          });
        }
        continue;
      }
      const query = `${sourceConfig.queryPrefix} ${queryBase} ${exclusionSuffix}`.trim();
      const results = await searchDuckDuckGo(query, 10);
      for (const item of results) {
        const url = normalizeHttpUrl(String(item?.url || '').trim());
        if (!url) continue;
        const domain = extractDomainFromUrl(url);
        if (!domain) continue;
        if (sourceConfig.source === 'pinterest') {
          if (!isPinterestDomain(domain)) continue;
          if (!isPinterestPinCandidateUrl(url)) continue;
        }
        const title = String(item?.title || 'Reference').trim();
        const snippet = String(item?.snippet || '').trim();
        collected.push({
          source: sourceConfig.source,
          title,
          url,
          domain,
          snippet,
        });
      }
    }
  }

  const deduped = [];
  const seen = new Set();
  const prioritizedCollected = shuffleWithSeed(collected, `${requestSeed}:collected`).sort((a, b) => {
    const aPriority = Number(sourcePriority.get(String(a?.source || '').toLowerCase()) ?? 9);
    const bPriority = Number(sourcePriority.get(String(b?.source || '').toLowerCase()) ?? 9);
    return aPriority - bPriority;
  });
  for (const item of prioritizedCollected) {
    const key = item.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= DUNDAS_MAX_REFERENCE_RESULTS * 12) break;
  }

  const resolvePreviewImageForItem = async ({ item = {}, metadataImage = '' }) => {
    const source = String(item?.source || '').trim().toLowerCase();
    const sourcePageUrl = String(item?.url || '').trim();
    const candidatePreviewImageUrl = pickFirstValidImageUrl(
      [item?.candidatePreviewImageUrl],
      sourcePageUrl,
      { requirePinImg: source === 'pinterest' }
    );
    if (candidatePreviewImageUrl) return candidatePreviewImageUrl;
    const metadataCandidate = pickFirstValidImageUrl([metadataImage], sourcePageUrl, {
      requirePinImg: source === 'pinterest',
    });
    if (metadataCandidate) return metadataCandidate;
    if (source === 'pinterest') {
      return fetchPinterestOEmbedPreviewImage(sourcePageUrl);
    }
    if (source === 'reddit') {
      const redditPreview = await fetchRedditPostPreviewImage(sourcePageUrl);
      if (redditPreview) return redditPreview;
      return fetchRedditOEmbedPreviewImage(sourcePageUrl);
    }
    return '';
  };

  const candidateHasStrongSelfieCue = (candidate = {}) =>
    hasStrongSelfiePersonCue({
      title: String(candidate?.title || '').trim(),
      snippet: String(candidate?.snippet || '').trim(),
      url: String(candidate?.sourcePageUrl || candidate?.url || '').trim(),
      imageUrl: String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim(),
    });
  const candidateHasRelaxedPersonCue = (candidate = {}) => {
    const title = String(candidate?.title || '').trim();
    const snippet = String(candidate?.snippet || '').trim();
    const url = String(candidate?.sourcePageUrl || candidate?.url || '').trim();
    const imageUrl = String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim();
    const combined = [title, snippet, url, imageUrl]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!combined) return false;
    if (DUNDAS_REFERENCE_EXCLUSION_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_NON_PERSON_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_MULTI_PERSON_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_STYLE_NEGATIVE_PATTERN.test(combined)) return false;
    const hasDirectCamera =
      DUNDAS_REFERENCE_DIRECT_CAMERA_PATTERN.test(combined) ||
      DUNDAS_REFERENCE_SELFIE_VIDEO_PATTERN.test(combined);
    const hasPerson =
      DUNDAS_REFERENCE_STRONG_PERSON_PATTERN.test(combined) ||
      DUNDAS_REFERENCE_PERSON_PATTERN.test(combined) ||
      REDDIT_REFERENCE_PERSON_PATTERN.test(combined);
    return hasDirectCamera && hasPerson;
  };
  const candidatePassesMinimumHumanFilter = (candidate = {}) => {
    const title = String(candidate?.title || '').trim();
    const snippet = String(candidate?.snippet || '').trim();
    const url = String(candidate?.sourcePageUrl || candidate?.url || '').trim();
    const imageUrl = String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim();
    const combined = [title, snippet, url, imageUrl]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!combined) return false;
    if (DUNDAS_REFERENCE_EXCLUSION_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_NON_PERSON_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_MULTI_PERSON_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_SCENE_NEGATIVE_PATTERN.test(combined)) return false;
    const hasDirectCamera =
      DUNDAS_REFERENCE_DIRECT_CAMERA_PATTERN.test(combined) ||
      DUNDAS_REFERENCE_SELFIE_VIDEO_PATTERN.test(combined);
    const hasPerson =
      DUNDAS_REFERENCE_STRONG_PERSON_PATTERN.test(combined) ||
      DUNDAS_REFERENCE_PERSON_PATTERN.test(combined) ||
      REDDIT_REFERENCE_PERSON_PATTERN.test(combined);
    const hasSelfieStyle = DUNDAS_REFERENCE_SELFIE_STYLE_PATTERN.test(combined);
    const score = Number(scoreLikelyPersonReference({ title, snippet, url, imageUrl }) || 0);
    return score >= 6 && hasDirectCamera && hasPerson && hasSelfieStyle;
  };
  const candidatePassesBroadPersonFilter = (candidate = {}) => {
    const source = String(candidate?.source || '').trim().toLowerCase();
    const title = String(candidate?.title || '').trim();
    const snippet = String(candidate?.snippet || '').trim();
    const url = String(candidate?.sourcePageUrl || candidate?.url || '').trim();
    const imageUrl = String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim();
    const combined = [title, snippet, url, imageUrl]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!combined) return false;
    if (DUNDAS_REFERENCE_EXCLUSION_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_NON_PERSON_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_MULTI_PERSON_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_SCENE_NEGATIVE_PATTERN.test(combined)) return false;
    if (DUNDAS_REFERENCE_STYLE_NEGATIVE_PATTERN.test(combined)) return false;
    const score = Number(scoreLikelyPersonReference({ title, snippet, url, imageUrl }) || 0);
    const hasPerson =
      DUNDAS_REFERENCE_STRONG_PERSON_PATTERN.test(combined) ||
      DUNDAS_REFERENCE_PERSON_PATTERN.test(combined) ||
      REDDIT_REFERENCE_PERSON_PATTERN.test(combined);
    if (source === 'google_images') {
      return score >= 5;
    }
    return score >= 6 && hasPerson;
  };
  const candidatePassesEmergencyVisualFilter = (candidate = {}) => {
    if (!candidatePassesBroadPersonFilter(candidate)) return false;
    const title = String(candidate?.title || '').trim();
    const snippet = String(candidate?.snippet || '').trim();
    const url = String(candidate?.sourcePageUrl || candidate?.url || '').trim();
    const imageUrl = String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim();
    const source = String(candidate?.source || '').trim().toLowerCase();
    const score = Number(scoreLikelyPersonReference({ title, snippet, url, imageUrl }) || 0);
    if (source === 'google_images') return score >= 5;
    if (score < 7) return false;
    return (
      hasStrongSelfiePersonCue({ title, snippet, url, imageUrl }) ||
      candidateHasRelaxedPersonCue(candidate)
    );
  };

  const enrichedWithPreviewRaw = await Promise.all(
    deduped.map(async (item) => {
      const directUrl = normalizeHttpUrl(String(item.url || '').trim());
      const directDomain = extractDomainFromUrl(directUrl);
      const canUseDirectImage = Boolean(
        directUrl &&
        isLikelyReferenceImageUrl(directUrl) &&
        (item.source !== 'pinterest' || isPinImgDomain(directDomain))
      );
      if (canUseDirectImage) {
        const personCueScore = scoreLikelyPersonReference({
          title: item.title,
          snippet: item.snippet,
          url: directUrl,
          imageUrl: directUrl,
        });
        const strictFromDirect =
          personCueScore >= 9 &&
          hasStrongSelfiePersonCue({
            title: item.title,
            snippet: item.snippet,
            url: directUrl,
            imageUrl: directUrl,
          });
        return {
          ...item,
          title: String(item.title || 'Reference').trim(),
          snippet: String(item.snippet || '').trim(),
          previewImageUrl: directUrl,
          sourceImageUrl: directUrl,
          sourcePageUrl: directUrl,
          personCueScore,
          isStrictMatch: strictFromDirect,
        };
      }
      const metadata = await fetchUrlMetadata(item.url);
      const title = String(item.title || metadata.title || 'Reference').trim();
      const snippet = String(item.snippet || metadata.description || '').trim();
      const previewImageUrl = await resolvePreviewImageForItem({
        item,
        metadataImage: metadata.image || '',
      });
      if (!previewImageUrl) {
        return null;
      }
      const personCueScore = scoreLikelyPersonReference({
        title,
        snippet,
        url: item.url,
        imageUrl: previewImageUrl,
      });
      const isStrictMatch =
        personCueScore >= 9 &&
        hasStrongSelfiePersonCue({
          title,
          snippet,
          url: item.url,
          imageUrl: previewImageUrl,
        });
      return {
        ...item,
        title,
        snippet,
        previewImageUrl,
        sourceImageUrl: previewImageUrl,
        sourcePageUrl: item.url,
        personCueScore,
        isStrictMatch,
      };
    })
  );
  let enrichedCandidates = enrichedWithPreviewRaw.filter(Boolean);
  const strictCandidates = enrichedCandidates.filter((item) => Boolean(item?.isStrictMatch));
  const candidatePool = strictCandidates.length > 0 ? strictCandidates : enrichedCandidates;
  const orderedCandidates = shuffleWithSeed(candidatePool, `${requestSeed}:candidate_pool`).sort((a, b) => {
    const aPriority = Number(sourcePriority.get(String(a?.source || '').toLowerCase()) ?? 9);
    const bPriority = Number(sourcePriority.get(String(b?.source || '').toLowerCase()) ?? 9);
    if (aPriority !== bPriority) return aPriority - bPriority;
    if (Boolean(a?.isStrictMatch) !== Boolean(b?.isStrictMatch)) {
      return a?.isStrictMatch ? -1 : 1;
    }
    const aScore = Number(a?.personCueScore || 0);
    const bScore = Number(b?.personCueScore || 0);
    const aTieBreaker = hashToUint32(`${requestSeed}:${String(a?.url || a?.previewImageUrl || '')}`);
    const bTieBreaker = hashToUint32(`${requestSeed}:${String(b?.url || b?.previewImageUrl || '')}`);
    if (aScore !== bScore) {
      if (Math.abs(aScore - bScore) <= 2) return aTieBreaker - bTieBreaker;
      return bScore - aScore;
    }
    return aTieBreaker - bTieBreaker;
  });
  const picked = [];
  const pickedKeys = new Set();
  const pickedBySource = new Map();
  const imageValidationCache = new Map();
  let imageValidationCalls = 0;
  const shouldKeepCandidate = async (candidate) => {
    const imageUrl = String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim();
    const cacheKey = imageUrl.toLowerCase();
    const candidateHasStrongCue = candidateHasStrongSelfieCue(candidate);
    const source = String(candidate?.source || '').trim().toLowerCase();
    const score = Number(candidate?.personCueScore || 0);
    const fallbackAcceptedStrict = candidateHasStrongCue && score >= 10;
    const fallbackAcceptedRelaxed = candidatePassesMinimumHumanFilter(candidate) && score >= 7;
    const fallbackAcceptedGoogle = source === 'google_images' && candidatePassesBroadPersonFilter(candidate);
    const fallbackAccepted = fallbackAcceptedStrict || fallbackAcceptedRelaxed || fallbackAcceptedGoogle;
    if (!cacheKey) return fallbackAccepted;
    if (imageValidationCache.has(cacheKey)) {
      return imageValidationCache.get(cacheKey);
    }
    if (!projectId || imageValidationCalls >= DUNDAS_IMAGE_VALIDATOR_MAX_CALLS) {
      imageValidationCache.set(cacheKey, fallbackAccepted);
      return fallbackAccepted;
    }
    imageValidationCalls += 1;
    const validation = await validatePersonPovImageWithAgent({
      imageUrl,
      title: String(candidate?.title || '').trim(),
      snippet: String(candidate?.snippet || '').trim(),
      projectId,
      location,
    });
    const accepted = validation?.accepted === true
      ? (
        validation?.singlePerson === true &&
        validation?.faceVisible === true &&
        validation?.upperBodyOrHeadshot === true &&
        validation?.directEyeContact === true &&
        (
          validation?.selfieFrontCamera === true ||
          candidateHasStrongCue ||
          (source === 'google_images' && score >= 6)
        )
      )
      : validation?.accepted === false
        ? false
        : fallbackAccepted;
    imageValidationCache.set(cacheKey, accepted);
    if (!accepted) {
      console.info(
        `[DundasRefs] Rejected candidate without person POV: ${String(candidate?.title || 'Reference').slice(0, 80)}`
      );
    }
    return accepted;
  };
  const pushCandidate = async (candidate) => {
    if (!candidate || picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) return;
    const key = String(candidate?.url || '').trim().toLowerCase();
    if (!key || pickedKeys.has(key)) return;
    const accepted = await shouldKeepCandidate(candidate);
    if (!accepted) return;
    pickedKeys.add(key);
    picked.push(candidate);
    const source = String(candidate?.source || '').trim().toLowerCase();
    pickedBySource.set(source, Number(pickedBySource.get(source) || 0) + 1);
  };
  const pushGoogleCandidateWithPriority = async (candidate) => {
    if (!candidate) return false;
    const source = String(candidate?.source || '').trim().toLowerCase();
    if (source !== 'google_images') return false;
    const key = String(candidate?.url || '').trim().toLowerCase();
    if (!key || pickedKeys.has(key)) return false;
    const accepted = await shouldKeepCandidate(candidate);
    if (!accepted) return false;

    if (picked.length < DUNDAS_MAX_REFERENCE_RESULTS) {
      pickedKeys.add(key);
      picked.push(candidate);
      pickedBySource.set(source, Number(pickedBySource.get(source) || 0) + 1);
      return true;
    }

    let replaceIndex = -1;
    let replaceScore = Number.POSITIVE_INFINITY;
    for (let index = 0; index < picked.length; index += 1) {
      const existing = picked[index];
      const existingSource = String(existing?.source || '').trim().toLowerCase();
      if (existingSource === 'google_images') continue;
      const score = Number(existing?.personCueScore || 0);
      if (score < replaceScore) {
        replaceScore = score;
        replaceIndex = index;
      }
    }
    if (replaceIndex < 0) return false;

    const removed = picked[replaceIndex];
    const removedKey = String(removed?.url || '').trim().toLowerCase();
    const removedSource = String(removed?.source || '').trim().toLowerCase();
    if (removedKey) pickedKeys.delete(removedKey);
    if (removedSource) {
      const nextCount = Math.max(0, Number(pickedBySource.get(removedSource) || 0) - 1);
      pickedBySource.set(removedSource, nextCount);
    }

    picked[replaceIndex] = candidate;
    pickedKeys.add(key);
    pickedBySource.set(source, Number(pickedBySource.get(source) || 0) + 1);
    return true;
  };
  const ensureGoogleCoverage = async () => {
    if (!preferGoogleImages) return;
    const googleTarget = Math.min(2, DUNDAS_MAX_REFERENCE_RESULTS);
    let googleCount = Number(pickedBySource.get('google_images') || 0);
    if (googleCount >= googleTarget) return;

    for (const candidate of orderedCandidates) {
      if (googleCount >= googleTarget) break;
      if (String(candidate?.source || '').trim().toLowerCase() !== 'google_images') continue;
      if (!candidatePassesMinimumHumanFilter(candidate)) continue;
      const added = await pushGoogleCandidateWithPriority(candidate);
      if (added) googleCount = Number(pickedBySource.get('google_images') || 0);
    }
    if (googleCount >= googleTarget) return;

    for (const candidate of enrichedCandidates) {
      if (googleCount >= googleTarget) break;
      if (String(candidate?.source || '').trim().toLowerCase() !== 'google_images') continue;
      if (!candidatePassesMinimumHumanFilter(candidate)) continue;
      const added = await pushGoogleCandidateWithPriority(candidate);
      if (added) googleCount = Number(pickedBySource.get('google_images') || 0);
    }
  };
  for (const [source, minimumCount] of sourceTargetMinimums.entries()) {
    for (const candidate of orderedCandidates) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      if (String(candidate?.source || '').trim().toLowerCase() !== source) continue;
      const sourceCount = Number(pickedBySource.get(source) || 0);
      if (sourceCount >= minimumCount) break;
      await pushCandidate(candidate);
    }
  }
  for (const candidate of orderedCandidates) {
    if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
    await pushCandidate(candidate);
  }
  await ensureGoogleCoverage();
  if (picked.length === 0) {
    for (const candidate of orderedCandidates) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const score = Number(candidate?.personCueScore || 0);
      if (score < 9) continue;
      if (!candidateHasStrongSelfieCue(candidate)) continue;
      await pushCandidate(candidate);
    }
  }
  if (picked.length === 0) {
    for (const candidate of orderedCandidates) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const score = Number(candidate?.personCueScore || 0);
      if (score < 7) continue;
      if (!candidateHasRelaxedPersonCue(candidate)) continue;
      await pushCandidate(candidate);
    }
  }
  if (picked.length === 0) {
    for (const candidate of orderedCandidates) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      if (!candidatePassesMinimumHumanFilter(candidate)) continue;
      await pushCandidate(candidate);
    }
  }
  if (picked.length === 0) {
    for (const candidate of enrichedCandidates) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const previewImageUrl = String(candidate?.previewImageUrl || '').trim();
      if (!previewImageUrl) continue;
      if (!candidatePassesMinimumHumanFilter(candidate)) continue;
      await pushCandidate(candidate);
    }
  }
  if (picked.length === 0) {
    const emergencyPool = preferGoogleImages
      ? orderedCandidates
        .filter((candidate) => String(candidate?.source || '').trim().toLowerCase() === 'google_images')
        .concat(
          enrichedCandidates.filter((candidate) => String(candidate?.source || '').trim().toLowerCase() === 'google_images'),
          orderedCandidates,
          enrichedCandidates
        )
      : orderedCandidates.concat(enrichedCandidates);
    for (const candidate of emergencyPool) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const previewImageUrl = String(candidate?.previewImageUrl || candidate?.sourceImageUrl || '').trim();
      if (!previewImageUrl) continue;
      if (!candidatePassesEmergencyVisualFilter(candidate)) continue;
      const key = String(candidate?.url || previewImageUrl).trim().toLowerCase();
      if (!key || pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      picked.push(candidate);
      const source = String(candidate?.source || '').trim().toLowerCase();
      pickedBySource.set(source, Number(pickedBySource.get(source) || 0) + 1);
    }
  }
  if (picked.length === 0) {
    const explicitGoogleFallbackQueries = shuffleWithSeed([
      'single person selfie portrait looking at camera natural background no text',
      'single person upper body portrait direct eye contact natural light no text',
      'single person head and shoulders selfie front camera no text',
      'professional person speaking to camera vlog style natural background',
      normalizedSeed ? `${normalizedSeed} single person selfie portrait no text` : '',
    ].filter(Boolean), `${requestSeed}:explicit_google_fallback_queries`);
    for (const fallbackQuery of explicitGoogleFallbackQueries) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const explicitGoogleFallback = await searchGoogleImages(fallbackQuery, 24, {
        seed: `${requestSeed}:explicit_google_fallback:${fallbackQuery}`,
      });
      for (const item of explicitGoogleFallback) {
        if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
        const imageUrl = String(item?.candidatePreviewImageUrl || item?.url || '').trim();
        if (!imageUrl) continue;
        const candidate = {
          ...item,
          source: 'google_images',
          title: String(item?.title || 'Google Images emergency reference').trim(),
          snippet: String(item?.snippet || fallbackQuery).trim(),
          previewImageUrl: imageUrl,
          sourceImageUrl: imageUrl,
          sourcePageUrl: String(item?.sourcePageUrl || item?.url || imageUrl).trim(),
        };
        if (!candidatePassesBroadPersonFilter(candidate)) continue;
        const key = String(candidate?.url || imageUrl).trim().toLowerCase();
        if (!key || pickedKeys.has(key)) continue;
        pickedKeys.add(key);
        picked.push(candidate);
        pickedBySource.set('google_images', Number(pickedBySource.get('google_images') || 0) + 1);
      }
    }
  }
  if (picked.length === 0) {
    const stockFallbackQuery = [
      '(site:pexels.com OR site:unsplash.com)',
      'single person selfie portrait looking at camera natural background no text',
    ].join(' ');
    const stockResults = await searchDuckDuckGo(stockFallbackQuery, 12);
    for (const item of stockResults) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const sourcePageUrl = normalizeHttpUrl(String(item?.url || '').trim());
      if (!sourcePageUrl) continue;
      const metadata = await fetchUrlMetadata(sourcePageUrl);
      const previewImageUrl = pickFirstValidImageUrl([metadata?.image], sourcePageUrl);
      if (!previewImageUrl) continue;
      const candidate = {
        source: 'stock_fallback',
        title: String(item?.title || metadata?.title || 'Stock portrait reference').trim(),
        snippet: String(item?.snippet || metadata?.description || '').trim(),
        url: sourcePageUrl,
        sourcePageUrl,
        previewImageUrl,
        sourceImageUrl: previewImageUrl,
        domain: extractDomainFromUrl(sourcePageUrl),
      };
      if (!candidatePassesBroadPersonFilter(candidate)) continue;
      const key = String(candidate?.url || previewImageUrl).trim().toLowerCase();
      if (!key || pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      picked.push(candidate);
      const source = String(candidate?.source || '').trim().toLowerCase();
      pickedBySource.set(source, Number(pickedBySource.get(source) || 0) + 1);
    }
  }
  if (picked.length === 0) {
    const emergencyFallbackImageUrls = selectEmergencyFallbackImageUrls({
      userId,
      requestSeed,
      limit: DUNDAS_MAX_REFERENCE_RESULTS,
    });
    for (const imageUrl of emergencyFallbackImageUrls) {
      if (picked.length >= DUNDAS_MAX_REFERENCE_RESULTS) break;
      const normalizedImageUrl = normalizeHttpUrl(imageUrl);
      if (!normalizedImageUrl) continue;
      const key = normalizedImageUrl.toLowerCase();
      if (pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      picked.push({
        source: 'emergency_fallback',
        title: 'Emergency portrait reference',
        snippet: 'single person selfie portrait looking at camera natural background',
        url: normalizedImageUrl,
        sourcePageUrl: normalizedImageUrl,
        previewImageUrl: normalizedImageUrl,
        sourceImageUrl: normalizedImageUrl,
        domain: extractDomainFromUrl(normalizedImageUrl),
        personCueScore: 7,
        isStrictMatch: false,
      });
      pickedBySource.set('emergency_fallback', Number(pickedBySource.get('emergency_fallback') || 0) + 1);
    }
  }
  await ensureGoogleCoverage();
  const enrichedWithPreview = picked.slice(0, DUNDAS_MAX_REFERENCE_RESULTS);

  const enriched = await Promise.all(
    enrichedWithPreview.map(async (item) => {
      const previewImageUrl = String(item.previewImageUrl || '').trim();
      if (!previewImageUrl || !userId || !bucketName) {
        return {
          ...item,
          imageGcsUri: '',
          imageMimeType: '',
          imageSource: 'web_reference',
        };
      }
      const imported = await importRemoteReferenceImageToGcs({
        userId,
        imageUrl: previewImageUrl,
        bucketName,
        apiBaseUrl,
      });
      if (!imported?.gcsUri) {
        return {
          ...item,
          imageGcsUri: '',
          imageMimeType: '',
          imageSource: 'web_reference',
        };
      }
      return {
        ...item,
        previewImageUrl: String(
          imported.previewCdnUrl || previewImageUrl || imported.compressedPreviewUrl || imported.previewUrl
        ).trim(),
        sourceImageUrl: String(item.sourceImageUrl || previewImageUrl).trim(),
        imageGcsUri: String(imported.gcsUri || '').trim(),
        imageMimeType: String(imported.mimeType || '').trim(),
        imageSource: 'web_reference_imported',
      };
    })
  );

  return enriched.map((item, index) => {
    const sourcePageUrl = String(item.sourcePageUrl || item.url || '').trim();
    const directImageUrl = String(item.sourceImageUrl || item.previewImageUrl || item.url || '').trim();
    const source = String(item.source || '').trim().toLowerCase();
    const resolvedUrl = sourcePageUrl || directImageUrl;
    const sourceLabel = source === 'google_images' ? 'google images' : (source || 'web');
    const sourceDomain =
      source === 'pinterest'
        ? 'pinterest.com'
        : source === 'reddit'
          ? 'reddit.com'
          : source === 'stock_fallback'
            ? 'stock'
            : source === 'emergency_fallback'
              ? 'fallback'
          : extractDomainFromUrl(resolvedUrl) || item.domain || extractDomainFromUrl(directImageUrl);
    return {
      rank: index + 1,
      title: item.title || `Reference ${index + 1}`,
      url: resolvedUrl,
      domain: sourceDomain,
      reason: `${sourceLabel} cue for realistic person POV in natural background.`,
      style_tags: Array.from(new Set(['realistic', 'person_pov', 'natural_background', ...normalizedReferenceTags])),
      previewImageUrl: String(item.previewImageUrl || directImageUrl).trim(),
      imageGcsUri: String(item.imageGcsUri || '').trim(),
      imageMimeType: String(item.imageMimeType || '').trim(),
      imageSource: String(item.imageSource || 'web_reference').trim(),
      sourcePageUrl: String(item.sourcePageUrl || item.url || '').trim(),
    };
  });
};

const isModelNotFoundErrorMessage = (value = '') => {
  const text = String(value || '').toLowerCase();
  return text.includes('not_found') && text.includes('model');
};

const normalizeImageModelCandidates = () => {
  const preferredNanoModel = String(process.env.VERTEX_NANO_BANANA_MODEL_ID || '').trim();
  const configured = [
    preferredNanoModel,
    process.env.VERTEX_FIRST_FRAME_MODEL_ID,
    process.env.VERTEX_IMAGE_MODEL_ID,
  ]
    .map((item) => normalizeVertexModelId(item))
    .filter(Boolean);
  return [
    ...new Set(
      configured.concat([
        'gemini-2.5-flash-image',
        'gemini-3.1-flash-image',
        'gemini-3-pro-image-preview',
        'imagen-3.0-fast-generate-001',
        'imagen-3.0-generate-001',
        'imagen-4.0-generate-001',
        'imagen-4.0-fast-generate-001',
      ])
    ),
  ];
};

const normalizeReferenceImageModelCandidates = () => {
  const configured = [
    process.env.VERTEX_REFERENCE_IMAGE_MODEL_ID,
    process.env.VERTEX_NANO_BANANA_MODEL_ID,
    process.env.VERTEX_FIRST_FRAME_MODEL_ID,
  ]
    .map((item) => normalizeVertexModelId(item))
    .filter(Boolean);
  return [
    ...new Set(
      configured.concat([
        'gemini-2.5-flash-image',
        'gemini-3.1-flash-image',
        'gemini-3-pro-image-preview',
        'imagen-3.0-capability-001',
        'imagen-3.0-generate-001',
        'imagen-3.0-fast-generate-001',
      ])
    ),
  ];
};

const IMAGE_MIME_TYPE_PATTERN = /^image\/[a-z0-9.+-]+$/i;
const BASE64_IMAGE_MIN_LENGTH = 128;

const normalizeMimeTypeCandidate = (value = '') => {
  const normalized = String(value || '').trim().toLowerCase();
  const normalizedWithoutParams = normalized.split(';')[0].trim();
  if (!normalizedWithoutParams) return '';
  if (IMAGE_MIME_TYPE_PATTERN.test(normalizedWithoutParams)) return normalizedWithoutParams;
  return '';
};

const inferImageMimeTypeFromUrl = (value = '') => {
  const normalizedUrl = String(value || '').trim().toLowerCase();
  if (!normalizedUrl) return '';
  if (normalizedUrl.includes('.png')) return 'image/png';
  if (normalizedUrl.includes('.webp')) return 'image/webp';
  if (normalizedUrl.includes('.gif')) return 'image/gif';
  if (normalizedUrl.includes('.jpg') || normalizedUrl.includes('.jpeg')) return 'image/jpeg';
  if (normalizedUrl.includes('.avif')) return 'image/avif';
  return '';
};

const pickSafeReferenceFileExt = (mimeType = '') => {
  const normalized = String(mimeType || '').trim().toLowerCase();
  if (normalized.includes('png')) return 'png';
  if (normalized.includes('webp')) return 'webp';
  if (normalized.includes('gif')) return 'gif';
  if (normalized.includes('avif')) return 'avif';
  return 'jpg';
};

const resolveRemoteImageMimeType = ({ headerMimeType = '', imageUrl = '' }) => {
  const fromHeader = normalizeMimeTypeCandidate(headerMimeType);
  if (fromHeader) return fromHeader;
  const fromUrl = inferImageMimeTypeFromUrl(imageUrl);
  if (fromUrl) return fromUrl;
  return 'image/jpeg';
};

const isHttpImageUrl = (value = '') => Boolean(normalizeHttpUrl(value));

const decodePossibleBase64 = (value = '') => {
  const trimmed = String(value || '').trim();
  if (!trimmed || trimmed.length < BASE64_IMAGE_MIN_LENGTH) return '';
  try {
    const decoded = Buffer.from(trimmed, 'base64');
    if (!decoded?.length) return '';
    const reEncoded = decoded.toString('base64').replace(/=+$/, '');
    const normalizedInput = trimmed.replace(/=+$/, '');
    if (!reEncoded || reEncoded.length < BASE64_IMAGE_MIN_LENGTH) return '';
    if (!normalizedInput.startsWith(reEncoded.slice(0, Math.min(24, reEncoded.length)))) return '';
    return trimmed;
  } catch {
    return '';
  }
};

const findFirstImageMimeTypeHint = (value) => {
  if (!value) return '';
  if (typeof value === 'string') {
    return normalizeMimeTypeCandidate(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFirstImageMimeTypeHint(item);
      if (found) return found;
    }
    return '';
  }
  if (typeof value !== 'object') return '';
  const directKeys = ['mimeType', 'mime_type', 'contentType', 'content_type', 'type'];
  for (const key of directKeys) {
    const found = normalizeMimeTypeCandidate(value?.[key]);
    if (found) return found;
  }
  for (const child of Object.values(value)) {
    const found = findFirstImageMimeTypeHint(child);
    if (found) return found;
  }
  return '';
};

const findGeneratedImagePrediction = (value, context = {}) => {
  if (!value) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findGeneratedImagePrediction(item, context);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') return null;

  const inferredMimeType = findFirstImageMimeTypeHint(value) || context.mimeType || 'image/png';

  const inlineContainer =
    value.inlineData && typeof value.inlineData === 'object'
      ? value.inlineData
      : value.inline_data && typeof value.inline_data === 'object'
        ? value.inline_data
        : null;
  if (inlineContainer) {
    const inlineMimeType = findFirstImageMimeTypeHint(inlineContainer) || inferredMimeType;
    const inlineBase64 = decodePossibleBase64(
      inlineContainer.data ||
      inlineContainer.bytesBase64Encoded ||
      inlineContainer.bytes_base64_encoded ||
      ''
    );
    if (inlineBase64) {
      return {
        bytesBase64Encoded: inlineBase64,
        mimeType: inlineMimeType,
      };
    }
  }

  if (typeof value.data === 'string') {
    const directData = decodePossibleBase64(value.data);
    if (directData) {
      return {
        bytesBase64Encoded: directData,
        mimeType: inferredMimeType,
      };
    }
  }

  if (Array.isArray(value.predictions) && value.predictions.length > 0) {
    for (const prediction of value.predictions) {
      const found = findGeneratedImagePrediction(prediction, { mimeType: inferredMimeType });
      if (found) return found;
    }
  }

  const directBase64 = decodePossibleBase64(value.bytesBase64Encoded || value.bytes_base64_encoded || '');
  if (directBase64) {
    return {
      bytesBase64Encoded: directBase64,
      mimeType: inferredMimeType,
    };
  }

  const directGcsUri = String(value.gcsUri || value.gcs_uri || '').trim();
  if (directGcsUri.startsWith('gs://')) {
    return {
      gcsUri: directGcsUri,
      mimeType: inferredMimeType,
    };
  }

  for (const [key, rawChild] of Object.entries(value)) {
    const child = typeof rawChild === 'string' ? rawChild.trim() : rawChild;
    if (typeof child === 'string') {
      const normalizedKey = key.toLowerCase();
      if (child.startsWith('gs://') && /(uri|path|location|storage|output)/.test(normalizedKey)) {
        return {
          gcsUri: child,
          mimeType: inferredMimeType,
        };
      }
      if (/(base64|b64|bytes|image)/.test(normalizedKey)) {
        const candidate = decodePossibleBase64(child);
        if (candidate) {
          return {
            bytesBase64Encoded: candidate,
            mimeType: inferredMimeType,
          };
        }
      }
      continue;
    }
    const found = findGeneratedImagePrediction(child, { mimeType: inferredMimeType });
    if (found) return found;
  }
  return null;
};

const collectFirstFrameFailureHints = (value) => {
  const hints = {
    safety: [],
    uris: [],
    mimeTypes: [],
    topLevelKeys: [],
  };
  const seenUris = new Set();
  const seenMimeTypes = new Set();
  const seenSafety = new Set();

  const visit = (node, depth = 0) => {
    if (!node || depth > 8) return;
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (trimmed.startsWith('gs://') && !seenUris.has(trimmed)) {
        seenUris.add(trimmed);
        hints.uris.push(trimmed);
      }
      const mime = normalizeMimeTypeCandidate(trimmed);
      if (mime && !seenMimeTypes.has(mime)) {
        seenMimeTypes.add(mime);
        hints.mimeTypes.push(mime);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;
    const keys = Object.keys(node);
    if (depth === 0) {
      hints.topLevelKeys = keys.slice(0, 20);
    }
    for (const [key, child] of Object.entries(node)) {
      const normalizedKey = key.toLowerCase();
      if (normalizedKey.includes('safety') || normalizedKey.includes('blocked') || normalizedKey.includes('filter')) {
        const asText = typeof child === 'string' ? child.trim() : JSON.stringify(child).slice(0, 220);
        if (asText && !seenSafety.has(asText)) {
          seenSafety.add(asText);
          hints.safety.push(asText);
        }
      }
      visit(child, depth + 1);
    }
  };

  visit(value, 0);
  return hints;
};

const normalizeFirstFrameTemplateVariant = (value = '') => {
  const normalized = String(value || '').trim().toUpperCase();
  if (normalized === 'A') return 'A';
  if (normalized === 'B') return 'B';
  return '';
};

const pickFirstFrameTemplateVariant = (seed = '') => {
  const normalized = String(seed || '');
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash % 2 === 0 ? 'A' : 'B';
};

const buildFirstFramePrompt = ({
  prompt = '',
  userResponse = '',
  previousPlan = '',
  templateVariant = '',
}) => {
  const basePrompt = String(prompt || '').trim();
  const responseText = String(userResponse || '').trim();
  const planText = String(previousPlan || '').trim();
  const variantSeed = [basePrompt, responseText, planText].filter(Boolean).join(' | ');
  const resolvedVariant = normalizeFirstFrameTemplateVariant(templateVariant) || pickFirstFrameTemplateVariant(variantSeed);
  const variantLines =
    resolvedVariant === 'B'
      ? [
          'Template B: UGC realism. Use candid handheld framing and lived-in background details.',
          'Prioritize natural expression, realistic eye contact, and subtle micro-movements.',
          'Maintain continuity-safe composition suitable for frame-to-video generation.',
        ]
      : [
          'Template A: Cinematic realism. Use stable composition with balanced subject framing.',
          'Prioritize lens realism, natural depth falloff, and high-fidelity texture detail.',
          'Maintain continuity-safe composition suitable for frame-to-video generation.',
        ];
  const promptText = [
    basePrompt,
    responseText ? `User clarification: ${responseText}` : '',
    planText ? `Plan context: ${planText}` : '',
    'Generate one photorealistic first frame only.',
    'Single subject focus, natural lighting, cinematic depth, realistic skin tones and textures.',
    'No text overlay, no subtitles, no logos, no watermark, no split screens.',
    ...variantLines,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    promptText,
    templateVariant: resolvedVariant,
  };
};

const buildDundasFirstFramePrompt = ({
  prompt = '',
  userResponse = '',
  previousPlan = '',
  collectionItems = [],
}) => {
  const references = (Array.isArray(collectionItems) ? collectionItems : [])
    .slice(0, DUNDAS_MAX_REFERENCE_RESULTS)
    .map((item, index) => {
      const title = String(item?.title || `Reference ${index + 1}`).trim();
      const domain = String(item?.domain || '').trim();
      const reason = String(item?.reason || '').trim();
      return `${index + 1}. ${title}${domain ? ` (${domain})` : ''}${reason ? ` — ${reason}` : ''}`;
    })
    .join('\n');

  return [
    prompt,
    userResponse ? `Client refinement: ${userResponse}` : '',
    previousPlan ? `Plan notes: ${previousPlan}` : '',
    'Dundas Life workflow objective: realistic human POV testimonial style.',
    'Person should feel authentic, in a natural everyday background with believable lighting and wardrobe.',
    'Avoid polished ad-model look. Keep candid expression and natural micro-detail.',
    references ? `Visual reference cues:\n${references}` : '',
  ]
    .filter(Boolean)
    .join('\n');
};

const shouldRetryFirstFrameWithoutReference = ({ statusCode = 0, errorText = '' } = {}) => {
  const normalized = String(errorText || '').toLowerCase();
  if (!normalized) return false;
  if (![400, 422, 500].includes(Number(statusCode || 0))) return false;
  return (
    normalized.includes('unknown name') ||
    normalized.includes('invalid argument') ||
    normalized.includes('unsupported') ||
    normalized.includes('instances[0].image') ||
    normalized.includes('reference image') ||
    normalized.includes('mime') ||
    normalized.includes('"status":"internal"') ||
    normalized.includes('internal error')
  );
};

const shouldTryNextFirstFrameModel = ({ statusCode = 0, errorText = '' } = {}) => {
  const normalized = String(errorText || '').toLowerCase();
  const code = Number(statusCode || 0);
  if ([429, 500, 502, 503, 504].includes(code)) return true;
  return (
    normalized.includes('"status":"internal"') ||
    normalized.includes('internal error') ||
    normalized.includes('service unavailable') ||
    normalized.includes('resource exhausted') ||
    normalized.includes('quota exceeded') ||
    normalized.includes('deadline exceeded') ||
    normalized.includes('backend error')
  );
};

const firstFrameModelRetryAttemptsRaw = Number(process.env.FIRST_FRAME_MODEL_RETRY_ATTEMPTS || 2);
const FIRST_FRAME_MODEL_RETRY_ATTEMPTS = Number.isFinite(firstFrameModelRetryAttemptsRaw)
  ? Math.max(1, Math.min(5, Math.floor(firstFrameModelRetryAttemptsRaw)))
  : 2;
const firstFrameModelRetryBaseDelayMsRaw = Number(process.env.FIRST_FRAME_MODEL_RETRY_BASE_DELAY_MS || 600);
const FIRST_FRAME_MODEL_RETRY_BASE_DELAY_MS = Number.isFinite(firstFrameModelRetryBaseDelayMsRaw)
  ? Math.max(200, Math.min(5000, Math.floor(firstFrameModelRetryBaseDelayMsRaw)))
  : 600;

const generateFirstFrameImage = async ({
  prompt = '',
  userResponse = '',
  previousPlan = '',
  ratio = '16:9',
  templateVariant = '',
  referenceImageUri = '',
  referenceImageMimeType = '',
  strictReference = false,
  forceReferenceImage = false,
  allowRelaxedVariationFallback = true,
  projectId = '',
  location = 'us-central1',
}) => {
  const built = buildFirstFramePrompt({ prompt, userResponse, previousPlan, templateVariant });
  const normalizedReferenceImageUri = String(referenceImageUri || '').trim();
  const mustKeepReferenceImage = Boolean(normalizedReferenceImageUri) && (strictReference || forceReferenceImage);
  const firstFramePrompt = [
    built.promptText,
    strictReference
      ? [
          'Strict reference mode: keep output highly similar to the attached reference image.',
          'Preserve subject count (exactly one person), framing, and scene category.',
          'Do not introduce extra people, meetings, or unrelated settings.',
        ].join('\n')
      : '',
    mustKeepReferenceImage
      ? 'Use reference subject [1] as the same person identity and keep framing/background category close.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (!firstFramePrompt) {
    throw new Error('Missing first-frame prompt input.');
  }
  const auth = new GoogleAuth({
    projectId,
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
  const client = await auth.getClient();
  const accessToken = await client.getAccessToken();
  const bearerToken = typeof accessToken === 'string' ? accessToken : accessToken?.token;
  if (!bearerToken) {
    throw new Error('Failed to obtain Google access token for first-frame image generation.');
  }

  const aspectRatio = normalizeFirstFrameAspectRatio(ratio);
  const normalizedReferenceImageMimeType =
    String(referenceImageMimeType || '').trim() ||
    inferImageMimeTypeFromUrl(normalizedReferenceImageUri) ||
    'image/jpeg';
  const referenceAsset = normalizedReferenceImageUri
    ? await loadReferenceImageForAnalysis({
        referenceImageUri: normalizedReferenceImageUri,
        referenceImageMimeType: normalizedReferenceImageMimeType,
      })
    : null;
  if (mustKeepReferenceImage && !referenceAsset?.buffer?.length) {
    throw new Error('Reference image is required, but it could not be loaded for strict first-frame generation.');
  }
  const referenceInlineBase64 =
    referenceAsset?.buffer?.length ? referenceAsset.buffer.toString('base64') : '';

  const modelCandidates = (() => {
    const baseCandidates = mustKeepReferenceImage
      ? normalizeReferenceImageModelCandidates()
      : normalizeImageModelCandidates();
    if (!strictReference && !mustKeepReferenceImage) return baseCandidates;
    return [...baseCandidates].sort((a, b) => {
      const aFast = /fast/i.test(String(a || '')) ? 1 : 0;
      const bFast = /fast/i.test(String(b || '')) ? 1 : 0;
      return aFast - bFast;
    });
  })();
  let lastError = null;
  let sawRetriableFailure = false;

  for (const modelId of modelCandidates) {
    try {
      const normalizedModelId = normalizeVertexModelId(modelId);
      const useGeminiImageModel = isGeminiImageGenerationModel(normalizedModelId);
      const endpointAction = useGeminiImageModel ? 'generateContent' : 'predict';
      const modelEndpoint =
        `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}` +
        `/locations/${location}/publishers/google/models/${normalizedModelId}:${endpointAction}`;
      const buildRequestBody = (includeReferenceImage) => {
        if (useGeminiImageModel) {
          const parts = [{ text: firstFramePrompt }];
          if (includeReferenceImage && normalizedReferenceImageUri) {
            if (referenceInlineBase64) {
              parts.push({
                inlineData: {
                  mimeType: normalizedReferenceImageMimeType,
                  data: referenceInlineBase64,
                },
              });
            } else {
              throw new Error('Reference image bytes are unavailable for Gemini image generation.');
            }
          }
          return {
            contents: [
              {
                role: 'user',
                parts,
              },
            ],
            generationConfig: {
              temperature: strictReference ? 0.2 : 0.4,
              responseModalities: ['TEXT', 'IMAGE'],
            },
          };
        }

        const requestBody = {
          instances: [{ prompt: firstFramePrompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio,
            personGeneration: 'allow_adult',
            safetySetting: 'block_only_high',
            enhancePrompt: false,
          },
        };
        if (includeReferenceImage && normalizedReferenceImageUri) {
          const shouldUseReferenceImagesApi =
            mustKeepReferenceImage ||
            String(normalizedModelId || '').toLowerCase().includes('capability');
          if (shouldUseReferenceImagesApi && referenceInlineBase64) {
            requestBody.instances[0].referenceImages = [
              {
                referenceId: 1,
                referenceType: 'REFERENCE_TYPE_SUBJECT',
                referenceImage: {
                  bytesBase64Encoded: referenceInlineBase64,
                },
                subjectImageConfig: {
                  subjectType: 'SUBJECT_TYPE_PERSON',
                },
              },
            ];
          } else {
            requestBody.instances[0].image = {
              gcsUri: normalizedReferenceImageUri,
              mimeType: normalizedReferenceImageMimeType,
            };
          }
        }
        return requestBody;
      };
      const callModel = async (includeReferenceImage) => {
        const response = await fetch(modelEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearerToken}`,
          },
          body: JSON.stringify(buildRequestBody(includeReferenceImage)),
        });
        return response;
      };
      const callModelWithRetries = async (includeReferenceImage, modeLabel) => {
        let lastStatus = 0;
        let lastErrorText = '';
        for (let attempt = 1; attempt <= FIRST_FRAME_MODEL_RETRY_ATTEMPTS; attempt += 1) {
          const response = await callModel(includeReferenceImage);
          if (response.ok) {
            return {
              ok: true,
              response,
              statusCode: Number(response.status || 200),
              errorText: '',
            };
          }
          lastStatus = Number(response.status || 0);
          lastErrorText = await response.text();
          const canRetry =
            attempt < FIRST_FRAME_MODEL_RETRY_ATTEMPTS &&
            shouldTryNextFirstFrameModel({ statusCode: lastStatus, errorText: lastErrorText });
          if (!canRetry) {
            break;
          }
          const waitMs = FIRST_FRAME_MODEL_RETRY_BASE_DELAY_MS * attempt;
          console.warn(
            `[FirstFrame] ${normalizedModelId} ${modeLabel} failed (${lastStatus}); retrying in ${waitMs}ms (attempt ${attempt + 1}/${FIRST_FRAME_MODEL_RETRY_ATTEMPTS}).`
          );
          await sleepMs(waitMs);
        }
        return {
          ok: false,
          response: null,
          statusCode: lastStatus,
          errorText: lastErrorText,
        };
      };

      let callResult = await callModelWithRetries(
        Boolean(normalizedReferenceImageUri),
        Boolean(normalizedReferenceImageUri) ? 'with reference' : 'without reference'
      );
      if (!callResult.ok) {
        let errorText = callResult.errorText;
        let statusCode = callResult.statusCode;
        const initialError = `First-frame generation failed (${statusCode}) [${normalizedModelId}]: ${errorText}`;
        if (isModelNotFoundErrorMessage(errorText)) {
          lastError = new Error(initialError);
          console.warn(`[FirstFrame] Model not found, trying next candidate: ${normalizedModelId}`);
          continue;
        }
        if (
          normalizedReferenceImageUri &&
          strictReference &&
          shouldRetryFirstFrameWithoutReference({
            statusCode,
            errorText,
          })
        ) {
          lastError = new Error(initialError);
          sawRetriableFailure = true;
          console.warn(`[FirstFrame] Reference validation issue; trying next model with reference: ${normalizedModelId}`);
          continue;
        }
        if (
          normalizedReferenceImageUri &&
          !mustKeepReferenceImage &&
          shouldRetryFirstFrameWithoutReference({
            statusCode,
            errorText,
          })
        ) {
          callResult = await callModelWithRetries(false, 'without reference');
          if (!callResult.ok) {
            errorText = callResult.errorText;
            statusCode = callResult.statusCode;
            const noRefError = `First-frame generation failed (${statusCode}) [${normalizedModelId}] (without reference): ${errorText}`;
            if (isModelNotFoundErrorMessage(errorText)) {
              lastError = new Error(noRefError);
              console.warn(`[FirstFrame] Model not found after no-reference retry, trying next candidate: ${normalizedModelId}`);
              continue;
            }
            if (shouldTryNextFirstFrameModel({ statusCode, errorText })) {
              lastError = new Error(noRefError);
              sawRetriableFailure = true;
              console.warn(`[FirstFrame] Retriable model failure, trying next candidate: ${normalizedModelId}`);
              continue;
            }
            throw new Error(noRefError);
          }
        } else if (shouldTryNextFirstFrameModel({ statusCode, errorText })) {
          lastError = new Error(initialError);
          sawRetriableFailure = true;
          console.warn(`[FirstFrame] Retriable model failure, trying next candidate: ${normalizedModelId}`);
          continue;
        } else {
          throw new Error(initialError);
        }
      }
      const payload = await callResult.response.json();
      const prediction = findGeneratedImagePrediction(payload);
      if (!prediction) {
        const hints = collectFirstFrameFailureHints(payload);
        throw new Error(
          `First-frame generation returned no image payload. ` +
          `Hints: topLevelKeys=${hints.topLevelKeys.join(',') || 'none'}; ` +
          `uris=${hints.uris.length}; mimeTypes=${hints.mimeTypes.join(',') || 'none'}; ` +
          `safety=${hints.safety.slice(0, 2).join(' | ') || 'none'}.`
        );
      }
      return {
        ...prediction,
        modelId: normalizedModelId,
        templateVariant: built.templateVariant,
        promptTemplateVersion: 'v1',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isModelNotFoundErrorMessage(message)) {
        lastError = error;
        console.warn(`[FirstFrame] Model not found in runtime, trying next candidate: ${modelId}`);
        continue;
      }
      if (String(message || '').toLowerCase().includes('reference image bytes are unavailable')) {
        lastError = error;
        sawRetriableFailure = true;
        console.warn(`[FirstFrame] Reference bytes unavailable, trying next candidate: ${modelId}`);
        continue;
      }
      if (
        shouldTryNextFirstFrameModel({ statusCode: 0, errorText: message }) ||
        message.toLowerCase().includes('returned no image payload')
      ) {
        lastError = error;
        sawRetriableFailure = true;
        console.warn(`[FirstFrame] Non-fatal model error, trying next candidate: ${modelId}`);
        continue;
      }
      throw error;
    }
  }

  if (strictReference && normalizedReferenceImageUri && sawRetriableFailure && allowRelaxedVariationFallback) {
    const relaxedPrompt = [
      String(prompt || '').trim(),
      'Create a highly similar but not identical variation of the reference image.',
      'Keep one person, similar framing and scene, but change expression/pose/angle slightly.',
      'No duplicate copy of the original frame.',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      console.warn('[FirstFrame] Strict mode failed; attempting relaxed variation fallback.');
      return await generateFirstFrameImage({
        prompt: relaxedPrompt,
        userResponse,
        previousPlan,
        ratio,
        templateVariant,
        referenceImageUri: normalizedReferenceImageUri,
        referenceImageMimeType: normalizedReferenceImageMimeType,
        strictReference: false,
        forceReferenceImage: true,
        allowRelaxedVariationFallback: false,
        projectId,
        location,
      });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || 'unknown'));
      console.warn('[FirstFrame] Relaxed variation fallback failed.');
    }
  }

  const lastErrorMessage = lastError instanceof Error ? lastError.message : String(lastError || 'unknown');
  if (String(lastErrorMessage || '').startsWith('No valid first-frame image model found. Tried:')) {
    throw new Error(lastErrorMessage);
  }
  throw new Error(
    `No valid first-frame image model found. Tried: ${modelCandidates.join(', ')}. ` +
    `Set VERTEX_NANO_BANANA_MODEL_ID (or VERTEX_REFERENCE_IMAGE_MODEL_ID / VERTEX_FIRST_FRAME_MODEL_ID) to an available image model. ` +
    `Last error: ${lastErrorMessage}`
  );
};

const runCommand = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk || '');
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk || '');
    });
    child.on('error', (error) => {
      if (error?.code === 'ENOENT') {
        reject(
          new Error(
            `${command} is not installed on this server. Install ffmpeg/ffprobe and restart backend.`
          )
        );
        return;
      }
      reject(error);
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(`${command} exited with code ${code}: ${stderr || stdout}`));
    });
  });

const extensionFromMimeType = (mimeType = 'image/png') => {
  const normalized = String(mimeType || '').toLowerCase();
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg';
  if (normalized.includes('webp')) return 'webp';
  if (normalized.includes('gif')) return 'gif';
  return 'png';
};

const createCompressedPreviewImage = async ({ buffer, mimeType = 'image/png' }) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'first-frame-preview-'));
  const inputPath = path.join(tempDir, `input.${extensionFromMimeType(mimeType)}`);
  const outputPath = path.join(tempDir, 'preview.webp');
  try {
    await fs.writeFile(inputPath, buffer);
    await runCommand('ffmpeg', [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-vf',
      'scale=960:-2:force_original_aspect_ratio=decrease:flags=lanczos',
      '-c:v',
      'libwebp',
      '-quality',
      '72',
      '-compression_level',
      '6',
      '-preset',
      'photo',
      outputPath,
    ]);
    const previewBuffer = await fs.readFile(outputPath);
    if (!previewBuffer?.length) {
      return { buffer, mimeType };
    }
    return {
      buffer: previewBuffer,
      mimeType: 'image/webp',
    };
  } catch (error) {
    console.warn('Preview compression fallback to original image:', error?.message || error);
    return { buffer, mimeType };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
};

const getSignedReadUrl = async (file, expiresInMs = 7 * 24 * 60 * 60 * 1000) => {
  try {
    const [url] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInMs,
    });
    return url;
  } catch (error) {
    console.warn('Unable to create signed preview URL:', error?.message || error);
    return '';
  }
};

const persistGeneratedFirstFrame = async ({
  userId = '',
  generated = {},
  bucketName = '',
  apiBaseUrl = '',
}) => {
  if (!userId) {
    throw new Error('Missing userId for first-frame persistence.');
  }
  if (!bucketName) {
    throw new Error('Missing bucketName for first-frame persistence.');
  }

  let mimeType = String(generated?.mimeType || 'image/png').trim() || 'image/png';
  let buffer = null;
  let sourceGcsUri = '';

  if (generated?.bytesBase64Encoded) {
    buffer = Buffer.from(generated.bytesBase64Encoded, 'base64');
  } else if (generated?.gcsUri) {
    sourceGcsUri = String(generated.gcsUri || '').trim();
    const parsedSource = parseGcsUri(sourceGcsUri);
    if (!parsedSource) {
      throw new Error('Invalid generated image URI from model response.');
    }
    const sourceFile = storage.bucket(parsedSource.bucketName).file(parsedSource.objectPath);
    const [downloaded] = await sourceFile.download();
    buffer = downloaded;
    const [meta] = await sourceFile.getMetadata();
    if (meta?.contentType) mimeType = String(meta.contentType);
  }

  if (!buffer || !buffer.length) {
    throw new Error('Generated first frame contains no image bytes.');
  }

  const ext = extensionFromMimeType(mimeType);
  const objectPath = `reference-images/${userId}/${Date.now()}-${randomUUID()}.${ext}`;
  const file = storage.bucket(bucketName).file(objectPath);
  await file.save(buffer, {
    contentType: mimeType,
    resumable: false,
    metadata: {
      cacheControl: 'private, max-age=31536000, immutable',
    },
  });
  const gcsUri = `gs://${bucketName}/${objectPath}`;

  const compressedPreview = await createCompressedPreviewImage({ buffer, mimeType });
  const compressedExt = extensionFromMimeType(compressedPreview.mimeType);
  const previewObjectPath = `reference-images/${userId}/previews/${Date.now()}-${randomUUID()}.${compressedExt}`;
  const previewFile = storage.bucket(bucketName).file(previewObjectPath);
  await previewFile.save(compressedPreview.buffer, {
    contentType: compressedPreview.mimeType,
    resumable: false,
    metadata: {
      cacheControl: 'private, max-age=31536000, immutable',
    },
  });
  const previewCdnUrl = await getSignedReadUrl(previewFile);
  const previewGcsUri = `gs://${bucketName}/${previewObjectPath}`;
  const previewUrl = apiBaseUrl
    ? `${apiBaseUrl}/api/reference-image-file?gcsUri=${encodeURIComponent(previewGcsUri)}`
    : '';

  return {
    gcsUri,
    previewGcsUri,
    previewUrl,
    previewCdnUrl: previewCdnUrl || null,
    compressedPreviewUrl: previewCdnUrl || previewUrl || '',
    mimeType,
    modelId: String(generated?.modelId || '').trim(),
    templateVariant: String(generated?.templateVariant || '').trim(),
    promptTemplateVersion: String(generated?.promptTemplateVersion || 'v1').trim(),
    sourceGcsUri,
  };
};

const importRemoteReferenceImageToGcs = async ({
  userId = '',
  imageUrl = '',
  bucketName = '',
  apiBaseUrl = '',
}) => {
  const normalizedImageUrl = normalizeHttpUrl(imageUrl);
  if (!userId || !bucketName || !normalizedImageUrl) return null;
  try {
    const response = await fetch(normalizedImageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
      },
    });
    if (!response.ok) return null;
    const finalImageUrl = String(response.url || normalizedImageUrl).trim() || normalizedImageUrl;
    const headerMimeType = String(response.headers.get('content-type') || '').trim();
    const mimeType = resolveRemoteImageMimeType({
      headerMimeType,
      imageUrl: finalImageUrl,
    });
    const imageBuffer = Buffer.from(await response.arrayBuffer());
    if (!imageBuffer?.length || imageBuffer.length > 8 * 1024 * 1024) return null;

    const generated = {
      bytesBase64Encoded: imageBuffer.toString('base64'),
      mimeType,
      modelId: 'web-reference-import',
      templateVariant: '',
      promptTemplateVersion: 'web-import-v1',
    };
    const persisted = await persistGeneratedFirstFrame({
      userId,
      generated,
      bucketName,
      apiBaseUrl,
    });
    return persisted;
  } catch (error) {
    console.warn('Remote reference import skipped:', error instanceof Error ? error.message : String(error));
    return null;
  }
};

const ffprobeDuration = async (filePath) => {
  const { stdout } = await runCommand('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const value = Number(String(stdout || '').trim());
  return Number.isFinite(value) ? value : 0;
};

const toStitchedObjectPath = (userId) =>
  `stitched-videos/${userId}/${Date.now()}-${randomUUID()}.mp4`;

const buildTransitionFilter = ({ transition, clipCount, durations }) => {
  const transitionName = transition === 'dissolve' ? 'dissolve' : 'fade';
  const transitionDuration = 0.35;
  const lines = [];
  for (let i = 0; i < clipCount; i += 1) {
    lines.push(`[${i}:v]settb=AVTB,format=yuv420p[v${i}]`);
  }
  let runningOffset = Math.max(0.1, (durations[0] || 0) - transitionDuration);
  lines.push(`[v0][v1]xfade=transition=${transitionName}:duration=${transitionDuration}:offset=${runningOffset}[vx1]`);
  for (let i = 2; i < clipCount; i += 1) {
    runningOffset += Math.max(0.1, (durations[i - 1] || 0) - transitionDuration);
    lines.push(`[vx${i - 1}][v${i}]xfade=transition=${transitionName}:duration=${transitionDuration}:offset=${runningOffset}[vx${i}]`);
  }
  return {
    filter: lines.join(';'),
    outputLabel: `[vx${clipCount - 1}]`,
  };
};

const normalizeOrigin = (value = '') => {
  try {
    const parsed = new URL(String(value || '').trim());
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
};

const buildApiBaseUrl = (req) => {
  const forwardedProto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const forwardedHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim();
  const requestHost = String(req.get('host') || '').trim();
  const resolvedHost = forwardedHost || requestHost;
  const resolvedProto = forwardedProto || req.protocol || 'https';
  const normalizedClientOrigin = normalizeOrigin(clientOrigin);
  const lowerHost = resolvedHost.toLowerCase();

  if (normalizedClientOrigin && lowerHost.endsWith('.run.app')) {
    return normalizedClientOrigin;
  }
  if (resolvedHost) {
    return `${resolvedProto}://${resolvedHost}`;
  }
  return normalizedClientOrigin || `${resolvedProto}://localhost`;
};

const resolveMessageGcsUri = (message = {}) => {
  const direct = String(message?.gcsUri || message?.videoSourceUri || '');
  if (direct.startsWith('gs://')) return direct;
  const rawUrl = String(message?.videoUrl || '');
  if (!rawUrl) return null;
  if (rawUrl.startsWith('gs://')) return rawUrl;
  try {
    const parsed = new URL(rawUrl, 'http://local');
    const gcsUri = parsed.searchParams.get('gcsUri');
    return gcsUri && gcsUri.startsWith('gs://') ? gcsUri : null;
  } catch {
    return null;
  }
};

const isStripeReady = () => Boolean(stripe && hasValidStripeSecretKey);

const resolveStripeCheckoutUrls = (req) => {
  const base = buildApiBaseUrl(req).replace(/\/$/, '');
  const defaultSuccess = `${clientOrigin.replace(/\/$/, '')}/billing?status=success`;
  const defaultCancel = `${clientOrigin.replace(/\/$/, '')}/billing?status=cancel`;
  const requestSuccessUrl = String(req.body?.successUrl || '').trim();
  const requestCancelUrl = String(req.body?.cancelUrl || '').trim();
  return {
    successUrl: requestSuccessUrl || process.env.STRIPE_SUCCESS_URL || defaultSuccess || `${base}/billing?status=success`,
    cancelUrl: requestCancelUrl || process.env.STRIPE_CANCEL_URL || defaultCancel || `${base}/billing?status=cancel`,
  };
};

const categorizeGenerationError = (error) => {
  const message = error instanceof Error ? error.message : String(error || '');
  const normalized = message.toLowerCase();
  if (
    normalized.includes('vertex operation failed (13)') ||
    (normalized.includes('vertex') && normalized.includes('internal error')) ||
    normalized.includes('status":"internal"')
  ) {
    return { category: 'vertex_internal', retryable: true };
  }
  if (normalized.includes('no active subscription')) {
    return { category: 'subscription', retryable: false };
  }
  if (normalized.includes('usage limit reached') || normalized.includes('trial has ended')) {
    return { category: 'quota', retryable: false };
  }
  if (normalized.includes('permission') || normalized.includes('forbidden') || normalized.includes('403')) {
    return { category: 'permissions', retryable: false };
  }
  if (normalized.includes('timeout') || normalized.includes('deadline exceeded')) {
    return { category: 'timeout', retryable: true };
  }
  if (normalized.includes('mime type') || normalized.includes('invalid argument') || normalized.includes('missing prompt')) {
    return { category: 'validation', retryable: false };
  }
  return { category: 'unknown', retryable: true };
};

const SPEECH_NEGATIVE_PATTERN = /\b(no voiceover|no narration|without narration|no dialogue|no talking|no speaking|silent|mute|no voice)\b/i;

const shouldPrioritizeStudioAudioModel = ({
  prompt = '',
  userResponse = '',
  refinedPrompt = '',
}) => {
  const combined = `${prompt || ''}\n${userResponse || ''}\n${refinedPrompt || ''}`.trim();
  if (!combined) return false;
  return !SPEECH_NEGATIVE_PATTERN.test(combined);
};

const estimateGenerationCredits = ({
  durationSeconds = 4,
  model = '',
  resolution = '1080p',
  ratio = '16:9',
}) => {
  const seconds = Math.max(4, Math.min(30, Number(durationSeconds || 4)));
  const modelValue = String(model || '').trim();
  const resolutionValue = String(resolution || '1080p').trim().toLowerCase();
  const ratioValue = String(ratio || '16:9').trim();

  const modelMultiplier =
    modelValue === 'veo-3.1-generate-001' || modelValue === 'veo-3.1-generate-preview' ? 1.65 : 1;
  const resolutionMultiplier =
    resolutionValue === '4k' ? 3.6 : resolutionValue === '1080p' ? 1.4 : 1;
  const ratioMultiplier = ratioValue === '9:16' ? 1.05 : 1;
  const basePerSecond = 10;

  return Math.max(
    1,
    Math.ceil(seconds * basePerSecond * modelMultiplier * resolutionMultiplier * ratioMultiplier)
  );
};

const resolveStripeCustomerEmail = async (customerId) => {
  if (!stripe || !customerId) return null;
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if (customer && !customer.deleted) {
      return String(customer.email || '').trim().toLowerCase() || null;
    }
    return null;
  } catch {
    return null;
  }
};

const syncStripeSubscriptionObject = async ({
  subscriptionObject,
  eventId,
  eventType,
  fallbackClerkUserId = '',
}) => {
  if (!subscriptionObject || typeof subscriptionObject !== 'object') return;
  const stripeSubscriptionId = String(subscriptionObject.id || '');
  const stripeCustomerId = String(subscriptionObject.customer || '');
  const stripePriceId = String(subscriptionObject.items?.data?.[0]?.price?.id || '');
  if (!stripeSubscriptionId || !stripeCustomerId || !stripePriceId) {
    return;
  }

  let clerkUserId =
    String(subscriptionObject.metadata?.clerk_user_id || '').trim() || String(fallbackClerkUserId || '').trim();

  if (!clerkUserId) {
    const existingByCustomer = await getUserByStripeCustomerId({ stripeCustomerId });
    clerkUserId = String(existingByCustomer?.clerk_user_id || '').trim();
  }

  if (!clerkUserId) {
    const customerEmail = await resolveStripeCustomerEmail(stripeCustomerId);
    if (customerEmail) {
      const existingByEmail = await getUserByEmail({ email: customerEmail });
      clerkUserId = String(existingByEmail?.clerk_user_id || '').trim();
    }
  }

  if (!clerkUserId) {
    console.warn('Stripe subscription event ignored: unable to map customer to app user', {
      stripeSubscriptionId,
      stripeCustomerId,
      eventId,
      eventType,
    });
    return;
  }

  await setUserStripeCustomerId({ clerkUserId, stripeCustomerId });
  const synced = await upsertStripeSubscription({
    clerkUserId,
    stripeCustomerId,
    stripeSubscriptionId,
    stripePriceId,
    stripeStatus: String(subscriptionObject.status || ''),
    currentPeriodStartEpoch: Number(subscriptionObject.current_period_start || 0),
    currentPeriodEndEpoch: Number(subscriptionObject.current_period_end || 0),
    cancelAtPeriodEnd: Boolean(subscriptionObject.cancel_at_period_end),
    eventType,
    eventId,
    eventPayload: {
      status: subscriptionObject.status,
      stripe_subscription_id: stripeSubscriptionId,
      stripe_customer_id: stripeCustomerId,
      stripe_price_id: stripePriceId,
    },
  });
  if (!synced?.ok) {
    throw new Error(synced?.error || 'Failed to sync Stripe subscription');
  }
};

const refreshStripeSubscriptionForUser = async ({ clerkUserId, stripeCustomerId }) => {
  if (!isStripeReady() || !clerkUserId || !stripeCustomerId) return;
  try {
    const response = await stripe.subscriptions.list({
      customer: stripeCustomerId,
      status: 'all',
      limit: 10,
    });
    const preferredStatuses = new Set(['active', 'trialing', 'past_due', 'unpaid']);
    const candidate = (response?.data || [])
      .filter((subscription) => preferredStatuses.has(String(subscription?.status || '').toLowerCase()))
      .sort((a, b) => Number(b?.created || 0) - Number(a?.created || 0))[0];
    if (!candidate) return;
    await syncStripeSubscriptionObject({
      subscriptionObject: candidate,
      eventId: `manual_sync_${candidate.id}_${Date.now()}`,
      eventType: 'manual_subscription_refresh',
      fallbackClerkUserId: clerkUserId,
    });
  } catch (error) {
    console.warn(
      'Stripe subscription refresh failed:',
      error instanceof Error ? error.message : String(error)
    );
  }
};

const readSkillFiles = async () => {
  try {
    const entries = await fs.readdir(skillsDirectory, { withFileTypes: true });
    const skills = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const fullPath = path.join(skillsDirectory, entry.name);
      const content = await fs.readFile(fullPath, 'utf8');
      skills.push({
        id: entry.name,
        label: entry.name.replace(/\.md$/i, '').replace(/[-_]/g, ' '),
        defaultSelected: entry.name.toLowerCase() === 'default.md',
        content,
      });
    }
    return skills.sort((a, b) => a.label.localeCompare(b.label));
  } catch {
    return [];
  }
};

const ensureStripeCustomerForUser = async ({ clerkUserId, email, fullName }) => {
  if (!isStripeReady()) return null;
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!clerkUserId || !normalizedEmail) return null;

  const existingUser = await getUserByClerkId({ clerkUserId });
  const existingCustomerId = String(existingUser?.stripe_customer_id || '').trim();
  if (existingCustomerId) {
    return existingCustomerId;
  }

  let stripeCustomerId = '';
  try {
    const existingCustomers = await stripe.customers.list({ email: normalizedEmail, limit: 1 });
    stripeCustomerId = String(existingCustomers?.data?.[0]?.id || '').trim();
  } catch (error) {
    console.warn('Stripe customer lookup failed:', error instanceof Error ? error.message : String(error));
  }

  if (!stripeCustomerId) {
    const createdCustomer = await stripe.customers.create({
      email: normalizedEmail,
      name: fullName || undefined,
      metadata: {
        clerk_user_id: clerkUserId,
      },
    });
    stripeCustomerId = String(createdCustomer?.id || '').trim();
  }

  if (stripeCustomerId) {
    await setUserStripeCustomerId({
      clerkUserId,
      stripeCustomerId,
    });
    return stripeCustomerId;
  }

  return null;
};

const syncAuthenticatedUser = async (userId) => {
  if (!userId) return;
  const user = await clerkClient.users.getUser(userId);
  const primaryEmail = user?.emailAddresses?.[0]?.emailAddress || null;
  const fullName =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    user?.username ||
    null;
  await upsertUser({ clerkUserId: userId, email: primaryEmail, fullName });
  try {
    await ensureStripeCustomerForUser({
      clerkUserId: userId,
      email: primaryEmail,
      fullName,
    });
  } catch (error) {
    console.warn('Stripe customer sync failed:', error instanceof Error ? error.message : String(error));
  }
};

const requireApiAuth = (req, res, next) => {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
};

const resolveCountryCode = (req) => {
  const headerCandidates = [
    req.get('x-country-code'),
    req.get('x-appengine-country'),
    req.get('cf-ipcountry'),
    req.get('x-vercel-ip-country'),
  ];
  for (const value of headerCandidates) {
    if (!value) continue;
    const code = String(value).trim().toUpperCase();
    if (code.length === 2) return code;
  }
  return null;
};

const enforceGeoBlockOnGenerate = (req, res, next) => {
  if (!geoBlockEnabled) {
    next();
    return;
  }

  const countryCode = resolveCountryCode(req);
  if (!countryCode) {
    next();
    return;
  }

  if (blockedCountryCodes.has(countryCode)) {
    res.status(403).send(`Access from ${countryCode} is not allowed for video generation.`);
    return;
  }

  next();
};

const WORKFLOW_NODE_TYPES = new Set([
  'input',
  'value',
  'template',
  'wait',
  'condition',
  'merge',
  'http_call',
  'video_generate',
  'video_stitch',
]);

const activeWorkflowRuns = new Map();

const safeJsonObject = (value, fallback = {}) => {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
};

const toErrorMessage = (error) => (error instanceof Error ? error.message : String(error || 'Unknown error'));

const resolvePathValue = (source, pathValue) => {
  const pathText = String(pathValue || '').trim();
  if (!pathText) return undefined;
  const parts = pathText.split('.').map((part) => part.trim()).filter(Boolean);
  let current = source;
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined;
    current = current[part];
  }
  return current;
};

const renderTemplateString = (template, context) =>
  String(template || '').replace(/\{\{\s*([^}]+)\s*\}\}/g, (_match, rawPath) => {
    const value = resolvePathValue(context, rawPath);
    if (value == null) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  });

const renderTemplateValue = (value, context) => {
  if (typeof value === 'string') return renderTemplateString(value, context);
  if (Array.isArray(value)) return value.map((item) => renderTemplateValue(item, context));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = renderTemplateValue(child, context);
    }
    return result;
  }
  return value;
};

const normalizeWorkflowGraph = (graphJson = {}) => {
  const raw = safeJsonObject(graphJson, {});
  const nodeMap = new Map();
  const nodes = [];
  for (const candidate of Array.isArray(raw.nodes) ? raw.nodes : []) {
    const id = String(candidate?.id || '').trim();
    if (!id || nodeMap.has(id)) continue;
    const type = String(candidate?.type || '').trim().toLowerCase();
    if (!WORKFLOW_NODE_TYPES.has(type)) continue;
    const normalizedNode = {
      id,
      type,
      name: String(candidate?.name || id),
      config: safeJsonObject(candidate?.config, {}),
      position: safeJsonObject(candidate?.position, {}),
    };
    nodeMap.set(id, normalizedNode);
    nodes.push(normalizedNode);
  }

  const edges = [];
  const seenEdges = new Set();
  for (const candidate of Array.isArray(raw.edges) ? raw.edges : []) {
    const from = String(candidate?.from || candidate?.source || candidate?.from_node_id || '').trim();
    const to = String(candidate?.to || candidate?.target || candidate?.to_node_id || '').trim();
    if (!from || !to) continue;
    if (!nodeMap.has(from) || !nodeMap.has(to)) continue;
    const key = `${from}->${to}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    edges.push({
      id: String(candidate?.id || key),
      from,
      to,
      fromPort: String(candidate?.fromPort || candidate?.from_port || candidate?.sourceHandle || '').trim() || null,
      toPort: String(candidate?.toPort || candidate?.to_port || candidate?.targetHandle || '').trim() || null,
    });
  }

  return {
    nodes,
    edges,
    meta: safeJsonObject(raw.meta, {}),
  };
};

const topologicallySortWorkflowGraph = ({ nodes = [], edges = [] }) => {
  const indegree = new Map();
  const adjacency = new Map();
  for (const node of nodes) {
    indegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }
  for (const edge of edges) {
    indegree.set(edge.to, (indegree.get(edge.to) || 0) + 1);
    adjacency.get(edge.from)?.push(edge.to);
  }
  const queue = [];
  for (const node of nodes) {
    if ((indegree.get(node.id) || 0) === 0) queue.push(node.id);
  }
  const ordered = [];
  while (queue.length > 0) {
    const current = queue.shift();
    ordered.push(current);
    const targets = adjacency.get(current) || [];
    for (const target of targets) {
      const nextValue = (indegree.get(target) || 0) - 1;
      indegree.set(target, nextValue);
      if (nextValue === 0) queue.push(target);
    }
  }
  if (ordered.length !== nodes.length) {
    throw new Error('Workflow graph must be a DAG. Cycles are not supported.');
  }
  return ordered;
};

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const extractVideoUris = (value, collector = []) => {
  if (Array.isArray(value)) {
    for (const item of value) extractVideoUris(item, collector);
    return collector;
  }
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) extractVideoUris(child, collector);
    return collector;
  }
  if (typeof value === 'string' && value.startsWith('gs://')) {
    collector.push(value);
  }
  return collector;
};

const uniqueValues = (items = []) => [...new Set(items.filter(Boolean))];

const stitchVideoUrisInternal = async ({ videoUris = [], transition = 'cut', userId }) => {
  const allowedTransitions = new Set(['cut', 'dissolve', 'fade']);
  const selectedTransition = allowedTransitions.has(String(transition || '').toLowerCase())
    ? String(transition || '').toLowerCase()
    : 'cut';
  const sanitizedVideoUris = uniqueValues(
    (Array.isArray(videoUris) ? videoUris : [])
      .map((item) => String(item || '').trim())
      .filter((item) => item.startsWith('gs://'))
  );
  if (sanitizedVideoUris.length < 2) {
    throw new Error('At least two gs:// video URIs are required for stitching.');
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veo-stitch-'));
  try {
    const localFiles = [];
    for (let i = 0; i < sanitizedVideoUris.length; i += 1) {
      const parsed = parseGcsUri(sanitizedVideoUris[i]);
      if (!parsed) continue;
      const localPath = path.join(tempDir, `clip-${String(i + 1).padStart(2, '0')}.mp4`);
      await storage.bucket(parsed.bucketName).file(parsed.objectPath).download({ destination: localPath });
      localFiles.push(localPath);
    }
    if (localFiles.length < 2) {
      throw new Error('Unable to resolve enough clips for stitching.');
    }

    const outputPath = path.join(tempDir, `stitched-${randomUUID()}.mp4`);
    if (selectedTransition === 'cut') {
      const concatListPath = path.join(tempDir, 'concat-list.txt');
      const content = localFiles.map((filePath) => `file '${filePath.replace(/'/g, "'\\''")}'`).join('\n');
      await fs.writeFile(concatListPath, content, 'utf8');
      await runCommand('ffmpeg', [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c',
        'copy',
        outputPath,
      ]);
    } else {
      const durations = [];
      for (const filePath of localFiles) {
        durations.push(await ffprobeDuration(filePath));
      }
      const transitionFilter = buildTransitionFilter({
        transition: selectedTransition,
        clipCount: localFiles.length,
        durations,
      });
      const args = ['-y'];
      for (const filePath of localFiles) {
        args.push('-i', filePath);
      }
      args.push(
        '-filter_complex',
        transitionFilter.filter,
        '-map',
        transitionFilter.outputLabel,
        '-an',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        outputPath
      );
      await runCommand('ffmpeg', args);
    }

    const bucketName = parseBucketFromOutputUri();
    if (!bucketName) {
      throw new Error('Missing VERTEX_OUTPUT_GCS_URI bucket configuration');
    }
    const stitchedObjectPath = toStitchedObjectPath(userId || 'unknown');
    const destination = storage.bucket(bucketName).file(stitchedObjectPath);
    const stitchedBuffer = await fs.readFile(outputPath);
    await destination.save(stitchedBuffer, {
      contentType: 'video/mp4',
      resumable: false,
    });
    return {
      stitchedUri: `gs://${bucketName}/${stitchedObjectPath}`,
      transition: selectedTransition,
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
};

const executeWorkflowNode = async ({
  node,
  runInput,
  upstreamNodeIds,
  upstreamOutputs,
  nodeOutputs,
  clerkUserId,
}) => {
  const context = {
    input: runInput,
    nodes: nodeOutputs,
    upstream: upstreamOutputs,
  };
  const config = safeJsonObject(node.config, {});

  if (node.type === 'input') {
    return safeJsonObject(runInput, {});
  }

  if (node.type === 'value') {
    return safeJsonObject(config.value, {});
  }

  if (node.type === 'template') {
    const templateText = String(config.template || config.prompt || '').trim();
    return {
      text: renderTemplateString(templateText, context),
    };
  }

  if (node.type === 'wait') {
    const delayMs = Math.max(0, Math.min(Number(config.delayMs || config.ms || 400), 120000));
    await sleepMs(delayMs);
    return { waitedMs: delayMs };
  }

  if (node.type === 'condition') {
    const operator = String(config.operator || 'not_empty').toLowerCase();
    const leftPath = String(config.leftPath || config.path || '').trim();
    const leftValue = leftPath ? resolvePathValue(context, leftPath) : renderTemplateValue(config.left, context);
    const rightValue = renderTemplateValue(config.value, context);
    let pass = false;
    if (operator === 'eq') pass = leftValue === rightValue;
    else if (operator === 'neq') pass = leftValue !== rightValue;
    else if (operator === 'contains') pass = String(leftValue || '').includes(String(rightValue || ''));
    else if (operator === 'gt') pass = Number(leftValue || 0) > Number(rightValue || 0);
    else if (operator === 'lt') pass = Number(leftValue || 0) < Number(rightValue || 0);
    else pass = Boolean(leftValue);
    return {
      pass,
      operator,
      leftValue,
      rightValue,
    };
  }

  if (node.type === 'merge') {
    const upstreamList = upstreamNodeIds.map((id) => upstreamOutputs[id]).filter((item) => item != null);
    const explicitUris = renderTemplateValue(config.videoUris || [], context);
    const mergedUris = uniqueValues(
      extractVideoUris(explicitUris, []).concat(
        extractVideoUris(upstreamList, [])
      )
    );
    return {
      count: upstreamList.length,
      items: upstreamList,
      videoUris: mergedUris,
    };
  }

  if (node.type === 'http_call') {
    const url = renderTemplateString(config.url || '', context).trim();
    if (!url) throw new Error('http_call node requires config.url');
    const method = String(config.method || 'GET').toUpperCase();
    const headers = safeJsonObject(renderTemplateValue(config.headers || {}, context), {});
    const bodyValue = config.body == null ? null : renderTemplateValue(config.body, context);
    const response = await fetch(url, {
      method,
      headers,
      body: bodyValue == null ? undefined : (typeof bodyValue === 'string' ? bodyValue : JSON.stringify(bodyValue)),
    });
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : await response.text();
    return {
      ok: response.ok,
      status: response.status,
      payload,
    };
  }

  if (node.type === 'video_generate') {
    const promptTemplate = String(config.promptTemplate || config.prompt || '').trim();
    const upstreamPrompt = upstreamNodeIds
      .map((id) => upstreamOutputs[id])
      .map((output) => String(output?.text || output?.prompt || '').trim())
      .find(Boolean);
    const promptText = renderTemplateString(promptTemplate || upstreamPrompt || '', context).trim();
    if (!promptText) {
      throw new Error(`video_generate node "${node.id}" requires promptTemplate or upstream text.`);
    }
    const { generateVideoFlow } = await import('./agent.js');
    const flowResult = await generateVideoFlow.run({
      prompt: promptText,
      userResponse: 'Just generate',
      previousPlan: 'Workflow execution',
      refinedPrompt: promptText,
      previewOnly: false,
      intentHint: String(config.intentHint || 'auto'),
      ratio: String(config.ratio || '16:9'),
      durationSeconds: Number(config.durationSeconds || 4),
      resolution: String(config.resolution || '1080p'),
      model: String(config.model || ''),
      outputStorageUri: process.env.VERTEX_OUTPUT_GCS_URI,
      projectId: process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT,
      location: process.env.GCP_LOCATION || 'us-central1',
      veoModelId: String(config.veoModelId || process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-generate-preview'),
      skillContext: '',
      memoryContext: '',
    });
    const result = flowResult?.output ?? flowResult?.result ?? flowResult;
    if (!result || result.type !== 'video') {
      throw new Error(`video_generate node "${node.id}" failed: ${JSON.stringify(result || {})}`);
    }
    if (!result.videoUri && !result.videoBytes) {
      throw new Error(`video_generate node "${node.id}" returned no video output.`);
    }
    return {
      prompt: promptText,
      videoSourceUri: result.videoUri || null,
      metadata: safeJsonObject(result.metadata, {}),
      usedBytesFallback: Boolean(result.videoBytes && !result.videoUri),
    };
  }

  if (node.type === 'video_stitch') {
    const explicitUris = renderTemplateValue(config.videoUris || [], context);
    const upstreamUris = extractVideoUris(upstreamNodeIds.map((id) => upstreamOutputs[id]), []);
    const videoUris = uniqueValues(extractVideoUris(explicitUris, []).concat(upstreamUris));
    if (videoUris.length === 1) {
      return {
        stitchedUri: videoUris[0],
        transition: String(config.transition || 'cut'),
        bypassed: true,
      };
    }
    const stitched = await stitchVideoUrisInternal({
      videoUris,
      transition: String(config.transition || 'cut'),
      userId: clerkUserId,
    });
    return stitched;
  }

  throw new Error(`Unsupported workflow node type: ${node.type}`);
};

const executeWorkflowRunInternal = async ({ runId, clerkUserId }) => {
  const run = await getWorkflowRunById({ clerkUserId, runId });
  if (!run) return;
  try {
    await updateWorkflowRunState({
      runId,
      status: 'running',
      markStarted: true,
    });

    const graph = normalizeWorkflowGraph(run.graph_json);
    if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) {
      throw new Error('Workflow version has no executable nodes.');
    }

    const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
    const orderedNodeIds = topologicallySortWorkflowGraph(graph);
    const nodeOutputs = {};
    const runInput = safeJsonObject(run.input_json, {});

    for (const nodeId of orderedNodeIds) {
      const node = nodeById.get(nodeId);
      const upstreamNodeIds = graph.edges.filter((edge) => edge.to === nodeId).map((edge) => edge.from);
      const upstreamOutputs = {};
      for (const upstreamId of upstreamNodeIds) {
        if (nodeOutputs[upstreamId] !== undefined) {
          upstreamOutputs[upstreamId] = nodeOutputs[upstreamId];
        }
      }
      const nodeRun = await createWorkflowNodeRun({
        workflowRunId: runId,
        nodeId: node.id,
        nodeType: node.type,
        status: 'running',
        inputJson: {
          config: node.config || {},
          upstreamNodeIds,
          upstreamOutputs,
        },
      });
      try {
        const output = await executeWorkflowNode({
          node,
          runInput,
          upstreamNodeIds,
          upstreamOutputs,
          nodeOutputs,
          clerkUserId,
        });
        nodeOutputs[node.id] = output;
        if (nodeRun?.id) {
          await updateWorkflowNodeRun({
            nodeRunId: nodeRun.id,
            status: 'succeeded',
            outputJson: output,
            markFinished: true,
          });
        }
      } catch (nodeError) {
        if (nodeRun?.id) {
          await updateWorkflowNodeRun({
            nodeRunId: nodeRun.id,
            status: 'failed',
            errorJson: {
              message: toErrorMessage(nodeError),
              nodeId: node.id,
            },
            markFinished: true,
          });
        }
        throw nodeError;
      }
    }

    const outputNodeId = String(graph.meta?.outputNodeId || orderedNodeIds[orderedNodeIds.length - 1] || '').trim();
    const finalOutput = outputNodeId ? nodeOutputs[outputNodeId] : null;
    await updateWorkflowRunState({
      runId,
      status: 'succeeded',
      outputJson: {
        outputNodeId: outputNodeId || null,
        finalOutput,
        nodeOutputs,
      },
      markFinished: true,
    });
  } catch (error) {
    await updateWorkflowRunState({
      runId,
      status: 'failed',
      errorSummary: toErrorMessage(error),
      markFinished: true,
    });
  }
};

const queueWorkflowRunExecution = ({ runId, clerkUserId }) => {
  const key = `${clerkUserId}:${runId}`;
  if (activeWorkflowRuns.has(key)) return;
  const promise = executeWorkflowRunInternal({ runId, clerkUserId })
    .catch((error) => {
      console.error('Workflow execution failure:', error);
    })
    .finally(() => {
      activeWorkflowRuns.delete(key);
    });
  activeWorkflowRuns.set(key, promise);
};

const buildDefaultWorkflowGraph = () => ({
  nodes: [
    {
      id: 'input',
      type: 'input',
      name: 'Workflow Input',
      config: {},
    },
    {
      id: 'prompt',
      type: 'template',
      name: 'Prompt Template',
      config: {
        template: 'Create a short cinematic ad for {{input.topic}} with tone {{input.tone}}.',
      },
    },
    {
      id: 'clip',
      type: 'video_generate',
      name: 'Generate Clip',
      config: {
        promptTemplate: '{{nodes.prompt.text}}',
        durationSeconds: 4,
        ratio: '16:9',
        resolution: '1080p',
        intentHint: 'auto',
      },
    },
  ],
  edges: [
    { id: 'e-input-prompt', from: 'input', to: 'prompt' },
    { id: 'e-prompt-clip', from: 'prompt', to: 'clip' },
  ],
  meta: {
    outputNodeId: 'clip',
  },
});

const resolveWorkflowVersionForRun = ({ workflow, requestedVersionId = '' }) => {
  const versions = Array.isArray(workflow?.versions) ? workflow.versions : [];
  if (!versions.length) return null;
  const requested = String(requestedVersionId || '').trim();
  if (requested) {
    const matched = versions.find((version) => String(version.id) === requested);
    if (matched) return matched;
  }
  const currentVersionId = String(workflow?.current_version_id || '').trim();
  if (currentVersionId) {
    const currentVersion = versions.find((version) => String(version.id) === currentVersionId);
    if (currentVersion) return currentVersion;
  }
  const published = versions.find((version) => Boolean(version.is_published));
  if (published) return published;
  return versions[0] || null;
};

app.get('/api/video-file', requireApiAuth, async (req, res) => {
  try {
    const gcsUri = String(req.query.gcsUri || '');
    const parsed = parseGcsUri(gcsUri);
    if (!parsed) {
      res.status(400).send('Invalid gcsUri');
      return;
    }

    const file = storage.bucket(parsed.bucketName).file(parsed.objectPath);
    const [fileMetadata] = await file.getMetadata();
    res.setHeader('Content-Type', fileMetadata.contentType || 'video/mp4');
    res.setHeader('Content-Length', String(fileMetadata.size));
    file.createReadStream().pipe(res);
  } catch (error) {
    console.error('Video file stream error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to stream video');
  }
});

const normalizeHistoryCollectionItems = (value = []) => {
  const items = Array.isArray(value) ? value : [];
  return items
    .map((item, index) => {
      if (!item || typeof item !== 'object') return null;
      const sourcePageUrl = String(item.sourcePageUrl || item.url || '').trim();
      const previewImageUrl = String(item.previewImageUrl || item.imageUrl || item.previewUrl || '').trim();
      const url = String(item.url || sourcePageUrl || previewImageUrl).trim();
      const title = String(item.title || `Reference ${index + 1}`).trim();
      const styleTagsRaw = Array.isArray(item.style_tags)
        ? item.style_tags
        : (Array.isArray(item.styleTags) ? item.styleTags : []);
      const styleTags = Array.from(
        new Set(
          styleTagsRaw
            .map((tag) => String(tag || '').trim())
            .filter(Boolean)
        )
      ).slice(0, 10);
      const domain = String(
        item.domain ||
        extractDomainFromUrl(sourcePageUrl || url || previewImageUrl) ||
        ''
      ).trim();
      const imageGcsUri = String(item.imageGcsUri || item.gcsUri || '').trim();
      const imageMimeType = String(item.imageMimeType || item.mimeType || '').trim();
      const imageSource = String(item.imageSource || '').trim();
      const reason = String(item.reason || '').trim();
      if (!title && !previewImageUrl && !imageGcsUri && !url) return null;
      return {
        title,
        url,
        domain,
        reason,
        style_tags: styleTags,
        previewImageUrl,
        imageGcsUri,
        imageMimeType,
        imageSource,
        sourcePageUrl,
      };
    })
    .filter(Boolean)
    .slice(0, Math.max(8, DUNDAS_MAX_REFERENCE_RESULTS * 2));
};

const parseHistoryAgentPlanPayload = (value = '') => {
  const parsed = parseJsonObjectFromText(value);
  if (!parsed || typeof parsed !== 'object') return null;
  return {
    workflowProfile: String(parsed.workflowProfile || '').trim(),
    buildProcess: Array.isArray(parsed.buildProcess)
      ? parsed.buildProcess.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 12)
      : [],
    missingFields: Array.isArray(parsed.missingFields)
      ? parsed.missingFields.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 12)
      : [],
    collectionItems: normalizeHistoryCollectionItems(parsed.collectionItems),
    grounding: parsed.grounding && typeof parsed.grounding === 'object' ? parsed.grounding : null,
  };
};

app.get('/api/history', requireApiAuth, async (req, res) => {
  try {
    const offset = Math.max(0, Number(req.query.offset || 0));
    const limit = Math.min(20, Math.max(1, Number(req.query.limit || 6)));
    const messageLimit = Math.min(80, Math.max(8, Number(req.query.messageLimit || 28)));
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const conversationPage = await getConversationHistoryPage({ clerkUserId: userId, offset, limit });
    const conversationRows = Array.isArray(conversationPage?.rows) ? conversationPage.rows : [];
    const conversationIds = conversationRows
      .map((row) => String(row?.conversation_id || '').trim())
      .filter(Boolean);

    if (conversationIds.length === 0) {
      res.json({
        chats: [],
        page: {
          offset,
          limit,
          hasMore: Boolean(conversationPage?.hasMore),
          nextOffset: Number(conversationPage?.nextOffset || offset),
        },
      });
      return;
    }

    const perConversationFetchCap = Math.min(240, Math.max(messageLimit + 16, Math.round(messageLimit * 1.75)));
    const [memoryEntries, videoRequests] = await Promise.all([
      getAgentMemoryForConversations({
        clerkUserId: userId,
        conversationIds,
        maxMessagesPerConversation: perConversationFetchCap,
      }),
      getSuccessfulVideoRequestsForConversations({
        clerkUserId: userId,
        conversationIds,
        maxVideosPerConversation: perConversationFetchCap,
      }),
    ]);

    const events = [];
    for (const entry of memoryEntries) {
      events.push({
        kind: 'memory',
        conversationId: entry.conversation_id || 'default',
        createdAt: entry.created_at,
        role: entry.role,
        content: entry.content,
      });
    }

    const apiBaseUrl = buildApiBaseUrl(req);
    for (const video of videoRequests) {
      const parsed = parseGcsUri(video.video_uri);
      const resolvedVideoUrl = parsed
        ? `${apiBaseUrl}/api/video-file?gcsUri=${encodeURIComponent(video.video_uri)}`
        : video.video_uri;
      events.push({
        kind: 'video',
        requestId: video.id,
        conversationId: video.conversation_id || 'default',
        createdAt: video.event_at || video.completed_at || video.created_at,
        prompt: video.user_response || video.prompt || 'Generated video',
        videoUrl: resolvedVideoUrl,
        videoSourceUri: video.video_uri,
        rating: video.rating == null ? null : Number(video.rating),
      });
    }

    const eventPriority = (event) => {
      if (event.kind === 'video') return 6;
      const roleOrder = {
        user_prompt: 1,
        agent_plan: 2,
        agent_plan_payload: 2.5,
        user_reply: 3,
        agent_answer: 4,
        final_prompt: 5,
        video_meta: 7,
      };
      return roleOrder[event.role] || 10;
    };
    events.sort((a, b) => {
      const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      // Keep refined prompt before video when both belong to the same generation window.
      if (
        a.conversationId === b.conversationId &&
        Math.abs(timeDiff) <= 5 * 60 * 1000
      ) {
        const memoryRoleBeforeVideo = new Set(['user_reply', 'agent_answer', 'final_prompt']);
        const involvesVideoAndOrderedMemory =
          (a.kind === 'video' && b.kind === 'memory' && memoryRoleBeforeVideo.has(b.role)) ||
          (b.kind === 'video' && a.kind === 'memory' && memoryRoleBeforeVideo.has(a.role));
        if (involvesVideoAndOrderedMemory) {
          return eventPriority(a) - eventPriority(b);
        }
      }
      if (timeDiff !== 0) return timeDiff;
      return eventPriority(a) - eventPriority(b);
    });
    const chatsById = new Map();
    const pendingPlanPayloadByConversation = new Map();

    const ensureChat = (conversationId) => {
      if (!chatsById.has(conversationId)) {
        chatsById.set(conversationId, {
          id: conversationId,
          title: 'New Story',
          firstAt: null,
          lastAt: null,
          messages: [],
        });
      }
      return chatsById.get(conversationId);
    };

    for (const event of events) {
      const chat = ensureChat(event.conversationId);
      if (!chat.firstAt || new Date(event.createdAt) < new Date(chat.firstAt)) {
        chat.firstAt = event.createdAt;
      }
      if (!chat.lastAt || new Date(event.createdAt) > new Date(chat.lastAt)) {
        chat.lastAt = event.createdAt;
      }

      const ts = formatTimestamp(event.createdAt);
      if (event.kind === 'memory') {
        if (event.role === 'user_prompt') {
          chat.messages.push({
            id: `${event.conversationId}-user-${chat.messages.length}`,
            type: 'video',
            prompt: event.content,
            isGenerating: false,
            timestamp: ts,
          });
          if (chat.title === 'New Story') {
            chat.title = event.content.length > 28 ? `${event.content.slice(0, 28)}...` : event.content;
          }
        } else if (event.role === 'agent_plan') {
          const pendingPayload = pendingPlanPayloadByConversation.get(event.conversationId) || null;
          if (pendingPayload) pendingPlanPayloadByConversation.delete(event.conversationId);
          chat.messages.push({
            id: `${event.conversationId}-plan-${chat.messages.length}`,
            type: 'agent_plan',
            text: event.content,
            workflowProfile: pendingPayload?.workflowProfile || '',
            buildProcess: pendingPayload?.buildProcess || [],
            missingFields: pendingPayload?.missingFields || [],
            collectionItems: pendingPayload?.collectionItems || [],
            grounding: pendingPayload?.grounding || null,
            timestamp: ts,
          });
        } else if (event.role === 'agent_plan_payload') {
          const parsedPayload = parseHistoryAgentPlanPayload(event.content);
          if (!parsedPayload) continue;
          let latestPlanIndex = -1;
          for (let i = chat.messages.length - 1; i >= 0; i -= 1) {
            if (chat.messages[i]?.type === 'agent_plan') {
              latestPlanIndex = i;
              break;
            }
          }
          if (latestPlanIndex >= 0) {
            const existing = chat.messages[latestPlanIndex] || {};
            chat.messages[latestPlanIndex] = {
              ...existing,
              workflowProfile: String(existing.workflowProfile || parsedPayload.workflowProfile || '').trim(),
              buildProcess:
                Array.isArray(existing.buildProcess) && existing.buildProcess.length > 0
                  ? existing.buildProcess
                  : parsedPayload.buildProcess,
              missingFields:
                Array.isArray(existing.missingFields) && existing.missingFields.length > 0
                  ? existing.missingFields
                  : parsedPayload.missingFields,
              collectionItems:
                Array.isArray(existing.collectionItems) && existing.collectionItems.length > 0
                  ? existing.collectionItems
                  : parsedPayload.collectionItems,
              grounding: existing.grounding || parsedPayload.grounding || null,
            };
          } else {
            pendingPlanPayloadByConversation.set(event.conversationId, parsedPayload);
          }
        } else if (event.role === 'user_reply') {
          chat.messages.push({
            id: `${event.conversationId}-reply-${chat.messages.length}`,
            type: 'user_reply',
            prompt: event.content,
            timestamp: ts,
          });
        } else if (event.role === 'agent_answer') {
          chat.messages.push({
            id: `${event.conversationId}-answer-${chat.messages.length}`,
            type: 'agent_answer',
            text: event.content,
            timestamp: ts,
          });
        } else if (event.role === 'final_prompt') {
          chat.messages.push({
            id: `${event.conversationId}-refined-${chat.messages.length}`,
            type: 'refined_prompt',
            text: event.content,
            timestamp: ts,
          });
        }
      } else if (event.kind === 'video' && event.videoUrl) {
        chat.messages.push({
          id: `${event.conversationId}-video-${chat.messages.length}`,
          type: 'video',
          requestId: event.requestId,
          rating: event.rating,
          prompt: event.prompt,
          videoUrl: event.videoUrl,
          videoSourceUri: event.videoSourceUri,
          isGenerating: false,
          timestamp: ts,
        });
      }
    }
    const chats = conversationIds.map((conversationId) => ensureChat(conversationId)).map((chat) => {
      const trimmedMessages = chat.messages.length > messageLimit
        ? chat.messages.slice(-messageLimit)
        : chat.messages;
      let title = chat.title;
      if (!title || title === 'New Story') {
        const titleCandidate = trimmedMessages.find((message) => message.type === 'video' && message.prompt)?.prompt
          || trimmedMessages.find((message) => message.type === 'user_reply' && message.prompt)?.prompt
          || trimmedMessages.find((message) => message.type === 'video' && message.videoUrl)?.prompt
          || '';
        if (titleCandidate) {
          title = titleCandidate.length > 28 ? `${titleCandidate.slice(0, 28)}...` : titleCandidate;
        }
      }
      return {
        id: chat.id,
        title: title || 'New Story',
        messages: trimmedMessages,
      };
    });

    res.json({
      chats,
      page: {
        offset,
        limit,
        hasMore: Boolean(conversationPage?.hasMore),
        nextOffset: Number(conversationPage?.nextOffset || (offset + chats.length)),
      },
    });
  } catch (error) {
    console.error('History Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load history');
  }
});

app.get('/api/workflows', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const workflows = await listWorkflowDefinitions({ clerkUserId: userId, limit: 80 });
    res.json({ workflows });
  } catch (error) {
    console.error('List workflows error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to list workflows');
  }
});

app.post('/api/workflows', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).send('Workflow name is required.');
      return;
    }
    const description = String(req.body?.description || '').trim();
    const graph = safeJsonObject(req.body?.graph, buildDefaultWorkflowGraph());
    const created = await createWorkflowDefinition({
      clerkUserId: userId,
      name,
      description,
      graphJson: graph,
    });
    if (!created?.workflow?.id) {
      res.status(500).send('Failed to create workflow.');
      return;
    }
    res.json({
      workflow: created.workflow,
      version: created.version,
    });
  } catch (error) {
    console.error('Create workflow error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to create workflow');
  }
});

app.get('/api/workflows/:workflowId', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const workflowId = String(req.params.workflowId || '').trim();
    const workflow = await getWorkflowDefinitionById({
      clerkUserId: userId,
      workflowId,
    });
    if (!workflow) {
      res.status(404).send('Workflow not found');
      return;
    }
    res.json({ workflow });
  } catch (error) {
    console.error('Get workflow error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load workflow');
  }
});

app.post('/api/workflows/:workflowId/versions', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const workflowId = String(req.params.workflowId || '').trim();
    const graph = safeJsonObject(req.body?.graph, null);
    if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) {
      res.status(400).send('Workflow graph with nodes is required.');
      return;
    }
    const version = await createWorkflowVersion({
      clerkUserId: userId,
      workflowId,
      graphJson: graph,
      publish: Boolean(req.body?.publish),
    });
    if (!version?.id) {
      res.status(404).send('Workflow not found or version creation failed.');
      return;
    }
    res.json({ version });
  } catch (error) {
    console.error('Create workflow version error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to create workflow version');
  }
});

app.post('/api/workflows/:workflowId/publish', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const workflowId = String(req.params.workflowId || '').trim();
    const versionId = String(req.body?.versionId || '').trim();
    if (!versionId) {
      res.status(400).send('versionId is required');
      return;
    }
    const published = await publishWorkflowVersion({
      clerkUserId: userId,
      workflowId,
      versionId,
    });
    if (!published) {
      res.status(404).send('Workflow/version not found');
      return;
    }
    res.json({ ok: true, workflowId, versionId });
  } catch (error) {
    console.error('Publish workflow version error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to publish workflow version');
  }
});

app.get('/api/workflows/:workflowId/runs', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const workflowId = String(req.params.workflowId || '').trim();
    const runs = await listWorkflowRuns({
      clerkUserId: userId,
      workflowId,
      limit: Math.min(200, Math.max(1, Number(req.query.limit || 80))),
    });
    res.json({ runs });
  } catch (error) {
    console.error('List workflow runs error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to list workflow runs');
  }
});

app.post('/api/workflows/:workflowId/runs', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const workflowId = String(req.params.workflowId || '').trim();
    const workflow = await getWorkflowDefinitionById({
      clerkUserId: userId,
      workflowId,
    });
    if (!workflow?.id) {
      res.status(404).send('Workflow not found');
      return;
    }

    const selectedVersion = resolveWorkflowVersionForRun({
      workflow,
      requestedVersionId: req.body?.workflowVersionId,
    });
    if (!selectedVersion?.id) {
      res.status(400).send('No workflow version available to run.');
      return;
    }

    const run = await createWorkflowRun({
      clerkUserId: userId,
      workflowId: workflow.id,
      workflowVersionId: selectedVersion.id,
      inputJson: safeJsonObject(req.body?.input, {}),
      status: 'queued',
    });
    if (!run?.id) {
      res.status(500).send('Failed to create workflow run.');
      return;
    }
    queueWorkflowRunExecution({
      runId: run.id,
      clerkUserId: userId,
    });
    res.json({
      run: {
        ...run,
        workflow_name: workflow.name,
        version_number: selectedVersion.version_number,
      },
    });
  } catch (error) {
    console.error('Create workflow run error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to start workflow run');
  }
});

app.get('/api/workflow-runs/:runId', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const runId = String(req.params.runId || '').trim();
    const run = await getWorkflowRunById({
      clerkUserId: userId,
      runId,
    });
    if (!run) {
      res.status(404).send('Workflow run not found');
      return;
    }
    res.json({ run });
  } catch (error) {
    console.error('Get workflow run error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load workflow run');
  }
});

app.post('/api/workflow-runs/:runId/retry-failed', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const runId = String(req.params.runId || '').trim();
    const originalRun = await getWorkflowRunById({
      clerkUserId: userId,
      runId,
    });
    if (!originalRun) {
      res.status(404).send('Workflow run not found');
      return;
    }
    const retryRun = await createWorkflowRun({
      clerkUserId: userId,
      workflowId: originalRun.workflow_id,
      workflowVersionId: originalRun.workflow_version_id,
      inputJson: safeJsonObject(originalRun.input_json, {}),
      status: 'queued',
    });
    if (!retryRun?.id) {
      res.status(500).send('Failed to create retry run');
      return;
    }
    queueWorkflowRunExecution({
      runId: retryRun.id,
      clerkUserId: userId,
    });
    res.json({ run: retryRun });
  } catch (error) {
    console.error('Retry workflow run error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to retry workflow run');
  }
});

app.post('/api/bootstrap', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const user = await getUserByClerkId({ clerkUserId: userId });
    const email = String(user?.email || '').trim().toLowerCase();
    const professional = isProfessionalEmail(email);
    const recommendedAgentMode = professional ? 'pro' : 'quick';
    res.json({
      ok: true,
      email,
      isProfessionalEmail: professional,
      recommendedAgentMode,
      recommendedRoute: recommendedAgentMode === 'pro' ? '/create/pro' : '/create',
    });
  } catch (error) {
    console.error('Bootstrap Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to bootstrap user');
  }
});

app.get('/api/plans', requireApiAuth, async (_req, res) => {
  try {
    const plans = await getPlanCatalog();
    res.json({
      plans: plans.map((plan) => ({
        code: plan.code,
        name: plan.name,
        priceCents: Number(plan.price_cents || 0),
        billingInterval: plan.billing_interval || 'month',
        trialDays: Number(plan.trial_days || 0),
        monthlyCreditsLimit: plan.monthly_credits_limit == null ? null : Number(plan.monthly_credits_limit),
        videoGenerationsLimit: plan.video_generations_limit == null ? null : Number(plan.video_generations_limit),
        allow4k: Boolean(plan.allow_4k),
        isStripeConfigured: Boolean(plan.stripe_price_id),
      })),
    });
  } catch (error) {
    console.error('Plans error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load plans');
  }
});

app.post('/api/billing/checkout-session', requireApiAuth, async (req, res) => {
  try {
    if (!isStripeReady()) {
      res.status(500).send(stripeConfigError || 'Stripe is not configured on server');
      return;
    }
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const planCode = String(req.body?.planCode || '').trim();
    if (!planCode) {
      res.status(400).send('Missing planCode');
      return;
    }

    await syncAuthenticatedUser(userId);
    const plan = await getPlanByCode({ code: planCode });
    if (!plan) {
      res.status(404).send(`Plan "${planCode}" not found`);
      return;
    }
    if (!plan.stripe_price_id) {
      res.status(400).send(`Plan "${planCode}" has no Stripe price configured`);
      return;
    }

    const user = await getUserByClerkId({ clerkUserId: userId });
    const email = String(user?.email || '').trim();
    if (!email) {
      res.status(400).send('User email is required before creating checkout session');
      return;
    }

    let stripeCustomerId = String(user?.stripe_customer_id || '').trim();
    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email,
        name: user?.full_name || undefined,
        metadata: {
          clerk_user_id: userId,
        },
      });
      stripeCustomerId = customer.id;
      await setUserStripeCustomerId({
        clerkUserId: userId,
        stripeCustomerId,
      });
    }

    const { successUrl, cancelUrl } = resolveStripeCheckoutUrls(req);
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: stripeCustomerId,
      line_items: [{ price: plan.stripe_price_id, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      allow_promotion_codes: true,
      metadata: {
        clerk_user_id: userId,
        plan_code: plan.code,
      },
      client_reference_id: userId,
    });

    res.json({
      checkoutUrl: session.url,
      sessionId: session.id,
    });
  } catch (error) {
    console.error('Checkout session error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to create checkout session');
  }
});

app.post('/api/billing/portal-session', requireApiAuth, async (req, res) => {
  try {
    if (!isStripeReady()) {
      res.status(500).send(stripeConfigError || 'Stripe is not configured on server');
      return;
    }
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const user = await getUserByClerkId({ clerkUserId: userId });
    let stripeCustomerId = String(user?.stripe_customer_id || '').trim();
    if (!stripeCustomerId) {
      stripeCustomerId = await ensureStripeCustomerForUser({
        clerkUserId: userId,
        email: user?.email || '',
        fullName: user?.full_name || '',
      });
    }
    if (!stripeCustomerId) {
      res.status(400).send('Unable to create Stripe customer for this user.');
      return;
    }
    const returnUrl = String(req.body?.returnUrl || `${clientOrigin.replace(/\/$/, '')}/billing`).trim();
    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: returnUrl,
    });
    res.json({
      portalUrl: session.url,
    });
  } catch (error) {
    console.error('Billing portal error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to create billing portal session');
  }
});

app.get('/api/subscription-status', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const user = await getUserByClerkId({ clerkUserId: userId });
    const stripeCustomerId = String(user?.stripe_customer_id || '').trim();
    if (stripeCustomerId) {
      await refreshStripeSubscriptionForUser({
        clerkUserId: userId,
        stripeCustomerId,
      });
    }
    const status = await getSubscriptionStatus({ clerkUserId: userId });
    res.json({
      allowed: status?.allowed ?? true,
      reason: status?.reason || null,
      planCode: status?.planCode || null,
      subscriptionId: status?.subscriptionId || null,
      status: status?.status || null,
      periodStart: status?.periodStart || null,
      periodEnd: status?.periodEnd || null,
      usage: status?.usage || { used: 0, limit: null },
      usageUnit: status?.usageUnit || 'credits',
      remainingCredits: status?.remainingCredits ?? null,
      hasStripeCustomer: Boolean(stripeCustomerId),
    });
  } catch (error) {
    console.error('Subscription status error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load subscription status');
  }
});

app.post('/api/upload-reference-image', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const { dataUrl, fileName, mimeType } = req.body ?? {};
    const parsed = parseDataUrl(dataUrl);
    if (!parsed || !parsed.buffer?.length) {
      res.status(400).send('Invalid image payload');
      return;
    }
    const normalizedUploadMimeType =
      normalizeMimeTypeCandidate(String(mimeType || parsed.mimeType || '')) || '';
    const allowedUploadMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowedUploadMimeTypes.has(normalizedUploadMimeType)) {
      res.status(400).send('Unsupported image format. Use JPG, PNG, or WebP.');
      return;
    }
    if (parsed.buffer.length > 8 * 1024 * 1024) {
      res.status(400).send('Image is too large (max 8MB)');
      return;
    }
    const bucketName = parseBucketFromOutputUri();
    if (!bucketName) {
      res.status(500).send('Missing VERTEX_OUTPUT_GCS_URI bucket configuration');
      return;
    }
    const ext = normalizedUploadMimeType.includes('png')
      ? 'png'
      : normalizedUploadMimeType.includes('webp')
        ? 'webp'
        : 'jpg';
    const objectPath = `reference-images/${userId}/${Date.now()}-${randomUUID()}.${ext}`;
    const file = storage.bucket(bucketName).file(objectPath);
    await file.save(parsed.buffer, {
      contentType: normalizedUploadMimeType,
      resumable: false,
      metadata: {
        cacheControl: 'private, max-age=31536000, immutable',
      },
    });
    const gcsUri = `gs://${bucketName}/${objectPath}`;
    const apiBaseUrl = buildApiBaseUrl(req);
    const previewCdnUrl = await getSignedReadUrl(file);
    res.json({
      gcsUri,
      previewUrl: `${apiBaseUrl}/api/reference-image-file?gcsUri=${encodeURIComponent(gcsUri)}`,
      previewCdnUrl: previewCdnUrl || null,
      mimeType: normalizedUploadMimeType,
    });
  } catch (error) {
    console.error('Upload reference image error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to upload image');
  }
});

app.post('/api/import-reference-image', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }

    const imageUrl = String(req.body?.imageUrl || '').trim();
    const sourceUrl = String(req.body?.sourceUrl || '').trim();
    const title = String(req.body?.title || '').trim();
    if (!isHttpImageUrl(imageUrl)) {
      res.status(400).send('Invalid image URL. Provide an http/https image URL.');
      return;
    }

    const bucketName = parseBucketFromOutputUri();
    if (!bucketName) {
      res.status(500).send('Missing VERTEX_OUTPUT_GCS_URI bucket configuration');
      return;
    }

    const persisted = await importRemoteReferenceImageToGcs({
      userId,
      imageUrl,
      bucketName,
      apiBaseUrl: buildApiBaseUrl(req),
    });
    if (!persisted?.gcsUri) {
      res.status(400).send('Unable to import remote reference image.');
      return;
    }

    res.json({
      gcsUri: persisted.gcsUri,
      sourceGcsUri: persisted.sourceGcsUri || null,
      previewUrl: persisted.previewUrl || '',
      compressedPreviewUrl: persisted.compressedPreviewUrl || persisted.previewUrl || '',
      previewCdnUrl: persisted.previewCdnUrl || null,
      previewGcsUri: persisted.previewGcsUri || null,
      mimeType: persisted.mimeType || 'image/jpeg',
      modelId: persisted.modelId || 'web-reference-import',
      templateVariant: '',
      promptTemplateVersion: persisted.promptTemplateVersion || 'web-import-v1',
      sourceUrl,
      imageUrl: imageUrl,
      title: title || '',
      fileExt: pickSafeReferenceFileExt(persisted.mimeType || ''),
    });
  } catch (error) {
    console.error('Import reference image error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to import reference image');
  }
});

app.post('/api/generate-first-frame', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }

    const prompt = String(req.body?.prompt || '').trim();
    const userResponse = String(req.body?.userResponse || '').trim();
    const previousPlan = String(req.body?.previousPlan || '').trim();
    const templateVariant = normalizeFirstFrameTemplateVariant(req.body?.templateVariant || '');
    const ratio = normalizeFirstFrameAspectRatio(req.body?.ratio || '16:9');
    const referenceImageUri = String(req.body?.referenceImageUri || '').trim();
    const referenceImageMimeType = String(req.body?.referenceImageMimeType || '').trim();
    const strictReference = toBoolean(req.body?.strictReference);
    const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
    const location = process.env.GCP_LOCATION || 'us-central1';
    const bucketName = parseBucketFromOutputUri();

    if (!prompt) {
      res.status(400).send('Missing prompt.');
      return;
    }
    if (!projectId) {
      res.status(500).send('Missing GCP_PROJECT_ID (or GOOGLE_CLOUD_PROJECT) on server.');
      return;
    }
    if (!bucketName) {
      res.status(500).send('Missing VERTEX_OUTPUT_GCS_URI bucket configuration');
      return;
    }

    const generated = await generateFirstFrameImage({
      prompt,
      userResponse,
      previousPlan,
      ratio,
      templateVariant,
      referenceImageUri,
      referenceImageMimeType,
      strictReference,
      projectId,
      location,
    });
    const persisted = await persistGeneratedFirstFrame({
      userId,
      generated,
      bucketName,
      apiBaseUrl: buildApiBaseUrl(req),
    });

    res.json({
      gcsUri: persisted.gcsUri,
      sourceGcsUri: persisted.sourceGcsUri || null,
      previewUrl: persisted.previewUrl || '',
      compressedPreviewUrl: persisted.compressedPreviewUrl || persisted.previewUrl || '',
      previewCdnUrl: persisted.previewCdnUrl || null,
      previewGcsUri: persisted.previewGcsUri || null,
      mimeType: persisted.mimeType || 'image/png',
      modelId: persisted.modelId || null,
      templateVariant: persisted.templateVariant || templateVariant || null,
      promptTemplateVersion: persisted.promptTemplateVersion || 'v1',
      dataUrl: null,
    });
  } catch (error) {
    console.error('Generate first frame error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to generate first frame');
  }
});

app.post('/api/stitch', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const inputVideoUris = Array.isArray(req.body?.videoUris)
      ? req.body.videoUris.map((item) => String(item || '').trim()).filter((item) => item.startsWith('gs://'))
      : [];
    if (inputVideoUris.length < 2) {
      res.status(400).send('At least two videoUris are required for stitching.');
      return;
    }
    const stitched = await stitchVideoUrisInternal({
      videoUris: inputVideoUris,
      transition: req.body?.transition,
      userId,
    });
    const apiBaseUrl = buildApiBaseUrl(req);
    res.json({
      stitchedUri: stitched.stitchedUri,
      videoUrl: `${apiBaseUrl}/api/video-file?gcsUri=${encodeURIComponent(stitched.stitchedUri)}`,
      transition: stitched.transition,
    });
  } catch (error) {
    console.error('Stitch error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to stitch videos',
      category: 'stitching',
      retryable: true,
    });
  }
});

app.get('/api/reference-image-file', requireApiAuth, async (req, res) => {
  try {
    const gcsUri = String(req.query.gcsUri || '');
    const parsed = parseGcsUri(gcsUri);
    if (!parsed) {
      res.status(400).send('Invalid gcsUri');
      return;
    }
    const file = storage.bucket(parsed.bucketName).file(parsed.objectPath);
    const [fileMetadata] = await file.getMetadata();
    res.setHeader('Content-Type', fileMetadata.contentType || 'image/jpeg');
    res.setHeader('Content-Length', String(fileMetadata.size));
    res.setHeader(
      'Cache-Control',
      fileMetadata.cacheControl || 'private, max-age=86400, stale-while-revalidate=86400'
    );
    if (fileMetadata.etag) {
      res.setHeader('ETag', String(fileMetadata.etag));
    }
    file.createReadStream().pipe(res);
  } catch (error) {
    console.error('Reference image stream error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to stream image');
  }
});

app.post('/api/rate-video', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const requestId = String(req.body?.requestId || '');
    const rating = Number(req.body?.rating || 0);
    if (!requestId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).send('Invalid requestId or rating');
      return;
    }
    const rated = await rateGenerateRequest({ clerkUserId: userId, requestId, rating });
    if (!rated) {
      res.status(404).send('Video request not found');
      return;
    }
    if (rating === 5) {
      await addAgentMemoryEntry({
        clerkUserId: userId,
        conversationId: 'global',
        role: 'five_star_pattern',
        content: `Prompt: ${rated.user_response || rated.prompt || ''}`,
      });
    }
    res.json({ ok: true, rating });
  } catch (error) {
    console.error('Rate video error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to rate video');
  }
});

app.get('/api/skills', requireApiAuth, async (_req, res) => {
  try {
    const skills = await readSkillFiles();
    res.json({
      skills: skills.map((skill) => ({
        id: skill.id,
        label: skill.label,
        defaultSelected: skill.defaultSelected,
      })),
    });
  } catch (error) {
    console.error('Skills Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load skills');
  }
});

app.post('/api/share', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }

    const incomingChat = req.body?.chat;
    if (!incomingChat || !Array.isArray(incomingChat.messages)) {
      res.status(400).send('Missing chat payload.');
      return;
    }

    const messages = incomingChat.messages.map((message, index) => {
      const gcsUri = resolveMessageGcsUri(message);
      const normalized = {
        id: message?.id || `m-${index}`,
        type: message?.type || 'video',
        prompt: message?.prompt || '',
        text: message?.text || '',
        timestamp: message?.timestamp || '',
        ratio: message?.ratio || '16:9',
      };
      if (gcsUri) normalized.gcsUri = gcsUri;
      return normalized;
    });

    const chatPayload = {
      id: incomingChat.id || 'shared',
      title: incomingChat.title || 'Shared Story',
      messages,
    };

    const shareId = randomUUID();
    const created = await createSharedChatSnapshot({
      shareId,
      ownerClerkUserId: userId,
      title: chatPayload.title,
      chatPayload,
    });
    if (!created) {
      throw new Error('Unable to persist shared chat snapshot');
    }

    res.json({ shareId });
  } catch (error) {
    console.error('Share Create Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to create share link');
  }
});

app.get('/api/share/:shareId', async (req, res) => {
  try {
    const shareId = String(req.params.shareId || '');
    const share = await getSharedChatSnapshot({ shareId });
    if (!share) {
      res.status(404).send('Share not found.');
      return;
    }

    const apiBaseUrl = buildApiBaseUrl(req);
    const payload = share.chat_payload || {};
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const resolvedMessages = messages.map((message, index) => {
      if (!message?.gcsUri) return message;
      return {
        ...message,
        videoUrl: `${apiBaseUrl}/api/public-video-file?shareId=${encodeURIComponent(shareId)}&index=${index}`,
      };
    });

    res.json({
      chat: {
        id: payload.id || shareId,
        title: payload.title || share.title || 'Shared Story',
        messages: resolvedMessages,
      },
    });
  } catch (error) {
    console.error('Share Read Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load shared chat');
  }
});

app.get('/api/public-video-file', async (req, res) => {
  try {
    const shareId = String(req.query.shareId || '');
    const index = Number(req.query.index);
    if (!shareId || Number.isNaN(index)) {
      res.status(400).send('Missing shareId or index');
      return;
    }

    const share = await getSharedChatSnapshot({ shareId });
    const messages = Array.isArray(share?.chat_payload?.messages) ? share.chat_payload.messages : [];
    const message = messages[index];
    const gcsUri = resolveMessageGcsUri(message);
    const parsed = parseGcsUri(gcsUri || '');
    if (!parsed) {
      res.status(404).send('Video not found');
      return;
    }

    const file = storage.bucket(parsed.bucketName).file(parsed.objectPath);
    const [fileMetadata] = await file.getMetadata();
    res.setHeader('Content-Type', fileMetadata.contentType || 'video/mp4');
    res.setHeader('Content-Length', String(fileMetadata.size));
    file.createReadStream().pipe(res);
  } catch (error) {
    console.error('Public video stream error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to stream video');
  }
});

app.post('/api/generate', requireApiAuth, enforceGeoBlockOnGenerate, async (req, res) => {
  const {
    prompt,
    userResponse,
    previousPlan,
    previewOnly = false,
    refinedPrompt,
    model,
    ratio,
    durationSeconds,
    resolution,
    promptEnhancement,
    watermark,
    skillIds,
    intentHint,
    agentMode: rawAgentMode,
    competitorSearch: rawCompetitorSearch,
    competitorQuery: rawCompetitorQuery,
    voiceStyle,
    referenceImageUri: rawReferenceImageUri,
    referenceImageMimeType: rawReferenceImageMimeType,
    referenceImageAutoConsent: rawReferenceImageAutoConsent,
    conversationId = 'default',
  } =
    req.body ?? {};

  const referenceImageUri = String(rawReferenceImageUri || '').trim();
  const referenceImageMimeType = String(rawReferenceImageMimeType || '').trim();
  const referenceImageAutoConsent = toBoolean(rawReferenceImageAutoConsent);
  let effectiveReferenceImageUri = referenceImageUri;
  let effectiveReferenceImageMimeType = referenceImageMimeType;
  const normalizedResolution = normalizeResolution(resolution || '1080p');
  const requestedAgentMode = normalizeAgentMode(rawAgentMode);
  const hasExplicitAgentModePreference =
    rawAgentMode !== undefined &&
    rawAgentMode !== null &&
    String(rawAgentMode).trim() !== '';
  const requestedCompetitorSearch = toBoolean(rawCompetitorSearch);
  const hasExplicitCompetitorSearchPreference =
    rawCompetitorSearch !== undefined &&
    rawCompetitorSearch !== null &&
    String(rawCompetitorSearch).trim() !== '';
  const requestedCompetitorQuery = String(rawCompetitorQuery || '').trim();

  if (!prompt || typeof prompt !== 'string') {
    res.status(400).send('Missing prompt.');
    return;
  }

  // ... (env vars logic same) ...
  const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GCP_LOCATION || 'us-central1';
  const requestedVeoModel = String(model || '').trim();
  const allowedVeoModels = new Set([
    'veo-3.1-generate-preview',
    'veo-3.1-fast-generate-preview',
    'veo-3.1-generate-001',
    'veo-3.1-fast-generate-001',
  ]);
  const configuredDefaultVeoModel = String(process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-generate-preview').trim();
  const defaultVeoModel = allowedVeoModels.has(configuredDefaultVeoModel)
    ? configuredDefaultVeoModel
    : 'veo-3.1-generate-preview';
  const requestedOrDefaultModel = allowedVeoModels.has(requestedVeoModel) ? requestedVeoModel : defaultVeoModel;
  const shouldForceQualityModel = shouldPrioritizeStudioAudioModel({
    prompt,
    userResponse,
    refinedPrompt,
  });
  const veoModelId = shouldForceQualityModel ? 'veo-3.1-generate-preview' : requestedOrDefaultModel;
  const modelAutoUpgradedForAudio =
    shouldForceQualityModel && requestedOrDefaultModel !== 'veo-3.1-generate-preview';
  const outputStorageUri = process.env.VERTEX_OUTPUT_GCS_URI;

  if (!projectId) {
    res.status(500).send('Missing GCP_PROJECT_ID (or GOOGLE_CLOUD_PROJECT) on server.');
    return;
  }

  const { userId } = getAuth(req);
  let requestId = null;
  let allowance = null;
  let userEmail = '';
  let professionalEmail = false;
  let effectiveAgentMode = requestedAgentMode;
  let effectiveCompetitorSearch = false;
  let effectiveCompetitorQuery = requestedCompetitorQuery;
  let isDundasWorkflow = detectDundasFromText(prompt, userResponse, previousPlan);
  let workflowProfile = isDundasWorkflow ? 'dundas_life' : 'standard';
  let workflowContext = '';
  let workflowCollectionItems = [];
  let autoReferenceFrameConsent = Boolean(referenceImageUri) && referenceImageAutoConsent;
  let memoryRows = [];
  let memoryContext = '';
  const estimatedCredits = estimateGenerationCredits({
    durationSeconds,
    model: veoModelId,
    resolution: normalizedResolution,
    ratio,
  });

  try {
    if (userId) {
      await syncAuthenticatedUser(userId);
      const user = await getUserByClerkId({ clerkUserId: userId });
      userEmail = String(user?.email || '').trim().toLowerCase();
      professionalEmail = isProfessionalEmail(userEmail);
      const dundasEmail = isDundasLifeEmail(userEmail);
      isDundasWorkflow = isDundasWorkflow || dundasEmail;
      workflowProfile = isDundasWorkflow ? 'dundas_life' : workflowProfile;
      const defaultAgentMode = resolveEffectiveAgentMode({
        email: userEmail,
      });
      effectiveAgentMode = hasExplicitAgentModePreference ? requestedAgentMode : defaultAgentMode;
      if (isDundasWorkflow) {
        effectiveAgentMode = 'pro';
      }
      if (effectiveAgentMode === 'pro') {
        if (requestedCompetitorQuery) {
          effectiveCompetitorSearch = true;
        } else if (hasExplicitCompetitorSearchPreference) {
          effectiveCompetitorSearch = Boolean(requestedCompetitorSearch);
        } else {
          effectiveCompetitorSearch = true;
        }
      } else {
        effectiveCompetitorSearch = false;
      }
      if (isDundasWorkflow) {
        effectiveCompetitorSearch = true;
      }
      if (!effectiveCompetitorSearch) {
        effectiveCompetitorQuery = '';
      }
    } else {
      effectiveAgentMode = 'quick';
      effectiveCompetitorSearch = false;
      effectiveCompetitorQuery = '';
      workflowProfile = isDundasWorkflow ? 'dundas_life' : workflowProfile;
    }

    const shouldEnforceUsageLimit =
      !previewOnly &&
      (Boolean(refinedPrompt && String(refinedPrompt).trim()) ||
        Boolean(userResponse && String(userResponse).trim()));
    if (shouldEnforceUsageLimit && userId) {
      allowance = await checkGenerateAllowed({
        clerkUserId: userId,
        requiredCredits: estimatedCredits,
      });
      if (!allowance.allowed) {
        res.status(402).json({
          error: allowance.reason || 'Usage limit reached.',
          category: 'quota',
          retryable: false,
          usage: allowance.usage || null,
          estimatedCredits,
        });
        return;
      }
      const trialSecondsLimit = Math.max(
        4,
        Number(process.env.TRIAL_GENERATION_SECONDS_LIMIT || 8)
      );
      if (allowance.planCode === 'free_trial' && Number(durationSeconds || 0) > trialSecondsLimit) {
        res.status(402).json({
          error: `Free trial allows up to ${trialSecondsLimit} seconds per video. Subscribe for longer durations.`,
          category: 'quota',
          retryable: false,
          usage: allowance.usage || null,
          estimatedCredits,
        });
        return;
      }
    }

    memoryRows = await getRecentAgentMemory({
      clerkUserId: userId || 'unknown',
      conversationId,
      limit: 12,
    });
    memoryContext = memoryRows
      .map((row) => `[${row.role}] ${String(row.content || '').slice(0, 280)}`)
      .join('\n')
      .slice(0, 3000);
    if (!isDundasWorkflow && detectDundasFromText(prompt, userResponse, previousPlan, memoryContext)) {
      isDundasWorkflow = true;
      workflowProfile = 'dundas_life';
      effectiveAgentMode = 'pro';
      effectiveCompetitorSearch = true;
    }

    if (isDundasWorkflow) {
      const bucketName = parseBucketFromOutputUri();
      const apiBaseUrl = buildApiBaseUrl(req);
      const hasProvidedReferenceImage = Boolean(effectiveReferenceImageUri);
      if (!hasProvidedReferenceImage) {
        workflowCollectionItems = await collectDundasVisualReferences({
          prompt,
          userResponse,
          previousPlan,
          userId,
          bucketName,
          apiBaseUrl,
          projectId,
          location,
        });
        const collectionLines = workflowCollectionItems
          .map((item, index) => `${index + 1}. ${item.title} (${item.domain})`)
          .join('\n');
        workflowContext = [
          'Dundas workflow detected.',
          'Visual target: realistic person POV in natural background.',
          collectionLines ? `Collected web references:\n${collectionLines}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      } else {
        const referencePreviewUrl = effectiveReferenceImageUri && parseGcsUri(effectiveReferenceImageUri)
          ? `${apiBaseUrl}/api/reference-image-file?gcsUri=${encodeURIComponent(effectiveReferenceImageUri)}`
          : normalizeHttpUrl(effectiveReferenceImageUri);
        const referenceHint = await deriveReferenceSearchHintWithAgent({
          referenceImageUri: effectiveReferenceImageUri,
          referenceImageMimeType: effectiveReferenceImageMimeType,
          projectId,
          location,
        });
        const similarCollectionItems = await collectDundasVisualReferences({
          prompt,
          userResponse,
          previousPlan,
          referenceSearchHint: referenceHint.searchHint,
          referenceStyleTags: Array.isArray(referenceHint.styleTags) ? referenceHint.styleTags : [],
          preferGoogleImages: true,
          userId,
          bucketName,
          apiBaseUrl,
          projectId,
          location,
        });
        const selectedReferenceCard = {
          rank: 1,
          title: 'Active selected reference image',
          url: effectiveReferenceImageUri || '',
          domain: 'reference',
          reason: 'User-provided reference image used to find similar web images.',
          style_tags: Array.from(
            new Set(['selected_reference', 'person_pov'].concat(
              Array.isArray(referenceHint.styleTags) ? referenceHint.styleTags : []
            ))
          ),
          previewImageUrl: referencePreviewUrl || '',
          imageGcsUri: effectiveReferenceImageUri || '',
          imageMimeType: effectiveReferenceImageMimeType || 'image/jpeg',
          imageSource: 'user_reference',
          sourcePageUrl: effectiveReferenceImageUri || '',
        };
        workflowCollectionItems = [selectedReferenceCard]
          .concat(
            (Array.isArray(similarCollectionItems) ? similarCollectionItems : [])
              .filter((item) => {
                const itemPreview = String(item?.previewImageUrl || '').trim().toLowerCase();
                const itemUrl = String(item?.url || '').trim().toLowerCase();
                const refPreview = String(referencePreviewUrl || '').trim().toLowerCase();
                const refUri = String(effectiveReferenceImageUri || '').trim().toLowerCase();
                if (!itemPreview && !itemUrl) return false;
                if (refPreview && itemPreview === refPreview) return false;
                if (refUri && (itemUrl === refUri || itemPreview === refUri)) return false;
                return true;
              })
              .slice(0, Math.max(0, DUNDAS_MAX_REFERENCE_RESULTS - 1))
          )
          .map((item, index) => ({
            ...item,
            rank: index + 1,
          }));
        const collectionLines = workflowCollectionItems
          .map((item, index) => `${index + 1}. ${item.title} (${item.domain})`)
          .join('\n');
        workflowContext = [
          'Dundas workflow detected.',
          'Using user-selected reference image to find similar web references.',
          referenceHint.searchHint ? `Reference-derived search hint: ${referenceHint.searchHint}` : '',
          collectionLines ? `Collected web references:\n${collectionLines}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }

      const shouldAutoGenerateDundasFirstFrame =
        Boolean(userId) &&
        !previewOnly &&
        !effectiveReferenceImageUri &&
        (Boolean(String(userResponse || '').trim()) || Boolean(String(refinedPrompt || '').trim()));
      if (shouldAutoGenerateDundasFirstFrame) {
        if (bucketName) {
          try {
            const dundasFirstFramePrompt = buildDundasFirstFramePrompt({
              prompt,
              userResponse,
              previousPlan,
              collectionItems: workflowCollectionItems,
            });
            const generatedFirstFrame = await generateFirstFrameImage({
              prompt: dundasFirstFramePrompt,
              userResponse,
              previousPlan,
              ratio: normalizeFirstFrameAspectRatio(ratio || '16:9'),
              templateVariant: '',
              projectId,
              location,
            });
            const persistedFirstFrame = await persistGeneratedFirstFrame({
              userId,
              generated: generatedFirstFrame,
              bucketName,
            });
            if (persistedFirstFrame?.gcsUri) {
              effectiveReferenceImageUri = persistedFirstFrame.gcsUri;
              effectiveReferenceImageMimeType = String(persistedFirstFrame.mimeType || 'image/png').trim();
              autoReferenceFrameConsent = true;
              const generatedPreviewUrl = String(
                persistedFirstFrame.compressedPreviewUrl ||
                persistedFirstFrame.previewCdnUrl ||
                persistedFirstFrame.previewUrl ||
                ''
              ).trim();
              const generatedReferenceCard = {
                rank: 1,
                title: 'Generated Dundas first-frame concept',
                url: String(persistedFirstFrame.sourceGcsUri || '').trim(),
                domain: 'nano-banana',
                reason: 'Auto-generated candidate aligned to Dundas visual workflow.',
                style_tags: ['generated', 'realistic', 'person_pov', 'natural_background'],
                previewImageUrl: generatedPreviewUrl,
                imageGcsUri: String(persistedFirstFrame.gcsUri || '').trim(),
                imageMimeType: String(persistedFirstFrame.mimeType || 'image/png').trim(),
                imageSource: 'generated_first_frame',
              };
              workflowCollectionItems = [generatedReferenceCard]
                .concat(
                  (Array.isArray(workflowCollectionItems) ? workflowCollectionItems : [])
                    .slice(0, Math.max(0, DUNDAS_MAX_REFERENCE_RESULTS - 1))
                )
                .map((item, index) => ({
                  ...item,
                  rank: index + 1,
                }));
              workflowContext = [
                workflowContext,
                `Auto-generated Dundas first frame with ${persistedFirstFrame.modelId || 'Nano Banana model'}.`,
              ]
                .filter(Boolean)
                .join('\n');
            }
          } catch (error) {
            console.warn(
              'Dundas first-frame pre-generation skipped:',
              error instanceof Error ? error.message : String(error)
            );
          }
        }
      }
    }

    // Create Request Record (Only on first turn or video generation?)
    // If it's a clarification turn, maybe we don't need a DB record yet? Or track "planning"?
    // For now, let's track everything as a generate request.
    if (!previewOnly) {
      requestId = await createGenerateRequest({
        clerkUserId: userId || 'unknown',
        conversationId,
        prompt,
        userResponse,
        model: veoModelId,
        ratio,
        durationSeconds,
        resolution: normalizedResolution,
        creditsCost: estimatedCredits,
        promptEnhancement: Boolean(promptEnhancement),
        watermark: Boolean(watermark),
        referenceImageUri: effectiveReferenceImageUri,
        // TODO: Add 'status' column update for 'planning', 'clarifying'
      });
    }

    // Invoke Genkit Agent
    // We import the flow dynamically or use runFlow
    const { generateVideoFlow } = await import('./agent.js');
    const topRatedPatterns = await getTopRatedGeneratePatterns({
      clerkUserId: userId || 'unknown',
      limit: 10,
    });
    const topRatedContext = topRatedPatterns
      .map((row, idx) => `${idx + 1}. ${(row.user_response || row.prompt || '').slice(0, 280)}`)
      .join('\n');

    const availableSkills = await readSkillFiles();
    const selectedSkillIdSet = new Set(Array.isArray(skillIds) ? skillIds.map((item) => String(item)) : []);
    const selectedSkillContent = availableSkills
      .filter((skill) => selectedSkillIdSet.has(skill.id))
      .map((skill) => `# ${skill.label}\n${skill.content}`)
      .join('\n\n');
    const combinedSkillContext = selectedSkillContent;

    const flowRunResult = await generateVideoFlow.run({
      prompt,
      userResponse, // Pass user answer if available (Phase 2)
      previousPlan,
      previewOnly,
      refinedPrompt,
      memoryContext: [memoryContext, topRatedContext ? `Top 5-star prompts:\n${topRatedContext}` : '']
        .filter(Boolean)
        .join('\n\n'),
      model: veoModelId,
      ratio,
      durationSeconds,
      resolution: normalizedResolution,
      promptEnhancement,
      watermark,
      skillContext: combinedSkillContext,
      intentHint,
      agentMode: effectiveAgentMode,
      competitorSearch: effectiveCompetitorSearch,
      competitorQuery: effectiveCompetitorQuery,
      voiceStyle,
      referenceImageUri: effectiveReferenceImageUri,
      referenceImageMimeType: effectiveReferenceImageMimeType,
      workflowProfile,
      workflowContext,
      workflowCollectionItems,
      autoReferenceFrameConsent,
      outputStorageUri,
      projectId,
      location,
      veoModelId
    });

    // Genkit flow `.run()` may return a wrapper object depending on version/runtime.
    const result = flowRunResult?.output ?? flowRunResult?.result ?? flowRunResult;

    if (!result || typeof result !== 'object') {
      throw new Error('Agent returned an invalid response payload');
    }

    const metadataCollectionItems = Array.isArray(result?.metadata?.collection_items)
      ? result.metadata.collection_items
      : [];
    const fallbackWorkflowCollectionItems = Array.isArray(workflowCollectionItems)
      ? workflowCollectionItems
      : [];
    const resolvedCollectionItems =
      metadataCollectionItems.length > 0 ? metadataCollectionItems : fallbackWorkflowCollectionItems;

    // Check result type
    if (result.type === 'plan') {
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: userResponse ? 'user_reply' : 'user_prompt',
        content: userResponse || prompt,
      });
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: 'agent_plan',
        content: result.content || '',
      });
      const planPayloadForHistory = {
        workflowProfile,
        buildProcess: Array.isArray(result?.metadata?.build_process) ? result.metadata.build_process : [],
        missingFields: Array.isArray(result?.metadata?.missing_fields) ? result.metadata.missing_fields : [],
        collectionItems: resolvedCollectionItems,
        grounding: {
          used: Boolean(result?.metadata?.grounding_used),
          query: result?.metadata?.grounding_query || '',
          competitorQuery: result?.metadata?.grounding_competitor_query || '',
          adLibraryQuery: result?.metadata?.grounding_ad_library_query || '',
          sources: Array.isArray(result?.metadata?.grounding_sources) ? result.metadata.grounding_sources : [],
        },
      };
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: 'agent_plan_payload',
        content: JSON.stringify(planPayloadForHistory),
      });

      // Return JSON plan/question to frontend
      res.json({
        type: 'plan',
        content: result.content,
        thinking: result?.metadata?.thinking_line || 'Built a quick creative plan.',
        plan: result?.metadata?.plan || '',
        question: result?.metadata?.question || '',
        questionItems: Array.isArray(result?.metadata?.question_items) ? result.metadata.question_items : [],
        chips: Array.isArray(result?.metadata?.chips) ? result.metadata.chips : [],
        researchNote: result?.metadata?.research_note || '',
        useCase: result?.metadata?.use_case || 'other',
        intentFamily: result?.metadata?.intent_family || 'general',
        researchMode: result?.metadata?.research_mode || 'standard',
        voiceStyle: result?.metadata?.voice_style || 'studio',
        agentMode: result?.metadata?.agent_mode || effectiveAgentMode,
        isProfessionalEmail: professionalEmail,
        workflowProfile,
        buildProcess: Array.isArray(result?.metadata?.build_process) ? result.metadata.build_process : [],
        collectionItems: resolvedCollectionItems,
        model: veoModelId,
        modelAutoUpgradedForAudio,
        missingFields: Array.isArray(result?.metadata?.missing_fields) ? result.metadata.missing_fields : [],
        grounding: {
          used: Boolean(result?.metadata?.grounding_used),
          query: result?.metadata?.grounding_query || '',
          competitorQuery: result?.metadata?.grounding_competitor_query || '',
          adLibraryQuery: result?.metadata?.grounding_ad_library_query || '',
          sources: Array.isArray(result?.metadata?.grounding_sources) ? result.metadata.grounding_sources : [],
          competitorSources: Array.isArray(result?.metadata?.grounding_competitor_sources)
            ? result.metadata.grounding_competitor_sources
            : [],
          adLibrarySources: Array.isArray(result?.metadata?.grounding_ad_library_sources)
            ? result.metadata.grounding_ad_library_sources
            : [],
          adCards: Array.isArray(result?.metadata?.grounding_ad_cards)
            ? result.metadata.grounding_ad_cards
            : [],
          blockedSources: Array.isArray(result?.metadata?.grounding_blocked_sources)
            ? result.metadata.grounding_blocked_sources
            : [],
          qualityScore: typeof result?.metadata?.grounding_quality_score === 'number'
            ? result.metadata.grounding_quality_score
            : null,
          confidence: typeof result?.metadata?.grounding_confidence === 'number'
            ? result.metadata.grounding_confidence
            : null,
          uniqueDomains: typeof result?.metadata?.grounding_unique_domains === 'number'
            ? result.metadata.grounding_unique_domains
            : 0,
          minimumDomainsMet: Boolean(result?.metadata?.grounding_min_domains_met),
          sourceDetails: Array.isArray(result?.metadata?.grounding_source_details)
            ? result.metadata.grounding_source_details
            : [],
          clarificationConfidence: typeof result?.metadata?.clarification_confidence === 'number'
            ? result.metadata.clarification_confidence
            : null,
        },
        requestId // meaningful only if we track this intermediate state
      });
      return;
    }

    if (result.type === 'answer') {
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: userResponse ? 'user_reply' : 'user_prompt',
        content: userResponse || prompt,
      });
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: 'agent_answer',
        content: result.content || '',
      });
      res.json({
        type: 'answer',
        content: result.content || '',
        thinking: result?.metadata?.thinking_line || 'Answered directly.',
        chips: Array.isArray(result?.metadata?.chips) ? result.metadata.chips : [],
        agentMode: result?.metadata?.agent_mode || effectiveAgentMode,
        isProfessionalEmail: professionalEmail,
        workflowProfile,
        requestId,
      });
      return;
    }

    if (result.type === 'preview') {
      res.json({
        type: 'preview',
        content: result.content,
        refinedPrompt: result?.metadata?.enhanced_prompt || '',
        researchNote: result?.metadata?.research_note || '',
        useCase: result?.metadata?.use_case || 'other',
        intentFamily: result?.metadata?.intent_family || 'general',
        researchMode: result?.metadata?.research_mode || 'standard',
        voiceStyle: result?.metadata?.voice_style || 'studio',
        agentMode: result?.metadata?.agent_mode || effectiveAgentMode,
        isProfessionalEmail: professionalEmail,
        workflowProfile,
        collectionItems: resolvedCollectionItems,
        model: veoModelId,
        modelAutoUpgradedForAudio,
        grounding: {
          used: Boolean(result?.metadata?.grounding_used),
          query: result?.metadata?.grounding_query || '',
          competitorQuery: result?.metadata?.grounding_competitor_query || '',
          adLibraryQuery: result?.metadata?.grounding_ad_library_query || '',
          sources: Array.isArray(result?.metadata?.grounding_sources) ? result.metadata.grounding_sources : [],
          competitorSources: Array.isArray(result?.metadata?.grounding_competitor_sources)
            ? result.metadata.grounding_competitor_sources
            : [],
          adLibrarySources: Array.isArray(result?.metadata?.grounding_ad_library_sources)
            ? result.metadata.grounding_ad_library_sources
            : [],
          adCards: Array.isArray(result?.metadata?.grounding_ad_cards)
            ? result.metadata.grounding_ad_cards
            : [],
          blockedSources: Array.isArray(result?.metadata?.grounding_blocked_sources)
            ? result.metadata.grounding_blocked_sources
            : [],
          qualityScore: typeof result?.metadata?.grounding_quality_score === 'number'
            ? result.metadata.grounding_quality_score
            : null,
          confidence: typeof result?.metadata?.grounding_confidence === 'number'
            ? result.metadata.grounding_confidence
            : null,
          uniqueDomains: typeof result?.metadata?.grounding_unique_domains === 'number'
            ? result.metadata.grounding_unique_domains
            : 0,
          minimumDomainsMet: Boolean(result?.metadata?.grounding_min_domains_met),
          sourceDetails: Array.isArray(result?.metadata?.grounding_source_details)
            ? result.metadata.grounding_source_details
            : [],
        },
      });
      return;
    }

    if (result.type === 'video') {
      // Video Logic (similar to before)
      if (!result.videoBytes && !result.videoUri) {
        throw new Error('Agent flow did not return video bytes or URI');
      }

      // Save metadata if available
      const metadata = result.metadata || {};
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: userResponse ? 'user_reply' : 'user_prompt',
        content: userResponse || prompt,
      });
      if (result?.metadata?.enhanced_prompt) {
        await addAgentMemoryEntry({
          clerkUserId: userId || 'unknown',
          conversationId,
          role: 'final_prompt',
          content: result.metadata.enhanced_prompt,
        });
      }
      if (result?.metadata?.title || result?.metadata?.description) {
        await addAgentMemoryEntry({
          clerkUserId: userId || 'unknown',
          conversationId,
          role: 'video_meta',
          content: `Title: ${result.metadata?.title || 'Generated Video'} | Description: ${result.metadata?.description || ''}`,
        });
      }
      await markGenerateSuccess({
        requestId,
        operationName: result.operationName,
        videoUri: result.videoUri,
        // Keep completed_at after final_prompt/video_meta writes so history order is stable on refresh.
      });
      if (shouldEnforceUsageLimit && userId) {
        await recordGenerationUsage({
          clerkUserId: userId,
          durationSeconds: Number(durationSeconds || 0),
          creditsCost: estimatedCredits,
          requestId,
        });
      }

      if (result.videoUri) {
        const apiBaseUrl = buildApiBaseUrl(req);
        const parsed = parseGcsUri(result.videoUri);
        const resolvedVideoUrl = parsed
          ? `${apiBaseUrl}/api/video-file?gcsUri=${encodeURIComponent(result.videoUri)}`
          : result.videoUri;
        res.json({
          type: 'video',
          requestId,
          rating: null,
          videoUrl: resolvedVideoUrl,
          videoSourceUri: result.videoUri,
          title: result?.metadata?.title || 'Generated Video',
          description: result?.metadata?.description || '',
          generatedText: {
            title: result?.metadata?.title || 'Generated Video',
            description: result?.metadata?.description || '',
          },
          creditsCost: estimatedCredits,
          useCase: result?.metadata?.use_case || 'other',
          intentFamily: result?.metadata?.intent_family || 'general',
          researchMode: result?.metadata?.research_mode || 'standard',
          voiceStyle: result?.metadata?.voice_style || 'studio',
          agentMode: result?.metadata?.agent_mode || effectiveAgentMode,
          isProfessionalEmail: professionalEmail,
          workflowProfile,
          model: veoModelId,
          modelAutoUpgradedForAudio,
        });
        return;
      }

      if (result.videoBytes) {
        const buffer = Buffer.from(result.videoBytes, 'base64');
        res.setHeader('Content-Type', result.mimeType || 'video/mp4');
        res.setHeader('Content-Length', String(buffer.byteLength));
        res.send(buffer);
      }
      return;
    }

    throw new Error(`Unknown result type from agent: ${JSON.stringify({
      flowRunKeys: flowRunResult && typeof flowRunResult === 'object' ? Object.keys(flowRunResult) : null,
      normalizedType: result?.type,
      normalizedKeys: result && typeof result === 'object' ? Object.keys(result) : null,
    })}`);

  } catch (error) {
    // ... error handling ...
    console.error('Generation Error:', error);
    if (requestId) {
      await markGenerateFailure({
        requestId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
    const parsed = categorizeGenerationError(error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Unknown error',
      category: parsed.category,
      retryable: parsed.retryable,
    });
  }
});

const server = app.listen(port, async () => {
  try {
    await ensureSchema();
    console.log(`API server running on http://localhost:${port}`);
  } catch (error) {
    console.warn('Failed to initialize database schema (continuing anyway):', error.message);
    console.log(`API server running on http://localhost:${port} (with limited DB functionality)`);
  }
});

// Set server timeout to 5 minutes (300,000 ms) to allow for long video generation
server.setTimeout(300000);
