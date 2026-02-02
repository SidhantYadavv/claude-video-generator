import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { clerkMiddleware, clerkClient, requireAuth, getAuth } from '@clerk/express';
import { GoogleAuth } from 'google-auth-library';
import {
  createGenerateRequest,
  ensureSchema,
  markGenerateFailure,
  markGenerateSuccess,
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
  const { prompt, model, ratio, durationSeconds, resolution, promptEnhancement, watermark } =
    req.body ?? {};

  if (!prompt || typeof prompt !== 'string') {
    res.status(400).send('Missing prompt.');
    return;
  }

  const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GCP_LOCATION || 'us-central1';
  const veoModelId = process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-fast-generate-001';
  const outputStorageUri = process.env.VERTEX_OUTPUT_GCS_URI;

  if (!projectId) {
    res.status(500).send('Missing GCP_PROJECT_ID (or GOOGLE_CLOUD_PROJECT) on server.');
    return;
  }

  const modelId = model === 'Veo 3.1' ? veoModelId : null;
  if (!modelId) {
    res.status(400).send('Selected model is not supported by the Vertex AI Veo API.');
    return;
  }

  const { userId } = getAuth(req);
  let requestId = null;

  try {
    if (userId) {
      const user = await clerkClient.users.getUser(userId);
      const primaryEmail = user?.emailAddresses?.[0]?.emailAddress;
      await upsertUser({ clerkUserId: userId, email: primaryEmail });
    }

    requestId = await createGenerateRequest({
      clerkUserId: userId || 'unknown',
      prompt,
      model,
      ratio,
      durationSeconds,
      resolution,
      promptEnhancement: Boolean(promptEnhancement),
      watermark: Boolean(watermark),
    });

    const enhancedPrompt = promptEnhancement
      ? `${prompt}\n\nCinematic, high fidelity, natural lighting, smooth camera motion, rich detail.`
      : prompt;

    const parameters = {
      aspectRatio: ratio === 'Auto' ? undefined : ratio,
      durationSeconds,
      resolution,
    };

    const cleanedParameters = Object.fromEntries(
      Object.entries(parameters).filter(([, value]) => value !== undefined)
    );

    const auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
    const authClient = await auth.getClient();
    const accessTokenResponse = await authClient.getAccessToken();
    const accessToken =
      typeof accessTokenResponse === 'string' ? accessTokenResponse : accessTokenResponse?.token;

    if (!accessToken) {
      throw new Error('Unable to obtain Google Cloud access token for Vertex AI.');
    }

    const baseUrl = `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/publishers/google/models/${modelId}`;
    const startResponse = await fetch(`${baseUrl}:predictLongRunning`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        instances: [{ prompt: enhancedPrompt }],
        parameters: {
          ...cleanedParameters,
          ...(outputStorageUri ? { storageUri: outputStorageUri } : {}),
        },
      }),
    });

    if (!startResponse.ok) {
      const errorBody = await startResponse.text();
      throw new Error(`Veo request failed: ${startResponse.status} ${errorBody}`);
    }

    const startData = await startResponse.json();
    const operationName = startData.name;
    if (!operationName) {
      throw new Error('Veo request did not return an operation name.');
    }

    let operation = null;
    // Increase polling to 100 attempts * 3s = 300s (5 minutes) to match server timeout
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      
      try {
        const statusResponse = await fetch(`${baseUrl}:fetchPredictOperation`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=utf-8',
          },
          body: JSON.stringify({ operationName }),
        });

        if (!statusResponse.ok) {
          const statusBody = await statusResponse.text();
          console.warn(`Veo status check failed (attempt ${attempt + 1}): ${statusResponse.status} ${statusBody}`);
          // Don't throw immediately on transient 5xx errors, maybe continue?
          // But for now, we'll let it throw if it's a hard error, or maybe just log and retry next loop
          if (statusResponse.status >= 500) continue; 
          throw new Error(`Veo status failed: ${statusResponse.status} ${statusBody}`);
        }

        operation = await statusResponse.json();
        if (operation.done) {
          break;
        }
      } catch (pollError) {
        console.warn(`Polling error (attempt ${attempt + 1}):`, pollError);
        // Continue polling unless it's a critical error? 
        // If we throw here, we abort the whole generation. 
        // Better to tolerate a few network blips.
        if (attempt > 90) throw pollError; // Give up if we are near the end
      }
    }

    if (!operation?.done) {
      throw new Error('Video generation timed out after 5 minutes. Please try again.');
    }

    const sample =
      operation.response?.generatedVideos?.[0] ??
      operation.response?.generatedSamples?.[0] ??
      operation.response?.generateVideoResponse?.generatedVideos?.[0] ??
      operation.response?.generateVideoResponse?.generatedSamples?.[0];
    const videoUri = sample?.video?.uri;
    const videoBytes = sample?.video?.bytesBase64Encoded;

    if (videoBytes) {
      const buffer = Buffer.from(videoBytes, 'base64');
      await markGenerateSuccess({ requestId, operationName });
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.send(buffer);
      return;
    }

    if (!videoUri) {
      throw new Error('Video URI missing in response.');
    }

    if (videoUri.startsWith('gs://')) {
      throw new Error(
        'Vertex AI returned a GCS URI. Set VERTEX_OUTPUT_GCS_URI to a bucket you can access and download from GCS, or remove it to return bytes directly.'
      );
    }

    const videoResponse = await fetch(videoUri, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!videoResponse.ok) {
      const videoBody = await videoResponse.text();
      throw new Error(`Video download failed: ${videoResponse.status} ${videoBody}`);
    }

    await markGenerateSuccess({ requestId, operationName });

    const arrayBuffer = await videoResponse.arrayBuffer();
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(arrayBuffer.byteLength));
    res.send(Buffer.from(arrayBuffer));
  } catch (error) {
    if (requestId) {
      await markGenerateFailure({
        requestId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
    console.error('Generation Error:', error);
    res.status(500).send(error instanceof Error ? error.message : 'Unknown error');
  }
});

const server = app.listen(port, async () => {
  try {
    await ensureSchema();
    console.log(`API server running on http://localhost:${port}`);
  } catch (error) {
    console.error('Failed to initialize database schema', error);
  }
});

// Set server timeout to 5 minutes (300,000 ms) to allow for long video generation
server.setTimeout(300000);
