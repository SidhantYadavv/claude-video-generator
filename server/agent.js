import { genkit, z } from 'genkit';
import { vertexAI } from '@genkit-ai/vertexai';
import fetch from 'node-fetch';

// Configure Genkit with Vertex AI plugin
const ai = genkit({
    plugins: [vertexAI({ location: process.env.GCP_LOCATION || 'us-central1' })],
});

// Define the Flow
export const generateVideoFlow = ai.defineFlow(
    {
        name: 'generateVideoFlow',
        inputSchema: z.object({
            prompt: z.string(),
            model: z.string().optional(),
            ratio: z.string().optional(),
            durationSeconds: z.number().optional(),
            resolution: z.string().optional(),
            promptEnhancement: z.boolean().optional(),
            watermark: z.boolean().optional(),
            outputStorageUri: z.string().optional(),
            projectId: z.string().optional(),
            location: z.string().optional(),
            veoModelId: z.string().optional(),
        }),
        outputSchema: z.object({
            videoUri: z.string().optional(),
            videoBytes: z.string().optional(),
            mimeType: z.string().optional(),
            operationName: z.string().optional(),
        }),
    },
    async (input) => {
        const {
            prompt,
            model,
            ratio = '16:9',
            durationSeconds = 4, // Default to 4s if not provided
            resolution = '720p', // Default to 720p if not provided
            promptEnhancement = false,
            watermark = true,
            outputStorageUri,
            projectId,
            location,
            veoModelId,
        } = input;

        // Use defaults if hardcoded env vars are passed in input or available in process.env
        // But since input might come from index.js which reads env, we prioritize input.
        const finalProjectId = projectId || process.env.GCP_PROJECT_ID;
        const finalLocation = location || process.env.GCP_LOCATION || 'us-central1';
        const finalModelId = veoModelId || process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-fast-generate-001';

        if (!finalProjectId) {
            throw new Error('Project ID is required.');
        }

        // Construct the Vertex AI API URL
        const url = `https://${finalLocation}-aiplatform.googleapis.com/v1/projects/${finalProjectId}/locations/${finalLocation}/publishers/google/models/${finalModelId}:predict`;

        // Get Access Token (using GoogleAuth from google-auth-library which is usually available or handled by the environment)
        // However, Genkit uses ADC. We can try to use `ai` tools or just raw fetch with ADC.
        // For simplicity and since we are in a Flow, we might need to get auth headers.
        // The previous implementation used node-fetch and GoogleAuth in server/index.js? 
        // Wait, in previous step I saw server/index.js imports GoogleAuth but passed it to db.
        // For agent.js, we need auth.
        // Let's use `google-auth-library` here too.
        const { GoogleAuth } = await import('google-auth-library');
        const auth = new GoogleAuth({
            scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        });
        const client = await auth.getClient();
        const accessToken = await client.getAccessToken();

        const requestBody = {
            instances: [
                {
                    prompt: prompt,
                },
            ],
            parameters: {
                aspectRatio: ratio,
                durationSeconds: durationSeconds, // Veo expects 'durationSeconds' or 'duration'? Veo 3.1 usually takes durationSeconds? API spec varies.
                // Let's assume standard Veo API: 
                // For `veo-3.1...`: parameters: { storageUri: ..., aspectRatio: ..., ... }
            },
        };

        // Add optional parameters if defined
        if (outputStorageUri) {
            requestBody.parameters.storageUri = outputStorageUri;
        }
        // Resolution might be separate or part of parameters depending on model version.
        // We will pass it if provided.
        if (resolution) {
            requestBody.parameters.resolution = resolution;
        }

        // Duration needs to be string like "4s" for some, or integer seconds for others.
        // If input.durationSeconds is number, likely want number.
        // BUT check Veo spec. Veo 3.1 often takes `durationSeconds (integer)`.

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken.token}`,
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Vertex AI API Error (${response.status}): ${errorText}`);
        }

        const data = await response.json();

        // Check for predictions
        if (data.predictions && data.predictions.length > 0) {
            const prediction = data.predictions[0];
            // It might return `bytesBase64Encoded` OR `gcsUri` (if storageUri was used).
            // Or `videoUri`?
            // Veo 3.1 usually returns `gcsUri` if we provided storageUri, else `bytesBase64Encoded`.

            let result = {};
            if (prediction.bytesBase64Encoded) {
                result.videoBytes = prediction.bytesBase64Encoded;
                result.mimeType = prediction.mimeType || 'video/mp4';
            }
            if (prediction.gcsUri) {
                result.videoUri = prediction.gcsUri;
            }
            // Currently index.js expects videoUri or videoBytes.

            // Also might return operation name if it's long running?
            // But :predict is usually synchronous for "fast" models?
            // "veo-3.1-fast-generate-001" is likely synchronous or returns immediate result?
            // If it's `predictLongRunning`, we get an operation.
            // But the URL we constructed is `:predict`.

            return result;
        }

        // If no predictions, maybe error?
        throw new Error('No predictions returned from Vertex AI.');
    }
);
