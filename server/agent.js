import { genkit, z } from 'genkit';
import { vertexAI } from '@genkit-ai/vertexai'; // Assuming 2.0 export name, or fallback to 1.5
import { GoogleAuth } from 'google-auth-library';
import fetch from 'node-fetch';

// Configure Genkit with Vertex AI plugin
const configuredProjectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
const configuredLocation = process.env.GCP_LOCATION || 'us-central1';

const ai = genkit({
    plugins: [
        vertexAI({
            projectId: configuredProjectId,
            location: configuredLocation,
        }),
    ],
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
const inferImageMimeTypeFromGcsUri = (uri = '') => {
    const lower = String(uri).toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    return 'image/jpeg';
};

const isGenericVideoRequest = (value = '') => {
    const normalized = String(value || '').toLowerCase().trim();
    if (!normalized) return true;
    const genericPatterns = [
        /^create (a )?video$/,
        /^make (a )?video$/,
        /^create (a )?video ad(s)?$/,
        /^make (a )?video ad(s)?$/,
        /^generate (a )?video$/,
        /^video$/,
    ];
    if (genericPatterns.some((pattern) => pattern.test(normalized))) return true;
    return normalized.split(/\s+/).length <= 3;
};

const looksLikeQuestion = (value = '') => {
    const text = String(value || '').trim().toLowerCase();
    if (!text) return false;
    if (text.includes('?')) return true;
    return /^(what|who|where|when|why|how|do|does|did|is|are|can|could|would|should)\b/.test(text);
};

const stripHtmlTags = (value = '') => value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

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

const groundedSearch = async (query, maxResults = 4) => {
    if (!query || !query.trim()) return [];
    try {
        const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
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
        console.warn('[Agent] Grounded search failed:', error instanceof Error ? error.message : String(error));
        return [];
    }
};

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

const normalizeModelCandidates = (envModel, preferredModel = null) => {
    const candidates = [];
    if (preferredModel) {
        candidates.push(preferredModel);
        const mappedPreferred = DEPRECATED_MODEL_MAP[preferredModel];
        if (mappedPreferred && mappedPreferred !== preferredModel) candidates.push(mappedPreferred);
    }
    const mappedEnvModel = envModel ? (DEPRECATED_MODEL_MAP[envModel] || envModel) : null;

    if (envModel) candidates.push(envModel);
    if (mappedEnvModel && mappedEnvModel !== envModel) candidates.push(mappedEnvModel);

    // Fallbacks ordered by likelihood of availability.
    candidates.push(
        'vertexai/gemini-3-flash-preview',
        'vertexai/gemini-3-pro-preview',
        'gemini-3-flash-preview',
        'gemini-3-pro-preview',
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
            skillContext: z.string().optional(),
            referenceImageUri: z.string().optional(),
            referenceImageMimeType: z.string().optional(),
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
                thinking_line: z.string().optional(),
                plan: z.string().optional(),
                question: z.string().optional(),
                question_items: z.array(z.string()).optional(),
                chips: z.array(z.string()).optional(),
                research_note: z.string().optional(),
                grounding_used: z.boolean().optional(),
                grounding_query: z.string().optional(),
                grounding_sources: z.array(z.string()).optional(),
                clarification_confidence: z.number().optional(),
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
            skillContext = '',
            referenceImageUri = '',
            referenceImageMimeType = '',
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
        const safeGenerate = async ({ prompt, context = '', preferredModel = null }) => {
            const envModel = process.env.VERTEX_GEMINI_MODEL_ID;
            const defaultFallbackModel = envModel || 'vertexai/gemini-2.0-flash';
            const intentModel = process.env.VERTEX_GEMINI_INTENT_MODEL_ID || defaultFallbackModel;
            const analysisModel = process.env.VERTEX_GEMINI_ANALYSIS_MODEL_ID || defaultFallbackModel;
            console.log(`[DEBUG] safeGenerate called.`);
            console.log(`[DEBUG] process.env.VERTEX_GEMINI_MODEL_ID: "${envModel}"`);
            const candidateModels = normalizeModelCandidates(
                envModel,
                preferredModel === 'intent' ? intentModel : preferredModel === 'analysis' ? analysisModel : preferredModel
            );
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
                `Set VERTEX_GEMINI_MODEL_ID to a currently available model, e.g. "vertexai/gemini-3-flash-preview". ` +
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
        Skill Guidance:
        ${skillContext || 'None'}
        
        Output only the word "business" or "creative".`,
                preferredModel: 'intent',
            });
            const intent = intentResponse.text.trim().toLowerCase().includes('business') ? 'business' : 'creative';
            console.log(`[Agent] Intent classified as: ${intent}`);

            // Step 1.5: Decide whether to run grounded web research
            let groundingContext = '';
            let groundedResults = [];
            const groundingDecision = await safeGenerate({
                    prompt: `You are determining if web grounding is needed before proposing a video plan.

User request: "${prompt}"
Prior Conversation Context:
${memoryContext || 'None'}
Skill Guidance:
${skillContext || 'None'}

Return strict JSON only:
{
  "need_grounding": true|false,
  "search_query": "short query if needed"
}

Rules:
- Use grounding when the request references a specific brand, place, niche, or unfamiliar topic.
- If uncertain, choose grounding.
- Skip only when the request is generic and familiar.
`,
                    preferredModel: 'analysis',
                });

            let needGrounding = false;
            let searchQuery = '';
            try {
                const parsed = JSON.parse((groundingDecision.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
                needGrounding = Boolean(parsed.need_grounding);
                searchQuery = String(parsed.search_query || '').trim();
            } catch {
                // fall through; keep defaults
            }

            if (needGrounding && searchQuery) {
                groundedResults = await groundedSearch(searchQuery, 4);
                if (groundedResults.length > 0) {
                    groundingContext = groundedResults
                        .map((r, i) => `${i + 1}. ${r.title}\nURL: ${r.url}\nSnippet: ${r.snippet || 'N/A'}`)
                        .join('\n\n');
                    console.log(`[Agent] Grounded research collected (${groundedResults.length} sources).`);
                }
            }

            // Step 2: Research (Simulation of Search/Knowledge)
            let researchInsights = '';
            if (intent === 'business') {
                const researchResponse = await safeGenerate({
                    prompt: `You are a marketing strategist. The user wants a video for: "${prompt}".
          Prior Conversation Context:
          ${memoryContext || 'None'}
          Skill Guidance:
          ${skillContext || 'None'}
          Grounded Sources (if available):
          ${groundingContext || 'None'}
          Search your knowledge base for successful competitor video ads or industry standards for this specific niche.
          Summarize 3 key visual elements or themes that successful ads in this space use.
          Output a concise bullet list.`,
                    preferredModel: 'analysis',
                });
                researchInsights = researchResponse.text;
            } else {
                const creativeResponse = await safeGenerate({
                    prompt: `You are a film director. The user wants a creative video for: "${prompt}".
          Prior Conversation Context:
          ${memoryContext || 'None'}
          Skill Guidance:
          ${skillContext || 'None'}
          Suggest 3 distinct artistic styles or visual approaches (e.g., Cinematic, Claymation, Anime) that would suit this concept.
          Output a concise bullet list.`,
                    preferredModel: 'analysis',
                });
                researchInsights = creativeResponse.text;
            }
            console.log(`[Agent] Research insights generated.`);

            // Step 3: Plan & Clarification Question
            const planResponse = await safeGenerate({
                prompt: `You are a Creative Director. You are helping a user create a video for: "${prompt}".
        Prior Conversation Context:
        ${memoryContext || 'None'}
        Skill Guidance:
        ${skillContext || 'None'}
        Grounded Sources:
        ${groundingContext || 'None'}
        
        Using these insights:
        ${researchInsights}
        
        Return strict JSON only:
        {
          "thinking_line": "short status line under 12 words",
          "plan": "2 short sentences, readable",
          "question": "short lead-in line for questions",
          "question_items": ["question 1", "question 2", "question 3", "question 4"],
          "chips": ["short option A", "short option B", "Just generate"],
          "research_note": "one short sentence if grounded sources used, otherwise empty string"
        }

        Constraints:
        - Use 2-4 concrete question_items.
        - Keep question_items under 14 words each.
        - If brand/topic is uncertain, question_items must include:
          1) what the business/product is,
          2) target audience,
          3) desired tone/style.
        - Keep chips under 6 words each.
        `,
                preferredModel: 'analysis',
            });

            let parsedPlan = {};
            try {
                parsedPlan = JSON.parse((planResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
            } catch {
                parsedPlan = {};
            }
            const thinkingLine = String(parsedPlan.thinking_line || 'Built a creative direction.').slice(0, 120);
            const concisePlan = String(parsedPlan.plan || '').trim() || 'I can shape this into a strong video direction.';
            let conciseQuestion = String(parsedPlan.question || '').trim() || 'Please confirm these details:';
            let questionItems = Array.isArray(parsedPlan.question_items)
                ? parsedPlan.question_items.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 4)
                : [];
            const rawChips = Array.isArray(parsedPlan.chips) ? parsedPlan.chips : [];
            const compactChip = (value) => String(value || '').trim().split(/\s+/).slice(0, 6).join(' ');
            let chips = [...new Set(rawChips.map((c) => compactChip(c)).filter(Boolean).slice(0, 2).concat('Just generate'))];
            const researchNote = String(parsedPlan.research_note || '').trim();

            // Force actionable clarifying prompts for vague asks like "create a video".
            if (isGenericVideoRequest(prompt)) {
                conciseQuestion = 'Please pick these details so I can generate the right video:';
                questionItems = [
                    'What should the video be about?',
                    'Total length target (up to 30s)?',
                    'Do you have a reference image/style?',
                    'Should it include music/audio cues?',
                ];
                chips = ['Product ad', 'Cinematic story', 'Just generate'];
            }
            const composedPlanText = [
                `**Plan**: ${concisePlan}`,
                `**Question**: ${conciseQuestion}\n${questionItems.map((item) => `- ${item}`).join('\n')}`,
                researchNote ? `**Research**: ${researchNote}` : '',
            ].filter(Boolean).join('\n\n');

            console.log(`[Agent] Plan generated: ${composedPlanText.substring(0, 50)}...`);

            return {
                type: 'plan',
                content: composedPlanText,
                metadata: {
                    enhanced_prompt: researchInsights,
                    thinking_line: thinkingLine,
                    plan: concisePlan,
                    question: conciseQuestion,
                    question_items: questionItems,
                    chips,
                    research_note: researchNote,
                    grounding_used: groundedResults.length > 0,
                    grounding_query: searchQuery,
                    grounding_sources: groundedResults.map((item) => item.url).slice(0, 4),
                }
            };
        }

        // --- PHASE 2: EXECUTION (Second Turn) ---
        // We have the prompt, the previous plan (optional but good context), and the user's answer.

        const clarificationCheck = await safeGenerate({
            prompt: `You are validating whether we have enough details to generate a high-quality video without guessing.

Original request: "${prompt}"
User reply: "${userResponse || ''}"
Prior plan/context: "${previousPlan || ''}"

Return strict JSON only:
{
  "need_clarification": true|false,
  "confidence": 0.0,
  "reason": "short reason",
  "question_lead": "short lead line",
  "question_items": ["question 1", "question 2", "question 3"],
  "chips": ["short option A", "short option B", "Just generate"]
}

Rules:
- If user reply is mostly another question, set need_clarification=true.
- If brand/product identity is unclear, set need_clarification=true and ask:
  1) what the business/product is
  2) who audience is
  3) tone/style goal
- Prefer clarification over assumptions.
- Keep question_items concrete and short.
`,
            preferredModel: 'analysis',
        });

        let clarification = {};
        try {
            clarification = JSON.parse((clarificationCheck.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
        } catch {
            clarification = {};
        }
        const clarificationNeeded =
            Boolean(clarification.need_clarification) || looksLikeQuestion(userResponse);
        if (clarificationNeeded) {
            const questionLead = String(clarification.question_lead || 'Please confirm these details before I generate:').trim();
            const items = Array.isArray(clarification.question_items)
                ? clarification.question_items.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 4)
                : [];
            const fallbackItems = items.length > 0
                ? items
                : [
                    'What does your business/product do?',
                    'Who is the target audience?',
                    'What tone/style should this video use?',
                ];
            const compactChip = (value) => String(value || '').trim().split(/\s+/).slice(0, 6).join(' ');
            const chips = [
                ...new Set(
                    (Array.isArray(clarification.chips) ? clarification.chips : [])
                        .map((item) => compactChip(item))
                        .filter(Boolean)
                        .slice(0, 2)
                        .concat('Just generate')
                ),
            ];
            return {
                type: 'plan',
                content: [
                    `**Plan**: I need a bit more context so the output is accurate and on-brand.`,
                    `**Question**: ${questionLead}\n${fallbackItems.map((item) => `- ${item}`).join('\n')}`,
                ].join('\n\n'),
                metadata: {
                    thinking_line: String(clarification.reason || 'Request needs more context.').slice(0, 120),
                    plan: 'I need a bit more context so the output is accurate and on-brand.',
                    question: questionLead,
                    question_items: fallbackItems,
                    chips,
                    clarification_confidence: Number(clarification.confidence || 0),
                },
            };
        }

        // Step 4: Prompt Engineering (Merge all context)
        let smartCameraPlan = '';
        const cameraPlanResponse = await safeGenerate({
            prompt: `You are a cinematographer planning a short AI video.

Original request: "${prompt}"
User refinement: "${userResponse || 'None'}"
Prior context: "${previousPlan || ''}"
Skill guidance: "${skillContext || 'None'}"

Return 4 concise beats:
1) Opening shot and framing
2) Mid-sequence movement and transition
3) Hero shot details
4) Ending shot and motion cue

Output plain text only.`,
            preferredModel: 'analysis',
        });
        smartCameraPlan = cameraPlanResponse.text.trim();

        let finalPrompt = refinedPrompt;
        if (!finalPrompt) {
            const promptGenResponse = await safeGenerate({
                prompt: `You are an expert prompt engineer for Veo (Google's video generation model).
      
      Original Request: "${prompt}"
      User's Refinement/Answer: "${userResponse}"
      Context/Plan: "${previousPlan || ''}"
      Prior Conversation Context: "${memoryContext || 'None'}"
      Skill Guidance:
      ${skillContext || 'None'}
      Smart Camera Planner:
      ${smartCameraPlan || 'Use a clean cinematic progression'}
      Reference Image:
      ${referenceImageUri ? 'A first-frame reference image will be provided separately by the API.' : 'None.'}
      
      Write a highly detailed, production-ready refined prompt for Veo 3.1.
      The refined prompt must follow the user refinement exactly and merge it with the original request.
      Keep all requested constraints (tone, setting, subjects, exclusions).
      Do not add unrelated creative themes.
      Do not include URLs, gs:// paths, or implementation details.

      Output as plain text with these labeled sections:
      **Goal**
      **Subject & Setting**
      **Shot List**
      **Visual Direction**
      **Negative Constraints**

      Rules:
      - Shot List must contain exactly 4 beats in order, each one sentence.
      - Keep language concrete and visually testable.
      - Mention camera movement and lighting explicitly.
      - If user adds extra instructions, prioritize them over defaults.
      - Keep total length under 180 words.
      - Output ONLY the refined prompt text.`,
                preferredModel: 'analysis',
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
            projectId: finalProjectId,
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

        if (referenceImageUri) {
            const imageMimeType = String(referenceImageMimeType || '').trim() || inferImageMimeTypeFromGcsUri(referenceImageUri);
            requestBody.instances[0].image = {
                gcsUri: referenceImageUri,
                mimeType: imageMimeType,
            };
        }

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
