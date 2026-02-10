import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { clerkMiddleware, clerkClient, requireAuth, getAuth } from '@clerk/express';
import { GoogleAuth } from 'google-auth-library';
import { Storage } from '@google-cloud/storage';
import {
  addAgentMemoryEntry,
  checkGenerateAllowed,
  createGenerateRequest,
  ensureSchema,
  getRecentAgentMemory,
  markGenerateFailure,
  markGenerateSuccess,
  recordGenerationUsage,
  upsertUser,
} from './db.js';

const app = express();
const port = process.env.PORT || 8787;
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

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

app.post('/api/generate', requireAuth(), async (req, res) => {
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
      // ... (user upsert logic same) ...
      const user = await clerkClient.users.getUser(userId);
      const primaryEmail = user?.emailAddresses?.[0]?.emailAddress;
      const fullName =
        [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
        user?.username ||
        null;
      await upsertUser({ clerkUserId: userId, email: primaryEmail, fullName });
    }

    const shouldEnforceUsageLimit = !previewOnly && Boolean(userResponse);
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
        prompt,
        model,
        ratio,
        durationSeconds,
        resolution,
        promptEnhancement: Boolean(promptEnhancement),
        watermark: Boolean(watermark),
        // TODO: Add 'status' column update for 'planning', 'clarifying'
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
      if (userId) {
        await recordGenerationUsage({
          clerkUserId: userId,
          durationSeconds: Number(durationSeconds || 0),
          requestId,
        });
      }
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

      if (result.videoBytes) {
        const buffer = Buffer.from(result.videoBytes, 'base64');
        res.setHeader('Content-Type', result.mimeType || 'video/mp4');
        res.setHeader('Content-Length', String(buffer.byteLength));
        res.send(buffer);
      } else if (result.videoUri) {
        // Handle GCS URI download (same logic as before)
        // ... (copy GCS download logic if needed, or assume frontend handles URI)
        // But existing frontend expects bytes or stream.
        // Let's reuse the GCS download logic from previous file content.
        // Since replacing a block, I should output the GCS logic here too if it was in the block.
        // However, replace_file_content replaces a specific block. I need to be careful.
        // The previous code had GCS logic at lines 214+.
        // I'll return result.videoUri to frontend if we want frontend to download, 
        // BUT current frontend expects binary video data for `response.blob()`.
        // So I MUST stream it if it's a URI.

        // Re-using existing GCS logic...
        // Since I cannot call functions inside replace_file_content tool arguments easily without pasting code:
        // I will just implement the stream logic here or rely on result.videoBytes if key is not set.
        // If result.videoUri is set, I need to fetch it.

        if (result.videoUri.startsWith('gs://')) {
          // ... GCS logic ...
          const match = result.videoUri.match(/^gs:\/\/([^/]+)\/(.+)$/);
          if (!match) throw new Error(`Invalid GCS URI: ${result.videoUri}`);
          const [, bucketName, objectPath] = match;
          const storage = new Storage();
          const file = storage.bucket(bucketName).file(objectPath);
          const [fileMetadata] = await file.getMetadata();

          res.setHeader('Content-Type', fileMetadata.contentType || 'video/mp4');
          res.setHeader('Content-Length', String(fileMetadata.size));

          file.createReadStream().pipe(res);
          return;
        }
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
