import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { clerkMiddleware, clerkClient, getAuth } from '@clerk/express';
import { Storage } from '@google-cloud/storage';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  addAgentMemoryEntry,
  checkGenerateAllowed,
  createSharedChatSnapshot,
  createGenerateRequest,
  ensureSchema,
  getAllAgentMemory,
  getSharedChatSnapshot,
  getRecentAgentMemory,
  getSuccessfulVideoRequests,
  markGenerateFailure,
  markGenerateSuccess,
  recordGenerationUsage,
  upsertUser,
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
app.use(express.json({ limit: '2mb' }));
app.use(clerkMiddleware());

app.get('/health', (_req, res) => {
  res.json({ ok: true });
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

const formatTimestamp = (value) =>
  new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const parseGcsUri = (videoUri) => {
  if (!videoUri || !videoUri.startsWith('gs://')) return null;
  const match = videoUri.match(/^gs:\/\/([^/]+)\/(.+)$/);
  if (!match) return null;
  return { bucketName: match[1], objectPath: match[2] };
};

const buildApiBaseUrl = (req) => {
  const forwardedProto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const resolvedProto = forwardedProto || req.protocol || 'https';
  return `${resolvedProto}://${req.get('host')}`;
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

const syncAuthenticatedUser = async (userId) => {
  if (!userId) return;
  const user = await clerkClient.users.getUser(userId);
  const primaryEmail = user?.emailAddresses?.[0]?.emailAddress || null;
  const fullName =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    user?.username ||
    null;
  await upsertUser({ clerkUserId: userId, email: primaryEmail, fullName });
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

app.get('/api/history', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);

    const [memoryEntries, videoRequests] = await Promise.all([
      getAllAgentMemory({ clerkUserId: userId, limit: 1200 }),
      getSuccessfulVideoRequests({ clerkUserId: userId, limit: 400 }),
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
        conversationId: video.conversation_id || 'default',
        createdAt: video.created_at,
        prompt: video.user_response || video.prompt || 'Generated video',
        videoUrl: resolvedVideoUrl,
        videoSourceUri: video.video_uri,
      });
    }

    events.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const chatsById = new Map();

    const ensureChat = (conversationId) => {
      if (!chatsById.has(conversationId)) {
        chatsById.set(conversationId, {
          id: conversationId,
          title: 'New Story',
          firstAt: null,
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
          chat.messages.push({
            id: `${event.conversationId}-plan-${chat.messages.length}`,
            type: 'agent_plan',
            text: event.content,
            timestamp: ts,
          });
        } else if (event.role === 'user_reply') {
          chat.messages.push({
            id: `${event.conversationId}-reply-${chat.messages.length}`,
            type: 'user_reply',
            prompt: event.content,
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
          prompt: event.prompt,
          videoUrl: event.videoUrl,
          videoSourceUri: event.videoSourceUri,
          isGenerating: false,
          timestamp: ts,
        });
      }
    }

    const chats = Array.from(chatsById.values())
      .sort((a, b) => new Date(b.firstAt || 0).getTime() - new Date(a.firstAt || 0).getTime())
      .map(({ firstAt: _firstAt, ...chat }) => chat);

    res.json({ chats });
  } catch (error) {
    console.error('History Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to load history');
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
    res.json({ ok: true });
  } catch (error) {
    console.error('Bootstrap Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to bootstrap user');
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
    customSkillPrompt,
    conversationId = 'default',
  } =
    req.body ?? {};

  if (!prompt || typeof prompt !== 'string') {
    res.status(400).send('Missing prompt.');
    return;
  }

  // ... (env vars logic same) ...
  const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GCP_LOCATION || 'us-central1';
  const veoModelId = process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-fast-generate-001';
  const outputStorageUri = process.env.VERTEX_OUTPUT_GCS_URI;

  if (!projectId) {
    res.status(500).send('Missing GCP_PROJECT_ID (or GOOGLE_CLOUD_PROJECT) on server.');
    return;
  }

  const { userId } = getAuth(req);
  let requestId = null;

  try {
    if (userId) {
      await syncAuthenticatedUser(userId);
    }

    const shouldEnforceUsageLimit =
      !previewOnly &&
      (Boolean(refinedPrompt && String(refinedPrompt).trim()) ||
        Boolean(userResponse && String(userResponse).trim()));
    if (shouldEnforceUsageLimit && userId) {
      const allowance = await checkGenerateAllowed({ clerkUserId: userId });
      if (!allowance.allowed) {
        res.status(402).send(allowance.reason || 'Usage limit reached.');
        return;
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
        model,
        ratio,
        durationSeconds,
        resolution,
        promptEnhancement: Boolean(promptEnhancement),
        watermark: Boolean(watermark),
        // TODO: Add 'status' column update for 'planning', 'clarifying'
      });
    }

    // Count usage when the user starts final video generation (before long-running call).
    if (shouldEnforceUsageLimit && userId) {
      await recordGenerationUsage({
        clerkUserId: userId,
        durationSeconds: Number(durationSeconds || 0),
        requestId,
      });
    }

    // Invoke Genkit Agent
    // We import the flow dynamically or use runFlow
    const { generateVideoFlow } = await import('./agent.js');
    const memoryRows = await getRecentAgentMemory({
      clerkUserId: userId || 'unknown',
      conversationId,
      limit: 12,
    });
    const memoryContext = memoryRows
      .map((row) => `[${row.role}] ${String(row.content || '').slice(0, 280)}`)
      .join('\n')
      .slice(0, 3000);

    const availableSkills = await readSkillFiles();
    const selectedSkillIdSet = new Set(Array.isArray(skillIds) ? skillIds.map((item) => String(item)) : []);
    const selectedSkillContent = availableSkills
      .filter((skill) => selectedSkillIdSet.has(skill.id))
      .map((skill) => `# ${skill.label}\n${skill.content}`)
      .join('\n\n');
    const combinedSkillContext = [selectedSkillContent, String(customSkillPrompt || '').trim()]
      .filter(Boolean)
      .join('\n\n');

    const flowRunResult = await generateVideoFlow.run({
      prompt,
      userResponse, // Pass user answer if available (Phase 2)
      previousPlan,
      previewOnly,
      refinedPrompt,
      memoryContext,
      model,
      ratio,
      durationSeconds,
      resolution,
      promptEnhancement,
      watermark,
      skillContext: combinedSkillContext,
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

    // Check result type
    if (result.type === 'plan') {
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: 'user_prompt',
        content: prompt,
      });
      await addAgentMemoryEntry({
        clerkUserId: userId || 'unknown',
        conversationId,
        role: 'agent_plan',
        content: result.content || '',
      });

      // Return JSON plan/question to frontend
      res.json({
        type: 'plan',
        content: result.content,
        requestId // meaningful only if we track this intermediate state
      });
      return;
    }

    if (result.type === 'preview') {
      res.json({
        type: 'preview',
        content: result.content,
        refinedPrompt: result?.metadata?.enhanced_prompt || '',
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
      await markGenerateSuccess({
        requestId,
        operationName: result.operationName,
        videoUri: result.videoUri,
        // TODO: schema update needed for: title, description, tags, enhanced_prompt
        // We'll pass them to DB function, but ensure DB accepts them first or update schema
      });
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

      if (result.videoUri) {
        const apiBaseUrl = buildApiBaseUrl(req);
        const parsed = parseGcsUri(result.videoUri);
        const resolvedVideoUrl = parsed
          ? `${apiBaseUrl}/api/video-file?gcsUri=${encodeURIComponent(result.videoUri)}`
          : result.videoUri;
        res.json({
          type: 'video',
          videoUrl: resolvedVideoUrl,
          videoSourceUri: result.videoUri,
          title: result?.metadata?.title || 'Generated Video',
          description: result?.metadata?.description || '',
          generatedText: {
            title: result?.metadata?.title || 'Generated Video',
            description: result?.metadata?.description || '',
          },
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
    res.status(500).send(error instanceof Error ? error.message : 'Unknown error');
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
