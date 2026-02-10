import { genkit, z } from 'genkit';
import { vertexAI } from '@genkit-ai/vertexai'; // Assuming 2.0 export name, or fallback to 1.5
import { GoogleAuth } from 'google-auth-library';
import fetch from 'node-fetch';

// Configure Genkit with Vertex AI plugin
// We use gemini-1.5-flash for reasoning steps if 2.0 isn't stable or exported yet.
// If gemini20FlashExp isn't exported, we'll try string ID.
const ai = genkit({
    plugins: [vertexAI({ location: process.env.GCP_LOCATION || 'us-central1' })],
});

const DEPRECATED_MODEL_MAP = {
    'gemini-2.0-flash-exp': 'gemini-2.0-flash',
    'vertexai/gemini-2.0-flash-exp': 'vertexai/gemini-2.0-flash',
};

const isModelNotFoundError = (error) => {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('NOT_FOUND') && message.toLowerCase().includes('model');
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const findPredictionPayload = (value) => {
    if (!value) return null;
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = findPredictionPayload(item);
            if (found) return found;
        }
        return null;
    }
    if (typeof value !== 'object') return null;
    if (Array.isArray(value.predictions) && value.predictions.length > 0) {
        return value;
    }
    if (value.bytesBase64Encoded || value.gcsUri) {
        return { predictions: [value] };
    }
    for (const child of Object.values(value)) {
        const found = findPredictionPayload(child);
        if (found) return found;
    }
    return null;
};

const normalizeModelCandidates = (envModel) => {
    const candidates = [];
    const mappedEnvModel = envModel ? (DEPRECATED_MODEL_MAP[envModel] || envModel) : null;

    if (envModel) candidates.push(envModel);
    if (mappedEnvModel && mappedEnvModel !== envModel) candidates.push(mappedEnvModel);

    // Fallbacks ordered by likelihood of availability.
    candidates.push(
        'vertexai/gemini-2.0-flash',
        'vertexai/gemini-1.5-flash',
        'gemini-2.0-flash',
        'gemini-1.5-flash'
    );

    return [...new Set(candidates)];
};

// Define the Flow
export const generateVideoFlow = ai.defineFlow(
    {
        name: 'generateVideoFlow',
        inputSchema: z.object({
            // First turn
            prompt: z.string(),

            // Second turn (optional)
            userResponse: z.string().optional(),
            previousPlan: z.string().optional(),
            previewOnly: z.boolean().optional(),
            refinedPrompt: z.string().optional(),

            // Context/Config
            memoryContext: z.string().optional(),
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
            // Polymorphic output: could be a plan (text) or a video (uri)
            type: z.enum(['plan', 'preview', 'video']),
            content: z.string().optional(), // Text for plan/question
            videoUri: z.string().optional(), // URI for video
            videoBytes: z.string().optional(), // Bytes for video
            mimeType: z.string().optional(),
            operationName: z.string().optional(),
            metadata: z.object({
                title: z.string().optional(),
                description: z.string().optional(),
                tags: z.array(z.string()).optional(),
                enhanced_prompt: z.string().optional(),
            }).optional(),
        }),
    },
    async (input) => {
        const {
            prompt,
            userResponse,
            previousPlan,
            previewOnly = false,
            refinedPrompt,
            memoryContext = '',
            model,
            ratio = '16:9',
            durationSeconds = 4,
            resolution = '720p',
            promptEnhancement = false,
            outputStorageUri,
            projectId,
            location,
            veoModelId,
        } = input;

        // Helper function for Safe Generation with Fallback
        const safeGenerate = async ({ prompt, context = '' }) => {
            const envModel = process.env.VERTEX_GEMINI_MODEL_ID;
            console.log(`[DEBUG] safeGenerate called.`);
            console.log(`[DEBUG] process.env.VERTEX_GEMINI_MODEL_ID: "${envModel}"`);

            const candidateModels = normalizeModelCandidates(envModel);
            let lastError = null;

            for (const requestedModel of candidateModels) {
                console.log(`[Agent] Attempting generate with model: ${requestedModel}`);
                try {
                    const result = await ai.generate({
                        model: requestedModel,
                        prompt: prompt,
                    });
                    if (requestedModel !== envModel) {
                        console.warn(`[Agent] Fallback model selected: ${requestedModel}`);
                    }
                    return result;
                } catch (error) {
                    lastError = error;
                    console.error(`[Agent] Failed with model ${requestedModel}:`, error);
                    if (!isModelNotFoundError(error)) {
                        throw error;
                    }
                }
            }

            throw new Error(
                `No valid Gemini model found. Tried: ${candidateModels.join(', ')}. ` +
                `Set VERTEX_GEMINI_MODEL_ID to a currently available model, e.g. "vertexai/gemini-2.0-flash". ` +
                `Last error: ${lastError instanceof Error ? lastError.message : String(lastError)}`
            );
        };

        // --- PHASE 1: PLANNING & CLARIFICATION (First Turn) ---
        // If we don't have a userResponse yet, we need to plan.
        if (!userResponse) {

            // Step 1: Intent Classification
            const intentResponse = await safeGenerate({
                prompt: `Analyze the following video request and classify the intent as either "business" (ads, marketing, commercial) or "creative" (art, story, personal).
        
        Request: "${prompt}"
        Prior Conversation Context:
        ${memoryContext || 'None'}
        
        Output only the word "business" or "creative".`,
            });
            const intent = intentResponse.text.trim().toLowerCase().includes('business') ? 'business' : 'creative';
            console.log(`[Agent] Intent classified as: ${intent}`);

            // Step 2: Research (Simulation of Search/Knowledge)
            let researchInsights = '';
            if (intent === 'business') {
                const researchResponse = await safeGenerate({
                    prompt: `You are a marketing strategist. The user wants a video for: "${prompt}".
          Prior Conversation Context:
          ${memoryContext || 'None'}
          Search your knowledge base for successful competitor video ads or industry standards for this specific niche.
          Summarize 3 key visual elements or themes that successful ads in this space use.
          Output a concise bullet list.`,
                });
                researchInsights = researchResponse.text;
            } else {
                const creativeResponse = await safeGenerate({
                    prompt: `You are a film director. The user wants a creative video for: "${prompt}".
          Prior Conversation Context:
          ${memoryContext || 'None'}
          Suggest 3 distinct artistic styles or visual approaches (e.g., Cinematic, Claymation, Anime) that would suit this concept.
          Output a concise bullet list.`,
                });
                researchInsights = creativeResponse.text;
            }
            console.log(`[Agent] Research insights generated.`);

            // Step 3: Plan & Clarification Question
            const planResponse = await safeGenerate({
                prompt: `You are a Creative Director. You are helping a user create a video for: "${prompt}".
        Prior Conversation Context:
        ${memoryContext || 'None'}
        
        Using these insights:
        ${researchInsights}
        
        1.  Create a brief "Video Production Plan" (1-2 sentences).
        2.  Ask ONE single, crucial clarification question or offer a choice (A vs B) to refine the user's vision before production. 
            For business, ask about the angle/tone. For creative, ask about the style.
            
        Output in this format:
        **Plan**: [Your Plan]
        **Question**: [Your Question]
        `,
            });

            console.log(`[Agent] Plan generated: ${planResponse.text.substring(0, 50)}...`);

            return {
                type: 'plan',
                content: planResponse.text,
                metadata: {
                    enhanced_prompt: researchInsights // Store insights temporarily
                }
            };
        }

        // --- PHASE 2: EXECUTION (Second Turn) ---
        // We have the prompt, the previous plan (optional but good context), and the user's answer.

        // Step 4: Prompt Engineering (Merge all context)
        let finalPrompt = refinedPrompt;
        if (!finalPrompt) {
            const promptGenResponse = await safeGenerate({
                prompt: `You are an expert prompt engineer for Veo (Google's video generation model).
      
      Original Request: "${prompt}"
      User's Refinement/Answer: "${userResponse}"
      Context/Plan: "${previousPlan || ''}"
      Prior Conversation Context: "${memoryContext || 'None'}"
      
      Write a highly detailed, cinematic prompt for Veo 3.1. 
      Include details about lighting, camera movement (pan, tilt, zoom), style, texture, and mood.
      Keep it under 200 words. 
      Output ONLY the prompt text.`,
            });
            finalPrompt = promptGenResponse.text;
        }

        console.log(`[Agent] Final Prompt generated: ${finalPrompt}`);

        if (previewOnly) {
            return {
                type: 'preview',
                content: `**Refined Prompt**\n${finalPrompt}`,
                metadata: {
                    enhanced_prompt: finalPrompt,
                },
            };
        }

        // Step 5: Video Generation (Existing Logic)
        // Use defaults if hardcoded env vars are passed in input or available in process.env
        const finalProjectId = projectId || process.env.GCP_PROJECT_ID;
        const finalLocation = location || process.env.GCP_LOCATION || 'us-central1';
        const finalModelId = veoModelId || process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-fast-generate-001';

        if (!finalProjectId) {
            throw new Error('Project ID is required.');
        }

        const baseModelUrl = `https://${finalLocation}-aiplatform.googleapis.com/v1/projects/${finalProjectId}/locations/${finalLocation}/publishers/google/models/${finalModelId}`;
        const predictLongRunningUrl = `${baseModelUrl}:predictLongRunning`;

        // Get Access Token
        const auth = new GoogleAuth({
            scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        });
        const client = await auth.getClient();
        const accessToken = await client.getAccessToken();
        const bearerToken = typeof accessToken === 'string' ? accessToken : accessToken?.token;
        if (!bearerToken) {
            throw new Error('Failed to obtain Google access token for Vertex API.');
        }

        const requestBody = {
            instances: [
                {
                    prompt: finalPrompt, // Use the enhanced prompt
                },
            ],
            parameters: {
                aspectRatio: ratio,
                durationSeconds: durationSeconds,
            },
        };

        if (outputStorageUri) {
            requestBody.parameters.storageUri = outputStorageUri;
        }
        if (resolution) {
            requestBody.parameters.resolution = resolution;
        }

        // Veo requires the PredictLongRunning endpoint.
        const startResponse = await fetch(predictLongRunningUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${bearerToken}`,
            },
            body: JSON.stringify(requestBody),
        });

        if (!startResponse.ok) {
            const errorText = await startResponse.text();
            throw new Error(`Vertex AI API Error (${startResponse.status}): ${errorText}`);
        }

        const initialOperation = await startResponse.json();
        if (!initialOperation?.name) {
            throw new Error(`Vertex did not return an operation name: ${JSON.stringify(initialOperation)}`);
        }

        const pollTimeoutMs = Number(process.env.VERTEX_POLL_TIMEOUT_MS || 240000);
        const pollIntervalMs = Number(process.env.VERTEX_POLL_INTERVAL_MS || 5000);
        const pollStartedAt = Date.now();
        let operation = initialOperation;

        while (!operation.done) {
            if (Date.now() - pollStartedAt > pollTimeoutMs) {
                throw new Error(
                    `Vertex operation timed out after ${pollTimeoutMs}ms. Operation: ${operation.name}`
                );
            }

            await sleep(pollIntervalMs);
            const fetchPredictOperationUrl = `${baseModelUrl}:fetchPredictOperation`;
            const operationResponse = await fetch(fetchPredictOperationUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${bearerToken}`,
                },
                body: JSON.stringify({
                    operationName: operation.name,
                }),
            });
            if (!operationResponse.ok) {
                const errorText = await operationResponse.text();
                throw new Error(
                    `Vertex operation status error (${operationResponse.status}): ${errorText}`
                );
            }
            operation = await operationResponse.json();
        }

        if (operation.error) {
            const errorCode = operation.error.code ?? 'unknown';
            const errorMessage = operation.error.message ?? 'unknown error';
            throw new Error(`Vertex operation failed (${errorCode}): ${errorMessage}`);
        }

        const data = findPredictionPayload(operation.response) || findPredictionPayload(operation);
        if (!data) {
            throw new Error(`No prediction payload found in Vertex operation result: ${JSON.stringify(operation)}`);
        }

        let result = { type: 'video' };
        result.operationName = operation.name;

        // Check for predictions
        if (data.predictions && data.predictions.length > 0) {
            const prediction = data.predictions[0];

            if (prediction.bytesBase64Encoded) {
                result.videoBytes = prediction.bytesBase64Encoded;
                result.mimeType = prediction.mimeType || 'video/mp4';
            }
            if (prediction.gcsUri) {
                result.videoUri = prediction.gcsUri;
            }
        } else {
            throw new Error('No predictions returned from Vertex AI.');
        }

        // Step 6: Metadata Generation
        const metadataResponse = await safeGenerate({
            prompt: `Generate a catchy Title, a 1-sentence Description, and 3-5 tags for this video.
        
        Video Concept: "${finalPrompt}"
        
        Output JSON: { "title": "...", "description": "...", "tags": [...] }`
        });

        let metadata = {};
        try {
            const jsonMatch = metadataResponse.text.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                metadata = JSON.parse(jsonMatch[0]);
            }
        } catch (e) {
            console.warn("Failed to parse metadata JSON", e);
        }

        result.metadata = {
            ...metadata,
            enhanced_prompt: finalPrompt
        };

        return result;
    }
);
