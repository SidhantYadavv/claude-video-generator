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
import {
  addAgentMemoryEntry,
  checkGenerateAllowed,
  createSharedChatSnapshot,
  createGenerateRequest,
  ensureSchema,
  getAllAgentMemory,
  getSharedChatSnapshot,
  getSubscriptionStatus,
  getTopRatedGeneratePatterns,
  getRecentAgentMemory,
  getSuccessfulVideoRequests,
  markGenerateFailure,
  markGenerateSuccess,
  rateGenerateRequest,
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
app.use(express.json({ limit: '12mb' }));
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

const categorizeGenerationError = (error) => {
  const message = error instanceof Error ? error.message : String(error || '');
  const normalized = message.toLowerCase();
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
    const offset = Math.max(0, Number(req.query.offset || 0));
    const limit = Math.min(20, Math.max(1, Number(req.query.limit || 6)));
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);

    const [memoryEntries, videoRequests] = await Promise.all([
      getAllAgentMemory({ clerkUserId: userId, limit: 600 }),
      getSuccessfulVideoRequests({ clerkUserId: userId, limit: 250 }),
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
      if (event.kind === 'video') return 5;
      const roleOrder = {
        user_prompt: 1,
        agent_plan: 2,
        user_reply: 3,
        final_prompt: 4,
        video_meta: 6,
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
        const memoryRoleBeforeVideo = new Set(['user_reply', 'final_prompt']);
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

    const allChats = Array.from(chatsById.values())
      .sort((a, b) => new Date(b.firstAt || 0).getTime() - new Date(a.firstAt || 0).getTime())
      .map(({ firstAt: _firstAt, ...chat }) => chat);
    const chats = allChats.slice(offset, offset + limit);
    const hasMore = offset + chats.length < allChats.length;

    res.json({
      chats,
      page: { offset, limit, hasMore, nextOffset: offset + chats.length },
    });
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

app.get('/api/subscription-status', requireApiAuth, async (req, res) => {
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    await syncAuthenticatedUser(userId);
    const status = await getSubscriptionStatus({ clerkUserId: userId });
    res.json({
      allowed: status?.allowed ?? true,
      reason: status?.reason || null,
      planCode: status?.planCode || null,
      status: status?.status || null,
      periodEnd: status?.periodEnd || null,
      usage: status?.usage || { used: 0, limit: null },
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
    if (parsed.buffer.length > 8 * 1024 * 1024) {
      res.status(400).send('Image is too large (max 8MB)');
      return;
    }
    const bucketName = parseBucketFromOutputUri();
    if (!bucketName) {
      res.status(500).send('Missing VERTEX_OUTPUT_GCS_URI bucket configuration');
      return;
    }
    const ext =
      String(fileName || '').split('.').pop()?.toLowerCase() ||
      (String(mimeType || parsed.mimeType).includes('png') ? 'png' : 'jpg');
    const objectPath = `reference-images/${userId}/${Date.now()}-${randomUUID()}.${ext}`;
    const file = storage.bucket(bucketName).file(objectPath);
    await file.save(parsed.buffer, {
      contentType: mimeType || parsed.mimeType || 'image/jpeg',
      resumable: false,
    });
    const gcsUri = `gs://${bucketName}/${objectPath}`;
    const apiBaseUrl = buildApiBaseUrl(req);
    res.json({
      gcsUri,
      previewUrl: `${apiBaseUrl}/api/reference-image-file?gcsUri=${encodeURIComponent(gcsUri)}`,
      mimeType: mimeType || parsed.mimeType || 'image/jpeg',
    });
  } catch (error) {
    console.error('Upload reference image error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Failed to upload image');
  }
});

app.post('/api/stitch', requireApiAuth, async (req, res) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veo-stitch-'));
  try {
    const { userId } = getAuth(req);
    if (!userId) {
      res.status(401).send('Unauthorized');
      return;
    }
    const transition = String(req.body?.transition || 'cut').toLowerCase();
    const allowedTransitions = new Set(['cut', 'dissolve', 'fade']);
    const selectedTransition = allowedTransitions.has(transition) ? transition : 'cut';
    const videoUris = Array.isArray(req.body?.videoUris)
      ? req.body.videoUris.map((item) => String(item || '')).filter((item) => item.startsWith('gs://'))
      : [];
    if (videoUris.length < 2) {
      res.status(400).send('At least two videoUris are required for stitching.');
      return;
    }

    const localFiles = [];
    for (let i = 0; i < videoUris.length; i += 1) {
      const parsed = parseGcsUri(videoUris[i]);
      if (!parsed) continue;
      const localPath = path.join(tempDir, `clip-${String(i + 1).padStart(2, '0')}.mp4`);
      await storage.bucket(parsed.bucketName).file(parsed.objectPath).download({ destination: localPath });
      localFiles.push(localPath);
    }
    if (localFiles.length < 2) {
      res.status(400).send('Unable to resolve enough clips for stitching.');
      return;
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
      res.status(500).send('Missing VERTEX_OUTPUT_GCS_URI bucket configuration');
      return;
    }
    const stitchedObjectPath = toStitchedObjectPath(userId);
    const destination = storage.bucket(bucketName).file(stitchedObjectPath);
    const stitchedBuffer = await fs.readFile(outputPath);
    await destination.save(stitchedBuffer, {
      contentType: 'video/mp4',
      resumable: false,
    });
    const stitchedUri = `gs://${bucketName}/${stitchedObjectPath}`;
    const apiBaseUrl = buildApiBaseUrl(req);
    res.json({
      stitchedUri,
      videoUrl: `${apiBaseUrl}/api/video-file?gcsUri=${encodeURIComponent(stitchedUri)}`,
      transition: selectedTransition,
    });
  } catch (error) {
    console.error('Stitch error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to stitch videos',
      category: 'stitching',
      retryable: true,
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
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
    customSkillPrompt,
    referenceImageUri,
    referenceImageMimeType,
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
  const requestedVeoModel = String(model || '').trim();
  const allowedVeoModels = new Set(['veo-3.1-fast-generate-001', 'veo-3.1-generate-001']);
  const configuredDefaultVeoModel = String(process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-fast-generate-001').trim();
  const defaultVeoModel = allowedVeoModels.has(configuredDefaultVeoModel)
    ? configuredDefaultVeoModel
    : 'veo-3.1-fast-generate-001';
  const veoModelId = allowedVeoModels.has(requestedVeoModel) ? requestedVeoModel : defaultVeoModel;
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
        res.status(402).json({
          error: allowance.reason || 'Usage limit reached.',
          category: 'quota',
          retryable: false,
          usage: allowance.usage || null,
        });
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
        referenceImageUri,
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
    const combinedSkillContext = [selectedSkillContent, String(customSkillPrompt || '').trim()]
      .filter(Boolean)
      .join('\n\n');

    const flowRunResult = await generateVideoFlow.run({
      prompt,
      userResponse, // Pass user answer if available (Phase 2)
      previousPlan,
      previewOnly,
      refinedPrompt,
      memoryContext: [memoryContext, topRatedContext ? `Top 5-star prompts:\n${topRatedContext}` : '']
        .filter(Boolean)
        .join('\n\n'),
      model,
      ratio,
      durationSeconds,
      resolution,
      promptEnhancement,
      watermark,
      skillContext: combinedSkillContext,
      referenceImageUri,
      referenceImageMimeType,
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
        thinking: result?.metadata?.thinking_line || 'Built a quick creative plan.',
        plan: result?.metadata?.plan || '',
        question: result?.metadata?.question || '',
        questionItems: Array.isArray(result?.metadata?.question_items) ? result.metadata.question_items : [],
        chips: Array.isArray(result?.metadata?.chips) ? result.metadata.chips : [],
        researchNote: result?.metadata?.research_note || '',
        grounding: {
          used: Boolean(result?.metadata?.grounding_used),
          query: result?.metadata?.grounding_query || '',
          sources: Array.isArray(result?.metadata?.grounding_sources) ? result.metadata.grounding_sources : [],
          confidence: typeof result?.metadata?.clarification_confidence === 'number' ? result.metadata.clarification_confidence : null,
        },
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
