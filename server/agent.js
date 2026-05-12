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
            projectId: process.env.GCP_PROJECT_ID,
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

const VIDEO_CREATION_PATTERN = /\b(video|ad|clip|scene|shot|render|generate|create|make|produce|edit|refine|regenerate|stitch|veo|storyboard)\b/i;
const hasVideoCreationIntent = (value = '') => VIDEO_CREATION_PATTERN.test(String(value || ''));
const NANO_BANANA_PATTERN = /\bnano\s*banana\b/i;
const FIRST_FRAME_PATTERN = /\b(first[-\s]?frame|reference frame|reference image|generated image|seed image)\b/i;
const SIMPLE_AFFIRMATIVE_PATTERN = /\b(yes|yep|yeah|sure|ok|okay|confirm|confirmed|proceed|go ahead|do it|use it|use this)\b/i;
const SIMPLE_NEGATIVE_PATTERN = /\b(no|nope|nah|skip|without|do not use|don't use|dont use)\b/i;
const BUSINESS_TEMPLATE_TRIGGER_PATTERN = /\b(insurance|mortgage|broker|coverage|financial services?|life insurance)\b/i;
const DUNDAS_WORKFLOW_PATTERN = /\bdundas(?:\s+life|\.life)?\b/i;
const SPEECH_REQUEST_PATTERN = /\b(voiceover|dialogue|talking|speaking|narration|narrator|spoken|say|says|line|script)\b/i;
const SPEECH_NEGATIVE_PATTERN = /\b(no voiceover|no narration|without narration|no dialogue|no talking|no speaking|silent|mute|no voice)\b/i;
const RESEARCH_REQUEST_PATTERN = /\b(research|grounded|sources?|fact[-\s]?check|verify|look\s*up|lookup|use website|use social|web search)\b/i;
const NO_RESEARCH_FAST_MODE = 'no_research_fast';
const DOMAIN_PATTERN_SPLIT = /\s*,\s*/;
const BUSINESS_BANNED_PHRASES = [
    'like',
    'literally',
    'honestly',
    'basically',
    'i mean',
    'you know',
    'pretty much',
    'game changer',
    'trust me',
    "i'm telling you",
    'you need to hear this',
    'listen up',
    'hey guys',
    "what's up everyone",
    'gonna',
    'wanna',
    'kinda',
];
const VOICE_STYLE_PRESETS = {
    studio: {
        label: 'Studio',
        guidance: 'Studio-clean and conversational. Keep a steady, natural cadence with clear diction and relaxed pauses.',
    },
    natural: {
        label: 'Natural',
        guidance: 'Sound like a real person speaking to one friend. Keep relaxed phrasing and realistic pauses.',
    },
    calm: {
        label: 'Calm',
        guidance: 'Use a steady, reassuring delivery with simple phrasing and low-pressure tone.',
    },
    energetic: {
        label: 'Energetic',
        guidance: 'Keep slightly upbeat momentum, but still conversational and human.',
    },
    authoritative: {
        label: 'Authoritative',
        guidance: 'Be clear, confident, and direct without sounding like an announcer.',
    },
};
const DEFAULT_LOW_TRUST_DOMAINS = [
    'facebook.com',
    'instagram.com',
    'tiktok.com',
    'x.com',
    'twitter.com',
    'reddit.com',
    'pinterest.com',
    'quora.com',
    'medium.com',
    'tumblr.com',
    'blogspot.com',
];
const HIGH_TRUST_DOMAINS = new Set([
    'reuters.com',
    'apnews.com',
    'bbc.com',
    'wsj.com',
    'nytimes.com',
    'wikipedia.org',
    'who.int',
    'canada.ca',
]);
const ANNOUNCER_TONE_PATTERN = /\b(introducing|presenting|discover|unleash|revolutionary|ultimate|don't miss|act now|limited[-\s]?time|buy now|order now|this changes everything)\b/i;
const ROBOTIC_TONE_PATTERN = /\b(in this video|today we are going to|furthermore|moreover|therefore|as you can see|seamlessly|state[-\s]?of[-\s]?the[-\s]?art)\b/i;
const UNNATURAL_SPEECH_PATTERN = /(\.{2,}|(^|\s)(uh|um|erm)(\s|$)|okay\?\s*$)/i;

const parseDomainPatterns = (value = '') =>
    String(value || '')
        .split(DOMAIN_PATTERN_SPLIT)
        .map((item) => item.trim().toLowerCase().replace(/^www\./, ''))
        .filter(Boolean);

const LOW_TRUST_DOMAINS = new Set([
    ...DEFAULT_LOW_TRUST_DOMAINS,
    ...parseDomainPatterns(process.env.GROUNDED_LOW_TRUST_DOMAINS || ''),
]);

const normalizeVoiceStyle = (value = '') => {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'studio') return 'studio';
    if (normalized === 'calm') return 'calm';
    if (normalized === 'energetic') return 'energetic';
    if (normalized === 'authoritative') return 'authoritative';
    return 'studio';
};

const getVoiceStylePreset = (value = 'studio') => VOICE_STYLE_PRESETS[normalizeVoiceStyle(value)] || VOICE_STYLE_PRESETS.studio;

const extractDomainFromUrl = (value = '') => {
    try {
        const parsed = new URL(String(value || ''));
        return parsed.hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
};

const matchesDomainPattern = (domain = '', pattern = '') => {
    if (!domain || !pattern) return false;
    return domain === pattern || domain.endsWith(`.${pattern}`);
};

const classifySourceTrust = (domain = '') => {
    if (!domain) return 'unknown';
    if (domain.endsWith('.gov') || domain.endsWith('.edu') || HIGH_TRUST_DOMAINS.has(domain)) return 'high';
    for (const pattern of LOW_TRUST_DOMAINS) {
        if (matchesDomainPattern(domain, pattern)) return 'low';
    }
    return 'medium';
};

const computeSourceQualityScore = ({ title = '', snippet = '', trust = 'unknown' }) => {
    const trustWeight = trust === 'high' ? 0.9 : trust === 'medium' ? 0.66 : trust === 'low' ? 0.22 : 0.4;
    const snippetLen = String(snippet || '').trim().length;
    const titleLen = String(title || '').trim().length;
    const snippetBoost = snippetLen >= 80 ? 0.08 : snippetLen >= 40 ? 0.05 : snippetLen >= 12 ? 0.03 : 0;
    const titleBoost = titleLen >= 30 ? 0.05 : titleLen >= 12 ? 0.03 : 0;
    return Number(Math.min(1, trustWeight + snippetBoost + titleBoost).toFixed(4));
};

const summarizeGroundingResults = (results = [], { preferAdLibraryTrust = false } = {}) => {
    const enriched = (Array.isArray(results) ? results : []).map((item) => {
        const domain = extractDomainFromUrl(item?.url || '');
        let trust = classifySourceTrust(domain);
        if (preferAdLibraryTrust && isAdLibraryUrl(item?.url || '') && trust === 'low') {
            trust = 'medium';
        }
        const qualityScore = computeSourceQualityScore({
            title: item?.title || '',
            snippet: item?.snippet || '',
            trust,
        });
        return {
            url: String(item?.url || '').trim(),
            title: String(item?.title || '').trim(),
            snippet: String(item?.snippet || '').trim(),
            domain,
            trust,
            qualityScore,
        };
    }).filter((item) => item.url);

    const trustedSources = enriched.filter((item) => item.trust !== 'low');
    const blockedSources = enriched.filter((item) => item.trust === 'low');
    const uniqueTrustedDomains = new Set(
        trustedSources
            .map((item) => item.domain)
            .filter(Boolean)
    );
    const minimumDomainsMet = uniqueTrustedDomains.size >= 2;
    const trustedAvg = trustedSources.length > 0
        ? trustedSources.reduce((sum, item) => sum + Number(item.qualityScore || 0), 0) / trustedSources.length
        : 0;
    const overallQualityScore = Math.round(trustedAvg * 100);
    const confidence = Number(
        Math.max(
            0,
            Math.min(
                1,
                (trustedAvg * 0.65) +
                (Math.min(uniqueTrustedDomains.size, 3) / 3) * 0.25 +
                (trustedSources.length > 0 ? 0.1 : 0)
            )
        ).toFixed(3)
    );
    const groundedUsed = minimumDomainsMet && trustedSources.length > 0;

    return {
        allSources: enriched,
        trustedSources,
        blockedSources,
        uniqueTrustedDomains: uniqueTrustedDomains.size,
        minimumDomainsMet,
        overallQualityScore,
        confidence,
        groundedUsed,
    };
};

const buildGroundingContext = (sources = []) =>
    (Array.isArray(sources) ? sources : [])
        .slice(0, 6)
        .map((item, index) => `${index + 1}. ${item.title}\nURL: ${item.url}\nSnippet: ${item.snippet || 'N/A'}`)
        .join('\n\n');

const extractSpokenScriptFromPrompt = (value = '') => {
    const text = String(value || '');
    const exactMatch = text.match(/Spoken dialogue \(exact\):\s*"([^"]+)"/i);
    if (exactMatch?.[1]) return exactMatch[1].trim();
    const quoteMatches = [...text.matchAll(/"([^"\n]{6,220})"/g)];
    if (quoteMatches.length > 0) {
        const last = quoteMatches[quoteMatches.length - 1];
        return String(last?.[1] || '').trim();
    }
    return '';
};

const sanitizeSpeechText = (value = '') =>
    String(value || '')
        .replace(/["“”]/g, '"')
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' ')
        .replace(/\s+([,.!?;:])/g, '$1')
        .replace(/^"+|"+$/g, '')
        .trim();

const hasAnnouncerTone = (value = '') => ANNOUNCER_TONE_PATTERN.test(String(value || ''));
const hasRoboticTone = (value = '') => ROBOTIC_TONE_PATTERN.test(String(value || ''));
const hasUnnaturalSpeechArtifacts = (value = '') => UNNATURAL_SPEECH_PATTERN.test(String(value || ''));

const replaceSpokenScriptInPrompt = ({ promptText = '', spokenScript = '', voiceStyle = 'studio' }) => {
    const normalizedPrompt = String(promptText || '').trim();
    const cleanScript = sanitizeSpeechText(spokenScript);
    if (!normalizedPrompt || !cleanScript) return normalizedPrompt;
    const style = getVoiceStylePreset(voiceStyle);
    const replacementLine = `Spoken dialogue (exact): "${cleanScript}"`;
    const styleLine = `Voice style: ${style.label}. ${style.guidance}`;
    if (/Spoken dialogue \(exact\):\s*"[^"]*"/i.test(normalizedPrompt)) {
        const replaced = normalizedPrompt.replace(/Spoken dialogue \(exact\):\s*"[^"]*"/i, replacementLine);
        return /Voice style:/i.test(replaced) ? replaced : `${replaced}\n${styleLine}`;
    }
    return `${normalizedPrompt}\n${replacementLine}\n${styleLine}`;
};

const detectFirstFramePreference = (value = '') => {
    const text = String(value || '').trim().toLowerCase();
    if (!text) return 'unknown';
    const mentionsFirstFrame = NANO_BANANA_PATTERN.test(text) || FIRST_FRAME_PATTERN.test(text);
    const isAffirmative = SIMPLE_AFFIRMATIVE_PATTERN.test(text);
    const isNegative = SIMPLE_NEGATIVE_PATTERN.test(text) || /\bjust\s+generate\b/i.test(text);
    if (isNegative && (mentionsFirstFrame || text.includes('reference') || text.includes('image'))) return 'skip';
    if (isAffirmative && (mentionsFirstFrame || text === 'yes' || text === 'ok' || text === 'okay')) return 'use';
    if (/\buse\b/.test(text) && (mentionsFirstFrame || /\breference\b/.test(text) || /\bimage\b/.test(text))) return 'use';
    return 'unknown';
};

const resolveSpeechPreference = ({ prompt = '', userResponse = '' }) => {
    const combined = `${prompt || ''}\n${userResponse || ''}`.trim();
    if (!combined) return 'on';
    if (SPEECH_NEGATIVE_PATTERN.test(combined)) return 'off';
    if (SPEECH_REQUEST_PATTERN.test(combined)) return 'on';
    return 'on';
};

const shouldForceGrounding = ({ prompt = '', userResponse = '', previousPlan = '' }) => {
    const combined = `${prompt || ''}\n${userResponse || ''}\n${previousPlan || ''}`.trim();
    if (!combined) return false;
    return RESEARCH_REQUEST_PATTERN.test(combined);
};

const hasExplicitReferenceFrameConsent = ({
    userResponse = '',
    previousPlan = '',
    memoryContext = '',
}) => {
    const reply = String(userResponse || '').trim().toLowerCase();
    if (!reply) return false;
    if (detectFirstFramePreference(reply) === 'skip') return false;
    if (detectFirstFramePreference(reply) === 'use') return true;
    const context = `${previousPlan || ''}\n${memoryContext || ''}`.toLowerCase();
    const contextMentionsFirstFrame = NANO_BANANA_PATTERN.test(context) || FIRST_FRAME_PATTERN.test(context);
    if (contextMentionsFirstFrame && /^(yes|ok|okay|sure)\b/.test(reply)) return true;
    if (/\b(use|apply|proceed with|go ahead with)\b/.test(reply) && /\b(reference|image|first frame)\b/.test(reply)) return true;
    return false;
};

const countWords = (value = '') =>
    String(value || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;

const containsBannedBusinessPhrase = (value = '') => {
    const text = String(value || '').toLowerCase();
    if (!text) return false;
    return BUSINESS_BANNED_PHRASES.some((phrase) => {
        if (phrase === 'like') {
            return /\blike\b/.test(text);
        }
        return text.includes(phrase);
    });
};

const getDialogueWordRangeForDuration = (seconds = 4) => {
    const totalSeconds = Math.max(4, Math.min(30, Number(seconds || 4)));
    if (totalSeconds <= 4) return { min: 6, max: 10 };
    if (totalSeconds <= 6) return { min: 10, max: 16 };
    if (totalSeconds <= 8) return { min: 14, max: 22 };
    if (totalSeconds <= 10) return { min: 24, max: 35 };
    const max = Math.min(45, Math.round(totalSeconds * 3.4));
    const min = Math.max(20, max - 10);
    return { min, max };
};

const getShotBeatPlanForDuration = (seconds = 4) => {
    const totalSeconds = Math.max(4, Math.min(30, Number(seconds || 4)));
    const minBeats = Math.max(1, Math.ceil(totalSeconds / 4));
    const maxBeats = Math.max(minBeats, Math.floor(totalSeconds / 2));
    const roughTarget = Math.round(totalSeconds / 3.5);
    const targetBeats = Math.max(minBeats, Math.min(maxBeats, roughTarget || minBeats));
    const avgSecondsPerBeat = Number((totalSeconds / targetBeats).toFixed(1));
    return {
        totalSeconds,
        minBeats,
        maxBeats,
        targetBeats,
        avgSecondsPerBeat,
    };
};

const normalizeTextKey = (value = '') =>
    String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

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

const collectAdLibraryGrounding = async ({ enabled = false, seedQuery = '' }) => {
    const normalizedSeed = String(seedQuery || '').trim();
    const empty = {
        allSources: [],
        trustedSources: [],
        blockedSources: [],
        uniqueTrustedDomains: 0,
        minimumDomainsMet: false,
        overallQualityScore: 0,
        confidence: 0,
        groundedUsed: false,
        contextBlock: '',
        query: '',
    };
    if (!enabled || !normalizedSeed) return empty;

    const adLibraryQueries = buildAdLibrarySearchQueries(normalizedSeed);
    if (adLibraryQueries.length === 0) return empty;

    const rawResults = [];
    for (const adQuery of adLibraryQueries) {
        const results = await groundedSearch(adQuery, 6);
        rawResults.push(...(Array.isArray(results) ? results : []));
    }
    const filtered = rawResults.filter((item) => {
        const url = String(item?.url || '').trim();
        if (!url) return false;
        return isAdLibraryUrl(url) || hasAdLibraryDomainHint(url);
    });
    const summary = summarizeGroundingResults(filtered, { preferAdLibraryTrust: true });
    return {
        ...summary,
        contextBlock: buildGroundingContext(summary.trustedSources),
        query: adLibraryQueries.join(' | '),
    };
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

const USE_CASE_PROFILES = {
    product_marketing: {
        label: 'Product Marketing',
        family: 'commercial',
        planningLens: 'Focus on value proposition, audience pain point, proof, and CTA.',
        requiredFields: ['product_or_service', 'target_audience', 'core_benefit', 'cta'],
        defaultQuestions: [
            'What product or service is this for?',
            'Who should this target?',
            'What single benefit should stand out?',
            'What CTA should the video end with?',
        ],
        quickChips: ['B2B buyers', 'Consumer launch', 'Feature highlight'],
    },
    brand_story: {
        label: 'Brand Story',
        family: 'commercial',
        planningLens: 'Highlight brand origin, mission, differentiation, and emotional tone.',
        requiredFields: ['brand_identity', 'audience', 'tone'],
        defaultQuestions: [
            'What is the brand story angle?',
            'Who should connect with this story?',
            'What tone should it feel like?',
            'Any must-show brand visuals?',
        ],
        quickChips: ['Premium tone', 'Human story', 'Minimal luxury'],
    },
    performance_ads: {
        label: 'Performance Ads',
        family: 'commercial',
        planningLens: 'Design short, high-conversion hooks with clear benefit and direct CTA.',
        requiredFields: ['offer', 'audience', 'cta'],
        defaultQuestions: [
            'What offer should be promoted?',
            'Who is the exact target audience?',
            'What CTA should we drive?',
            'Which platform is this ad for?',
        ],
        quickChips: ['Meta ad', 'TikTok ad', 'YouTube pre-roll'],
    },
    promotional_offer: {
        label: 'Promotional Offer',
        family: 'commercial',
        planningLens: 'Emphasize urgency, value, and conversion clarity.',
        requiredFields: ['offer', 'deadline', 'cta'],
        defaultQuestions: [
            'What is the promo offer?',
            'When does it end?',
            'Who is it for?',
            'What action should users take?',
        ],
        quickChips: ['Limited time', 'Holiday promo', 'Launch week'],
    },
    ecommerce_listing: {
        label: 'Ecommerce Product',
        family: 'commercial',
        planningLens: 'Show product use context, feature details, and buying confidence.',
        requiredFields: ['product', 'buyer_type', 'purchase_cta'],
        defaultQuestions: [
            'What product should be featured?',
            'Who is the likely buyer?',
            'What features are priority?',
            'What purchase CTA should we use?',
        ],
        quickChips: ['Amazon style', 'Shopify style', 'UGC style'],
    },
    real_estate_listing: {
        label: 'Real Estate Listing',
        family: 'commercial',
        planningLens: 'Present location, property highlights, and lifestyle value clearly.',
        requiredFields: ['property_type', 'location', 'key_features', 'cta'],
        defaultQuestions: [
            'What property type and location?',
            'What are the top selling features?',
            'Who is the ideal buyer/renter?',
            'What CTA should we use?',
        ],
        quickChips: ['Luxury listing', 'Rental listing', 'Family home'],
    },
    app_saas_demo: {
        label: 'App / SaaS Demo',
        family: 'commercial',
        planningLens: 'Show problem-to-solution flow with UI moments and outcomes.',
        requiredFields: ['product', 'user_persona', 'workflow', 'cta'],
        defaultQuestions: [
            'What app or platform is this?',
            'Who is the user persona?',
            'Which workflow should be shown?',
            'What CTA closes the video?',
        ],
        quickChips: ['SaaS explainer', 'Feature launch', 'Onboarding flow'],
    },
    corporate_explainer: {
        label: 'Corporate Explainer',
        family: 'institutional',
        planningLens: 'Keep message clear, trustworthy, and aligned with company goals.',
        requiredFields: ['topic', 'audience', 'takeaway'],
        defaultQuestions: [
            'What topic should be explained?',
            'Who is the audience?',
            'What one takeaway should they remember?',
            'Any compliance or legal phrasing needed?',
        ],
        quickChips: ['Executive brief', 'Investor update', 'Customer education'],
    },
    recruitment: {
        label: 'Recruitment',
        family: 'institutional',
        planningLens: 'Sell role impact, team culture, and mission fit.',
        requiredFields: ['role_or_team', 'candidate_profile', 'cta'],
        defaultQuestions: [
            'What role or team are you hiring for?',
            'What candidate profile are you targeting?',
            'What culture points should be highlighted?',
            'What apply CTA should we include?',
        ],
        quickChips: ['Tech hiring', 'Campus hiring', 'Leadership role'],
    },
    event_promo: {
        label: 'Event Promotion',
        family: 'commercial',
        planningLens: 'Build anticipation with date, venue, audience value, and urgency.',
        requiredFields: ['event_name', 'date_time', 'audience', 'cta'],
        defaultQuestions: [
            'What event should be promoted?',
            'What date/time details are required?',
            'Who should attend?',
            'What CTA should we use (register, RSVP, buy)?',
        ],
        quickChips: ['Conference', 'Webinar', 'Launch event'],
    },
    testimonial_case_study: {
        label: 'Testimonial / Case Study',
        family: 'commercial',
        planningLens: 'Show before/after outcomes with believable proof points.',
        requiredFields: ['customer_type', 'problem', 'outcome'],
        defaultQuestions: [
            'Whose story are we telling?',
            'What was their original problem?',
            'What measurable result should be highlighted?',
            'What CTA follows the proof?',
        ],
        quickChips: ['B2B case study', 'Consumer testimonial', 'ROI story'],
    },
    social_short: {
        label: 'Social Short',
        family: 'entertainment',
        planningLens: 'Optimize opening hook, pacing, and mobile-first framing.',
        requiredFields: ['topic', 'platform', 'tone'],
        defaultQuestions: [
            'What is the short-form topic?',
            'Which platform is this for?',
            'What tone should it use?',
            'Should we add captions or text overlays?',
        ],
        quickChips: ['TikTok vibe', 'Reels style', 'YouTube Shorts'],
    },
    meme_trend: {
        label: 'Meme / Trend',
        family: 'entertainment',
        planningLens: 'Prioritize setup-punchline timing and trend-native tone.',
        requiredFields: ['meme_format', 'punchline', 'safety_limits'],
        defaultQuestions: [
            'Which meme or trend format should we follow?',
            'What punchline or joke angle do you want?',
            'Any no-go topics for safety/brand?',
            'Should this be subtle or absurd humor?',
        ],
        quickChips: ['Dry humor', 'Fast meme cut', 'POV joke'],
    },
    news_update: {
        label: 'News Update',
        family: 'editorial',
        planningLens: 'Keep claims factual, dated, and neutrally framed.',
        requiredFields: ['topic', 'sources', 'timeframe'],
        defaultQuestions: [
            'What exact news topic should be covered?',
            'Which sources should we rely on?',
            'What date/time window should we include?',
            'Should tone be neutral or opinionated?',
        ],
        quickChips: ['Neutral brief', 'Breaking recap', 'Industry update'],
    },
    educational_tutorial: {
        label: 'Educational Tutorial',
        family: 'informative',
        planningLens: 'Sequence concept explanation from beginner-friendly steps.',
        requiredFields: ['topic', 'learner_level', 'learning_goal'],
        defaultQuestions: [
            'What topic should the tutorial teach?',
            'What is the learner level?',
            'What outcome should viewers achieve?',
            'What pacing style should it use?',
        ],
        quickChips: ['Beginner tutorial', 'Quick tips', 'Step-by-step'],
    },
    cinematic_story: {
        label: 'Cinematic Story',
        family: 'creative',
        planningLens: 'Use visual storytelling arcs with mood, movement, and emotional progression.',
        requiredFields: ['premise', 'tone', 'setting'],
        defaultQuestions: [
            'What is the core story premise?',
            'What mood should it evoke?',
            'Where does it take place?',
            'Should ending feel open or resolved?',
        ],
        quickChips: ['Moody cinematic', 'Epic drama', 'Warm indie'],
    },
    documentary: {
        label: 'Documentary Style',
        family: 'informative',
        planningLens: 'Blend realism, context, and restrained storytelling.',
        requiredFields: ['subject', 'angle', 'tone'],
        defaultQuestions: [
            'What documentary subject are we covering?',
            'What narrative angle should we take?',
            'What tone should it have?',
            'Any archival/reference visuals required?',
        ],
        quickChips: ['Investigative', 'Human profile', 'Historical lens'],
    },
    music_visualizer: {
        label: 'Music Visualizer',
        family: 'entertainment',
        planningLens: 'Align visual rhythm and transitions with musical beats.',
        requiredFields: ['music_mood', 'visual_style', 'tempo'],
        defaultQuestions: [
            'What mood or genre should visuals match?',
            'What visual style do you want?',
            'What tempo/intensity should pacing follow?',
            'Do you want lyric-style overlays?',
        ],
        quickChips: ['Neon pulse', 'Abstract flow', 'Cinematic beat'],
    },
    gaming_hype: {
        label: 'Gaming Hype',
        family: 'entertainment',
        planningLens: 'Emphasize momentum, reveal moments, and call-to-action energy.',
        requiredFields: ['game_or_theme', 'audience', 'cta'],
        defaultQuestions: [
            'What game or gaming theme is this for?',
            'Who is the target player audience?',
            'What hype moments should be featured?',
            'What CTA should it end with?',
        ],
        quickChips: ['Launch teaser', 'Patch update', 'Tournament hype'],
    },
    travel_highlight: {
        label: 'Travel Highlight',
        family: 'lifestyle',
        planningLens: 'Show destination atmosphere, movement, and key experiences.',
        requiredFields: ['destination', 'travel_style', 'tone'],
        defaultQuestions: [
            'What destination should be featured?',
            'What travel style (luxury, backpacking, family)?',
            'What feeling should viewers get?',
            'Any specific landmarks to include?',
        ],
        quickChips: ['City guide', 'Luxury escape', 'Adventure trip'],
    },
    nonprofit_fundraising: {
        label: 'Fundraising / Nonprofit',
        family: 'impact',
        planningLens: 'Balance emotion with credibility and a direct support CTA.',
        requiredFields: ['cause', 'audience', 'cta'],
        defaultQuestions: [
            'What cause should this support?',
            'Who should this message reach?',
            'What action should people take?',
            'Any impact stats or proof points?',
        ],
        quickChips: ['Donation appeal', 'Impact story', 'Volunteer drive'],
    },
    podcast_clip: {
        label: 'Podcast Clip',
        family: 'content',
        planningLens: 'Highlight one key insight with strong hook and clean pacing.',
        requiredFields: ['topic', 'hook', 'audience'],
        defaultQuestions: [
            'What key podcast insight should this clip focus on?',
            'What opening hook should it use?',
            'Who is the intended audience?',
            'Should style be serious or casual?',
        ],
        quickChips: ['Thought leadership', 'Controversial take', 'Quick insights'],
    },
    internal_announcement: {
        label: 'Internal Announcement',
        family: 'institutional',
        planningLens: 'Be concise, clear, and employee-friendly.',
        requiredFields: ['announcement_topic', 'audience', 'required_action'],
        defaultQuestions: [
            'What internal update should be announced?',
            'Who is the internal audience?',
            'What action is expected after viewing?',
            'Should tone be formal or casual?',
        ],
        quickChips: ['Policy update', 'Team update', 'Ops alert'],
    },
    public_service_announcement: {
        label: 'Public Service',
        family: 'impact',
        planningLens: 'Prioritize clarity, trust, and practical audience action.',
        requiredFields: ['issue', 'target_public', 'action'],
        defaultQuestions: [
            'What public issue should be addressed?',
            'Who is the target public audience?',
            'What behavior/action should change?',
            'Any required wording from authorities?',
        ],
        quickChips: ['Safety notice', 'Health notice', 'Community alert'],
    },
    healthcare_communication: {
        label: 'Healthcare Communication',
        family: 'informative',
        planningLens: 'Keep language responsible, clear, and easy for patient/public understanding.',
        requiredFields: ['topic', 'audience', 'required_disclaimer'],
        defaultQuestions: [
            'What healthcare topic should be covered?',
            'Who is the audience (patients, clinicians, public)?',
            'Any required disclaimer or compliance copy?',
            'What action should viewers take next?',
        ],
        quickChips: ['Patient education', 'Clinic update', 'Wellness PSA'],
    },
    financial_services: {
        label: 'Financial Services',
        family: 'commercial',
        planningLens: 'Balance trust, clarity, and compliance with concrete customer value.',
        requiredFields: ['offer', 'target_customer', 'risk_disclaimer'],
        defaultQuestions: [
            'What financial product or service is promoted?',
            'Who is the intended customer profile?',
            'Any mandatory risk/compliance disclosure?',
            'What CTA should conclude the video?',
        ],
        quickChips: ['Banking offer', 'Insurance explainer', 'Investment awareness'],
    },
    sports_highlight: {
        label: 'Sports Highlight',
        family: 'entertainment',
        planningLens: 'Emphasize energy, pacing, and key action moments.',
        requiredFields: ['sport', 'highlight_angle', 'audience'],
        defaultQuestions: [
            'Which sport or league is this about?',
            'What highlight angle should lead?',
            'Who is the target audience?',
            'Should this feel epic, documentary, or social-first?',
        ],
        quickChips: ['Game recap', 'Athlete profile', 'Hype reel'],
    },
    legal_explainer: {
        label: 'Legal Explainer',
        family: 'institutional',
        planningLens: 'Communicate clearly without overstating claims or legal certainty.',
        requiredFields: ['legal_topic', 'jurisdiction', 'disclaimer'],
        defaultQuestions: [
            'What legal topic is being explained?',
            'Which jurisdiction does this apply to?',
            'What disclaimer must be shown?',
            'Should tone be formal or plain-language?',
        ],
        quickChips: ['Policy explainer', 'Compliance update', 'Rights overview'],
    },
    restaurant_hospitality: {
        label: 'Restaurant / Hospitality',
        family: 'commercial',
        planningLens: 'Show atmosphere, signature offerings, and booking/conversion CTA.',
        requiredFields: ['venue_type', 'audience', 'cta'],
        defaultQuestions: [
            'What venue should be showcased?',
            'Who is the target guest?',
            'What key food, drink, or experience should lead?',
            'What booking/order CTA should close?',
        ],
        quickChips: ['Restaurant promo', 'Hotel spot', 'Seasonal menu'],
    },
    automotive_showcase: {
        label: 'Automotive Showcase',
        family: 'commercial',
        planningLens: 'Highlight design, performance cues, and brand positioning.',
        requiredFields: ['vehicle_type', 'key_feature', 'audience'],
        defaultQuestions: [
            'What vehicle should be featured?',
            'Which feature matters most (design, speed, range)?',
            'Who is the target audience?',
            'What CTA should this end with?',
        ],
        quickChips: ['Launch reveal', 'Dealer promo', 'Feature spotlight'],
    },
    fashion_beauty: {
        label: 'Fashion / Beauty',
        family: 'commercial',
        planningLens: 'Prioritize style direction, product focus, and aspirational mood.',
        requiredFields: ['product_or_line', 'audience', 'style_direction'],
        defaultQuestions: [
            'What product or collection should be featured?',
            'Who is the intended audience?',
            'What visual style should define the piece?',
            'Any brand palette or lookbook references?',
        ],
        quickChips: ['Editorial style', 'UGC beauty', 'Runway mood'],
    },
    ugc_creator: {
        label: 'UGC Creator Style',
        family: 'content',
        planningLens: 'Keep authentic tone, fast pacing, and creator-native delivery.',
        requiredFields: ['product', 'creator_persona', 'platform'],
        defaultQuestions: [
            'What is the product/topic for the creator clip?',
            'What creator persona should it emulate?',
            'Which platform is this made for?',
            'Should style be scripted or candid?',
        ],
        quickChips: ['TikTok UGC', 'Creator review', 'Unboxing'],
    },
    crisis_response: {
        label: 'Crisis Response',
        family: 'institutional',
        planningLens: 'Keep facts precise, tone calm, and actions explicit.',
        requiredFields: ['situation', 'audience', 'official_action'],
        defaultQuestions: [
            'What situation is being addressed?',
            'Who needs this update immediately?',
            'What official action should be communicated?',
            'Any approved wording from leadership/comms?',
        ],
        quickChips: ['Service outage update', 'Incident statement', 'Rapid response'],
    },
    product_support: {
        label: 'Product Support',
        family: 'informative',
        planningLens: 'Resolve user confusion quickly with step-by-step clarity.',
        requiredFields: ['problem', 'steps', 'target_user'],
        defaultQuestions: [
            'What issue should this support video solve?',
            'Who is the target user segment?',
            'What step-by-step flow should be shown?',
            'What support CTA should be included?',
        ],
        quickChips: ['How-to fix', 'Onboarding help', 'Feature walkthrough'],
    },
    other: {
        label: 'General',
        family: 'general',
        planningLens: 'Clarify objective, audience, style, and outcome before generating.',
        requiredFields: ['objective', 'audience', 'tone'],
        defaultQuestions: [
            'What outcome should this video achieve?',
            'Who should it speak to?',
            'What style/tone should it have?',
            'Any must-include visual references?',
        ],
        quickChips: ['Product showcase', 'Story style', 'Just generate'],
    },
};

const ALL_USE_CASES = Object.keys(USE_CASE_PROFILES);

const normalizeUseCase = (value = '') => {
    const normalized = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (USE_CASE_PROFILES[normalized]) return normalized;
    if (normalized.includes('market') || normalized.includes('ad')) return 'performance_ads';
    if (normalized.includes('promo')) return 'promotional_offer';
    if (normalized.includes('business')) return 'product_marketing';
    if (normalized.includes('news')) return 'news_update';
    if (normalized.includes('meme')) return 'meme_trend';
    if (normalized.includes('travel')) return 'travel_highlight';
    if (normalized.includes('educat')) return 'educational_tutorial';
    if (normalized.includes('podcast')) return 'podcast_clip';
    if (normalized.includes('health')) return 'healthcare_communication';
    if (normalized.includes('finance') || normalized.includes('bank') || normalized.includes('insurance')) return 'financial_services';
    if (normalized.includes('sport')) return 'sports_highlight';
    if (normalized.includes('legal')) return 'legal_explainer';
    if (normalized.includes('restaurant') || normalized.includes('hotel') || normalized.includes('hospitality')) return 'restaurant_hospitality';
    if (normalized.includes('auto') || normalized.includes('car')) return 'automotive_showcase';
    if (normalized.includes('fashion') || normalized.includes('beauty')) return 'fashion_beauty';
    if (normalized.includes('ugc') || normalized.includes('creator')) return 'ugc_creator';
    if (normalized.includes('crisis')) return 'crisis_response';
    if (normalized.includes('support') || normalized.includes('help')) return 'product_support';
    return 'other';
};

const compactChipText = (value = '') =>
    String(value || '')
        .trim()
        .split(/\s+/)
        .slice(0, 6)
        .join(' ');

const dedupeList = (values = [], max = 4) => {
    const seen = new Set();
    const result = [];
    for (const raw of values) {
        const value = String(raw || '').trim();
        if (!value) continue;
        const key = value.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(value);
        if (result.length >= max) break;
    }
    return result;
};

const getUseCaseProfile = (useCase = 'other') =>
    USE_CASE_PROFILES[normalizeUseCase(useCase)] || USE_CASE_PROFILES.other;

const shouldUseBusinessIntroTemplate = ({
    useCase = '',
    intentFamily = '',
    prompt = '',
    userResponse = '',
    intentHint = '',
}) => {
    const normalizedUseCase = normalizeUseCase(useCase);
    const normalizedIntentFamily = String(intentFamily || '').trim().toLowerCase();
    const combinedText = `${prompt || ''}\n${userResponse || ''}\n${intentHint || ''}`.toLowerCase();
    if (normalizedUseCase === 'financial_services') return true;
    if (normalizedIntentFamily === 'commercial' && combinedText.includes('business')) return true;
    return BUSINESS_TEMPLATE_TRIGGER_PATTERN.test(combinedText);
};

const MAX_CLARIFICATION_QUESTIONS_QUICK = 2;
const MAX_CLARIFICATION_QUESTIONS_PRO = 3;
const MAX_CLARIFICATION_TURNS_QUICK = 1;
const MAX_CLARIFICATION_TURNS_PRO = 2;
const COMPETITOR_REQUEST_PATTERN = /\b(competitor|competitive|alternatives?|vs\.?|versus|benchmark|market leaders?)\b/i;
const AD_LIBRARY_DOMAIN_HINTS = new Set([
    'facebook.com',
    'adstransparency.google.com',
]);
const COMPETITOR_SEARCH_USE_CASES = new Set([
    'product_marketing',
    'performance_ads',
    'promotional_offer',
    'ecommerce_listing',
    'real_estate_listing',
    'app_saas_demo',
    'corporate_explainer',
    'testimonial_case_study',
    'financial_services',
    'restaurant_hospitality',
    'automotive_showcase',
    'fashion_beauty',
    'ugc_creator',
]);
const JUST_GENERATE_PATTERN = /\bjust\s+generate\b/i;

const isMetaAdLibraryUrl = (value = '') => {
    const url = String(value || '').toLowerCase();
    const domain = extractDomainFromUrl(url);
    if (domain !== 'facebook.com') return false;
    return url.includes('/ads/library');
};

const isGoogleAdsTransparencyUrl = (value = '') =>
    extractDomainFromUrl(value) === 'adstransparency.google.com';

const hasAdLibraryDomainHint = (value = '') =>
    AD_LIBRARY_DOMAIN_HINTS.has(extractDomainFromUrl(value));

const isAdLibraryUrl = (value = '') =>
    isMetaAdLibraryUrl(value) || isGoogleAdsTransparencyUrl(value);

const buildAdLibrarySearchQueries = (seedQuery = '') => {
    const normalized = String(seedQuery || '').trim();
    if (!normalized) return [];
    return [
        `site:facebook.com/ads/library ${normalized}`.trim(),
        `site:adstransparency.google.com ${normalized}`.trim(),
    ];
};

const MAX_AD_CARDS = 10;
const MAX_COLLECTION_ITEMS = 5;
const META_AD_LIBRARY_API_VERSION = String(process.env.META_AD_LIBRARY_API_VERSION || 'v22.0').trim() || 'v22.0';
const META_AD_LIBRARY_DEFAULT_COUNTRY = 'US';
const SERPAPI_DEFAULT_GOOGLE_ADS_REGION = String(process.env.SERPAPI_GOOGLE_ADS_REGION || '2840').trim() || '2840';
const COLLECTION_STYLE_HINTS = [
    { tag: 'cinematic', pattern: /\b(cinematic|film|movie|dramatic)\b/i },
    { tag: 'social', pattern: /\b(tiktok|reels|shorts|ugc|creator)\b/i },
    { tag: 'performance', pattern: /\b(conversion|offer|cta|sale|discount)\b/i },
    { tag: 'product', pattern: /\b(product|feature|launch|demo)\b/i },
    { tag: 'lifestyle', pattern: /\b(lifestyle|daily|home|travel|fashion|beauty)\b/i },
    { tag: 'corporate', pattern: /\b(corporate|b2b|enterprise|saas|professional)\b/i },
    { tag: 'minimal', pattern: /\b(minimal|clean|simple|modern)\b/i },
    { tag: 'premium', pattern: /\b(luxury|premium|high[-\s]?end)\b/i },
];

const toIsoDateOrEmpty = (value = '') => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString();
};

const parseMetaAdCountries = () => {
    const configured = String(process.env.META_AD_LIBRARY_COUNTRIES || '')
        .split(',')
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean);
    return configured.length > 0 ? configured : [META_AD_LIBRARY_DEFAULT_COUNTRY];
};

const toHttpsUrlOrEmpty = (value = '') => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    return `https://${raw.replace(/^\/+/, '')}`;
};

const normalizeAdCardRecord = (value = {}) => {
    const source = value && typeof value === 'object' ? value : {};
    const detailsUrl = String(source.detailsUrl || source.adSnapshotUrl || source.url || '').trim();
    const platformRaw = String(source.platform || '').trim().toLowerCase();
    const platform = platformRaw === 'meta' || platformRaw === 'google' ? platformRaw : (
        isMetaAdLibraryUrl(detailsUrl) ? 'meta' : isGoogleAdsTransparencyUrl(detailsUrl) ? 'google' : 'unknown'
    );
    const idSeed = `${platform}:${String(source.advertiserId || '').trim()}:${String(source.creativeId || '').trim()}:${detailsUrl}`;
    return {
        id: String(source.id || normalizeTextKey(idSeed)).slice(0, 180),
        platform,
        advertiser: String(source.advertiser || '').trim(),
        advertiserId: String(source.advertiserId || '').trim(),
        creativeId: String(source.creativeId || '').trim(),
        format: String(source.format || '').trim(),
        headline: String(source.headline || '').trim(),
        body: String(source.body || '').trim(),
        cta: String(source.cta || '').trim(),
        landingPageUrl: String(source.landingPageUrl || '').trim(),
        mediaUrl: String(source.mediaUrl || '').trim(),
        previewImageUrl: String(source.previewImageUrl || '').trim(),
        detailsUrl,
        firstShownAt: toIsoDateOrEmpty(source.firstShownAt || source.startDate || source.first_seen),
        lastShownAt: toIsoDateOrEmpty(source.lastShownAt || source.endDate || source.last_seen),
        region: String(source.region || '').trim(),
        source: String(source.source || '').trim() || 'unknown',
        confidence: Number.isFinite(Number(source.confidence))
            ? Math.max(0, Math.min(1, Number(source.confidence)))
            : null,
    };
};

const dedupeAdCards = (cards = [], max = MAX_AD_CARDS) => {
    const map = new Map();
    const sorted = Array.isArray(cards)
        ? cards
            .map((item) => normalizeAdCardRecord(item))
            .filter((item) => item.detailsUrl || item.creativeId || item.id)
            .sort((a, b) => {
                const aConfidence = Number(a.confidence || 0);
                const bConfidence = Number(b.confidence || 0);
                return bConfidence - aConfidence;
            })
        : [];
    for (const card of sorted) {
        const key = String(card.detailsUrl || `${card.platform}:${card.advertiserId}:${card.creativeId}` || card.id).trim();
        if (!key || map.has(key)) continue;
        map.set(key, card);
        if (map.size >= max) break;
    }
    return Array.from(map.values());
};

const extractAdLibraryIdsFromUrl = (value = '') => {
    const url = String(value || '').trim();
    if (!url) return { advertiserId: '', creativeId: '' };
    try {
        const parsed = new URL(url);
        if (extractDomainFromUrl(url) === 'adstransparency.google.com') {
            const segments = parsed.pathname.split('/').filter(Boolean);
            const advertiserIndex = segments.findIndex((part) => part.toLowerCase() === 'advertiser');
            const creativeIndex = segments.findIndex((part) => part.toLowerCase() === 'creative');
            return {
                advertiserId: advertiserIndex >= 0 ? decodeURIComponent(segments[advertiserIndex + 1] || '') : '',
                creativeId: creativeIndex >= 0 ? decodeURIComponent(segments[creativeIndex + 1] || '') : '',
            };
        }
        if (extractDomainFromUrl(url) === 'facebook.com') {
            return {
                advertiserId: parsed.searchParams.get('view_all_page_id') || parsed.searchParams.get('id') || '',
                creativeId: parsed.searchParams.get('ad_id') || '',
            };
        }
    } catch {
        // Ignore parse failures and return empty IDs.
    }
    return { advertiserId: '', creativeId: '' };
};

const extractHtmlMetaTag = (html = '', property = '') => {
    const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
        new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i'),
        new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["'][^>]*>`, 'i'),
        new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'i'),
        new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${escaped}["'][^>]*>`, 'i'),
    ];
    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1]) return stripHtmlTags(match[1]).trim();
    }
    return '';
};

const extractTitleFromHtml = (html = '') => {
    const match = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return match?.[1] ? stripHtmlTags(match[1]).trim() : '';
};

const fetchUrlMetadata = async (url = '') => {
    const normalized = String(url || '').trim();
    if (!normalized) return {};
    try {
        const response = await fetch(normalized, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; Veo3Gen/1.0)',
            },
        });
        if (!response.ok) return {};
        const html = await response.text();
        return {
            title: extractTitleFromHtml(html),
            description: extractHtmlMetaTag(html, 'og:description') || extractHtmlMetaTag(html, 'description'),
            image: extractHtmlMetaTag(html, 'og:image'),
        };
    } catch {
        return {};
    }
};

const resolveGoogleAdsRegionCode = () => {
    const configuredRegion = String(process.env.GOOGLE_ADS_TRANSPARENCY_REGION || '').trim().toUpperCase();
    if (configuredRegion === 'US') return SERPAPI_DEFAULT_GOOGLE_ADS_REGION;
    if (!configuredRegion) return SERPAPI_DEFAULT_GOOGLE_ADS_REGION;
    return SERPAPI_DEFAULT_GOOGLE_ADS_REGION;
};

const ingestMetaAdCards = async ({ enabled = false, seedQuery = '', limit = MAX_AD_CARDS }) => {
    if (!enabled) return [];
    const query = String(seedQuery || '').trim();
    const accessToken = String(process.env.META_AD_LIBRARY_ACCESS_TOKEN || '').trim();
    if (!query || !accessToken) return [];
    const countries = parseMetaAdCountries();
    const endpoint = `https://graph.facebook.com/${META_AD_LIBRARY_API_VERSION}/ads_archive`;
    const fields = [
        'id',
        'ad_snapshot_url',
        'ad_creation_time',
        'ad_delivery_start_time',
        'ad_delivery_stop_time',
        'ad_creative_body',
        'ad_creative_link_caption',
        'ad_creative_link_description',
        'ad_creative_link_title',
        'ad_creative_link_url',
        'page_id',
        'page_name',
        'publisher_platforms',
    ].join(',');
    try {
        const params = new URLSearchParams({
            access_token: accessToken,
            ad_type: 'ALL',
            search_terms: query,
            ad_reached_countries: JSON.stringify(countries),
            fields,
            limit: String(Math.max(1, Math.min(20, Number(limit || MAX_AD_CARDS)))),
        });
        const response = await fetch(`${endpoint}?${params.toString()}`);
        if (!response.ok) {
            const text = await response.text();
            console.warn('[Agent] Meta ad ingestion failed:', text.slice(0, 240));
            return [];
        }
        const payload = await response.json();
        const rows = Array.isArray(payload?.data) ? payload.data : [];
        return rows.map((row) => normalizeAdCardRecord({
            id: `meta:${row.id || ''}`,
            platform: 'meta',
            advertiser: row.page_name || '',
            advertiserId: row.page_id || '',
            creativeId: row.id || '',
            format: Array.isArray(row.publisher_platforms) ? row.publisher_platforms.join(', ') : '',
            headline: row.ad_creative_link_title || '',
            body: row.ad_creative_body || row.ad_creative_link_description || '',
            cta: '',
            landingPageUrl: row.ad_creative_link_url || '',
            mediaUrl: '',
            previewImageUrl: '',
            detailsUrl: row.ad_snapshot_url || '',
            firstShownAt: row.ad_delivery_start_time || row.ad_creation_time || '',
            lastShownAt: row.ad_delivery_stop_time || '',
            region: countries.join(','),
            source: 'meta_ads_archive_api',
            confidence: 0.92,
        }));
    } catch (error) {
        console.warn('[Agent] Meta ad ingestion exception:', error instanceof Error ? error.message : String(error));
        return [];
    }
};

const ingestGoogleAdsTransparencyCards = async ({ enabled = false, seedQuery = '', limit = MAX_AD_CARDS }) => {
    if (!enabled) return [];
    const query = String(seedQuery || '').trim();
    const serpApiKey = String(process.env.SERPAPI_API_KEY || '').trim();
    if (!query || !serpApiKey) return [];
    const region = resolveGoogleAdsRegionCode();
    try {
        const params = new URLSearchParams({
            engine: 'google_ads_transparency_center',
            api_key: serpApiKey,
            text: query,
            region,
            num: String(Math.max(1, Math.min(20, Number(limit || MAX_AD_CARDS)))),
        });
        const response = await fetch(`https://serpapi.com/search.json?${params.toString()}`);
        if (!response.ok) {
            const text = await response.text();
            console.warn('[Agent] Google ad ingestion failed:', text.slice(0, 240));
            return [];
        }
        const payload = await response.json();
        const rows = Array.isArray(payload?.ad_creatives) ? payload.ad_creatives : [];
        return rows.map((row) => {
            const targetDomain = String(row.target_domain || '').trim();
            return normalizeAdCardRecord({
                id: `google:${row.advertiser_id || ''}:${row.ad_id || row.creative_id || ''}`,
                platform: 'google',
                advertiser: row.advertiser_name || '',
                advertiserId: row.advertiser_id || '',
                creativeId: row.ad_id || row.creative_id || '',
                format: row.ad_format || row.ad_type || '',
                headline: row.title || '',
                body: row.description || '',
                cta: row.cta || '',
                landingPageUrl: toHttpsUrlOrEmpty(targetDomain),
                mediaUrl: row.media_url || '',
                previewImageUrl: row.image || row.thumbnail || '',
                detailsUrl: row.details_link || row.link || '',
                firstShownAt: row.first_shown || row.start_date || '',
                lastShownAt: row.last_shown || row.end_date || '',
                region: String(row.region || '').trim() || 'US',
                source: 'serpapi_google_ads_transparency',
                confidence: 0.88,
            });
        });
    } catch (error) {
        console.warn('[Agent] Google ad ingestion exception:', error instanceof Error ? error.message : String(error));
        return [];
    }
};

const ingestAdCardsFromGroundingSources = async ({ enabled = false, groundingSources = [], limit = MAX_AD_CARDS }) => {
    if (!enabled) return [];
    const candidates = (Array.isArray(groundingSources) ? groundingSources : [])
        .filter((source) => source && typeof source.url === 'string' && source.url.trim() && isAdLibraryUrl(source.url))
        .slice(0, Math.max(1, Math.min(12, Number(limit || MAX_AD_CARDS))));
    if (candidates.length === 0) return [];
    const cards = [];
    for (const source of candidates) {
        const url = String(source.url || '').trim();
        const ids = extractAdLibraryIdsFromUrl(url);
        const meta = await fetchUrlMetadata(url);
        const platform = isMetaAdLibraryUrl(url) ? 'meta' : isGoogleAdsTransparencyUrl(url) ? 'google' : 'unknown';
        cards.push(normalizeAdCardRecord({
            id: `${platform}:${ids.advertiserId}:${ids.creativeId}:${normalizeTextKey(url)}`,
            platform,
            advertiser: source.title || '',
            advertiserId: ids.advertiserId,
            creativeId: ids.creativeId,
            format: '',
            headline: meta.title || source.title || '',
            body: meta.description || source.snippet || '',
            cta: '',
            landingPageUrl: '',
            mediaUrl: '',
            previewImageUrl: meta.image || '',
            detailsUrl: url,
            firstShownAt: '',
            lastShownAt: '',
            region: '',
            source: 'ad_library_source_enrichment',
            confidence: 0.58,
        }));
    }
    return cards;
};

const collectAdCreativeCards = async ({ enabled = false, seedQuery = '', adLibrarySources = [], limit = MAX_AD_CARDS }) => {
    if (!enabled) return [];
    const query = String(seedQuery || '').trim();
    const [metaCards, googleCards, fallbackCards] = await Promise.all([
        ingestMetaAdCards({ enabled, seedQuery: query, limit }),
        ingestGoogleAdsTransparencyCards({ enabled, seedQuery: query, limit }),
        ingestAdCardsFromGroundingSources({ enabled, groundingSources: adLibrarySources, limit }),
    ]);
    return dedupeAdCards(
        []
            .concat(Array.isArray(metaCards) ? metaCards : [])
            .concat(Array.isArray(googleCards) ? googleCards : [])
            .concat(Array.isArray(fallbackCards) ? fallbackCards : []),
        limit
    );
};

const normalizeAgentMode = (value = '') => (String(value || '').trim().toLowerCase() === 'pro' ? 'pro' : 'quick');

const countAgentPlanTurns = (value = '') =>
    (String(value || '').match(/\[agent_plan\]/gi) || []).length;

const shouldRunCompetitorSearch = ({
    isProAgent = false,
    useCase = 'other',
    prompt = '',
    userResponse = '',
    explicitRequest = false,
}) => {
    if (explicitRequest) return true;
    const combined = `${prompt || ''}\n${userResponse || ''}`.trim();
    if (COMPETITOR_REQUEST_PATTERN.test(combined)) return true;
    if (!isProAgent) return false;
    return COMPETITOR_SEARCH_USE_CASES.has(normalizeUseCase(useCase));
};

const buildCompetitorSearchQuery = ({
    baseQuery = '',
    prompt = '',
    userResponse = '',
    useCase = 'other',
}) => {
    const seed = String(baseQuery || prompt || userResponse || '').trim();
    if (!seed) return '';
    const normalizedUseCase = normalizeUseCase(useCase);
    const suffixByUseCase = {
        app_saas_demo: 'top alternatives competitors pricing comparison',
        performance_ads: 'best competitor ads examples benchmark',
        product_marketing: 'top competitors market positioning comparison',
        ecommerce_listing: 'top competing products alternatives comparison',
        real_estate_listing: 'competing listings market comparison',
        financial_services: 'top competitors offerings comparison',
    };
    const suffix = suffixByUseCase[normalizedUseCase] || 'top competitors alternatives comparison';
    return `${seed} ${suffix}`.trim().slice(0, 180);
};

const mergeGroundingSummaries = ({
    primary = {},
    competitor = {},
    adLibrary = {},
}) => {
    const mergedByUrl = new Map();
    const allRawSources = []
        .concat(Array.isArray(primary.allSources) ? primary.allSources : [])
        .concat(Array.isArray(competitor.allSources) ? competitor.allSources : [])
        .concat(Array.isArray(adLibrary.allSources) ? adLibrary.allSources : []);
    for (const raw of allRawSources) {
        const url = String(raw?.url || '').trim();
        if (!url || mergedByUrl.has(url)) continue;
        mergedByUrl.set(url, raw);
    }
    const mergedSources = Array.from(mergedByUrl.values());
    const summary = summarizeGroundingResults(mergedSources);
    return {
        ...summary,
        contextBlock: buildGroundingContext(summary.trustedSources),
        query: [String(primary.query || '').trim(), String(competitor.query || '').trim(), String(adLibrary.query || '').trim()]
            .filter(Boolean)
            .join(' | '),
        primaryQuery: String(primary.query || '').trim(),
        competitorQuery: String(competitor.query || '').trim(),
        adLibraryQuery: String(adLibrary.query || '').trim(),
        competitorSources: Array.isArray(competitor.trustedSources) ? competitor.trustedSources : [],
        adLibrarySources: Array.isArray(adLibrary.trustedSources) ? adLibrary.trustedSources : [],
    };
};

const inferCollectionStyleTags = (value = '') => {
    const text = String(value || '');
    if (!text.trim()) return [];
    const tags = [];
    for (const hint of COLLECTION_STYLE_HINTS) {
        if (!hint?.tag || !hint?.pattern) continue;
        if (hint.pattern.test(text)) tags.push(hint.tag);
    }
    return dedupeList(tags, 4);
};

const buildCollectionReason = (source = {}) => {
    const trust = String(source?.trust || 'unknown');
    const domain = String(source?.domain || '');
    const snippet = String(source?.snippet || '').trim();
    const trustLabel = trust === 'high'
        ? 'high-trust'
        : trust === 'medium'
            ? 'credible'
            : trust === 'low'
                ? 'low-trust'
                : 'unknown-trust';
    if (snippet) {
        const excerpt = snippet.length > 110 ? `${snippet.slice(0, 107)}...` : snippet;
        return `${trustLabel} source from ${domain || 'unknown domain'}: ${excerpt}`;
    }
    return `${trustLabel} source from ${domain || 'unknown domain'} with relevant ad direction.`;
};

const buildReferenceCollection = ({
    grounding = {},
    useCase = 'other',
    prompt = '',
    maxItems = MAX_COLLECTION_ITEMS,
}) => {
    const trusted = Array.isArray(grounding?.trustedSources) ? grounding.trustedSources : [];
    if (trusted.length === 0) return [];
    const ranked = [...trusted]
        .sort((a, b) => Number(b?.qualityScore || 0) - Number(a?.qualityScore || 0))
        .slice(0, Math.max(1, Math.min(8, Number(maxItems || MAX_COLLECTION_ITEMS))));
    return ranked.map((item, index) => {
        const sourceText = `${item?.title || ''} ${item?.snippet || ''} ${prompt || ''} ${useCase || ''}`;
        return {
            rank: index + 1,
            title: String(item?.title || '').trim(),
            url: String(item?.url || '').trim(),
            domain: String(item?.domain || '').trim(),
            reason: buildCollectionReason(item),
            style_tags: inferCollectionStyleTags(sourceText),
            previewImageUrl: String(item?.previewImageUrl || item?.image || '').trim(),
            imageGcsUri: String(item?.imageGcsUri || '').trim(),
            imageMimeType: String(item?.imageMimeType || '').trim(),
            imageSource: String(item?.imageSource || '').trim(),
        };
    });
};

const normalizeWorkflowCollectionItems = (items = []) => {
    if (!Array.isArray(items)) return [];
    const normalized = [];
    const seenKeys = new Set();
    for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const title = String(raw.title || '').trim();
        const url = String(raw.url || '').trim();
        const domain = String(raw.domain || '').trim();
        const reason = String(raw.reason || '').trim();
        const previewImageUrl = String(raw.previewImageUrl || raw.imageUrl || '').trim();
        const imageGcsUri = String(raw.imageGcsUri || '').trim();
        const imageMimeType = String(raw.imageMimeType || '').trim();
        const imageSource = String(raw.imageSource || '').trim();
        if (!title && !url) continue;
        const key = `${url.toLowerCase()}|${title.toLowerCase()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        normalized.push({
            rank: normalized.length + 1,
            title: title || 'Reference',
            url,
            domain,
            reason: reason || 'Workflow-provided reference scaffold.',
            style_tags: dedupeList(
                Array.isArray(raw.style_tags) ? raw.style_tags.map((item) => String(item || '').trim()) : [],
                4
            ),
            previewImageUrl,
            imageGcsUri,
            imageMimeType,
            imageSource,
        });
        if (normalized.length >= MAX_COLLECTION_ITEMS) break;
    }
    return normalized;
};

const mergeCollectionItems = ({
    workflowItems = [],
    groundedItems = [],
    maxItems = MAX_COLLECTION_ITEMS,
}) => {
    const normalizedWorkflow = normalizeWorkflowCollectionItems(workflowItems);
    const normalizedGrounded = Array.isArray(groundedItems) ? groundedItems : [];
    const merged = [];
    const seenKeys = new Set();
    for (const item of normalizedWorkflow.concat(normalizedGrounded)) {
        const title = String(item?.title || '').trim();
        const url = String(item?.url || '').trim();
        const key = `${url.toLowerCase()}|${title.toLowerCase()}`;
        if (!title && !url) continue;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        merged.push({
            rank: merged.length + 1,
            title: title || 'Reference',
            url,
            domain: String(item?.domain || '').trim(),
            reason: String(item?.reason || '').trim() || 'Reference source used for creative grounding.',
            style_tags: dedupeList(
                Array.isArray(item?.style_tags) ? item.style_tags.map((tag) => String(tag || '').trim()) : [],
                4
            ),
            previewImageUrl: String(item?.previewImageUrl || item?.imageUrl || '').trim(),
            imageGcsUri: String(item?.imageGcsUri || '').trim(),
            imageMimeType: String(item?.imageMimeType || '').trim(),
            imageSource: String(item?.imageSource || '').trim(),
        });
        if (merged.length >= Math.max(1, Number(maxItems || MAX_COLLECTION_ITEMS))) break;
    }
    return merged;
};

const buildCollectionContext = (items = []) =>
    (Array.isArray(items) ? items : [])
        .slice(0, MAX_COLLECTION_ITEMS)
        .map((item, index) => {
            const tags = Array.isArray(item?.style_tags) ? item.style_tags.join(', ') : '';
            return `${index + 1}. ${item?.title || 'Untitled'}\nURL: ${item?.url || ''}\nWhy: ${item?.reason || ''}${tags ? `\nStyle tags: ${tags}` : ''}`;
        })
        .join('\n\n');

const buildAdCardContext = (cards = []) =>
    (Array.isArray(cards) ? cards : [])
        .slice(0, MAX_AD_CARDS)
        .map((card, index) => {
            const details = [
                `Platform: ${card?.platform || 'unknown'}`,
                `Advertiser: ${card?.advertiser || 'unknown'}`,
                card?.headline ? `Headline: ${card.headline}` : '',
                card?.body ? `Body: ${card.body}` : '',
                card?.cta ? `CTA: ${card.cta}` : '',
                card?.detailsUrl ? `Details URL: ${card.detailsUrl}` : '',
            ].filter(Boolean).join('\n');
            return `${index + 1}.\n${details}`;
        })
        .join('\n\n');

const extractQuestionCandidatesFromText = (value = '') => {
    const lines = String(value || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    const candidates = [];
    for (const line of lines) {
        const compact = line
            .replace(/^\[[a-z_]+\]\s*/i, '')
            .replace(/^[-*•]\s+/, '')
            .replace(/^\*\*Question\*\*:\s*/i, '')
            .trim();
        if (!compact) continue;
        const parts = compact.split(/\s+-\s+/).map((item) => item.trim()).filter(Boolean);
        for (const part of parts) {
            const isQuestionLike =
                part.includes('?') ||
                /^(what|who|where|when|why|how|which|can|could|would|should)\b/i.test(part);
            if (!isQuestionLike) continue;
            if (part.length < 8 || part.length > 140) continue;
            candidates.push(part.replace(/^[*-]\s*/, '').trim());
        }
    }
    return dedupeList(candidates, 32);
};

const buildRecentQuestionKeySet = (...texts) => {
    const keys = new Set();
    for (const text of texts) {
        const candidates = extractQuestionCandidatesFromText(text);
        for (const candidate of candidates) {
            const key = normalizeTextKey(candidate);
            if (key) keys.add(key);
        }
    }
    return keys;
};

const buildMissingFieldQuestion = (field = '') => {
    const normalized = String(field || '').trim().toLowerCase();
    if (!normalized) return '';
    if (normalized.includes('audience')) return 'Who is the target audience?';
    if (normalized.includes('cta') || normalized.includes('call_to_action')) return 'What call to action should this end with?';
    if (normalized.includes('tone') || normalized.includes('style')) return 'What tone or style should this have?';
    if (normalized.includes('offer')) return 'What offer should we highlight?';
    if (normalized.includes('benefit')) return 'What core benefit should stand out?';
    if (normalized.includes('platform')) return 'Which platform is this for?';
    if (normalized.includes('deadline') || normalized.includes('date')) return 'Is there a deadline or launch date to mention?';
    if (normalized.includes('location')) return 'Which location should be featured?';
    const fieldLabel = normalized.replace(/_/g, ' ');
    return `Can you specify ${fieldLabel}?`;
};

const selectNonRepeatedQuestions = ({
    candidates = [],
    recentQuestionKeys = new Set(),
    max = MAX_CLARIFICATION_QUESTIONS_QUICK,
}) => {
    const selected = [];
    const workingSeen = new Set(Array.from(recentQuestionKeys || []));
    for (const raw of candidates) {
        const value = String(raw || '').trim();
        if (!value) continue;
        const key = normalizeTextKey(value);
        if (!key || workingSeen.has(key)) continue;
        workingSeen.add(key);
        selected.push(value);
        if (selected.length >= max) break;
    }
    return selected;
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
            intentHint: z.string().optional(),
            agentMode: z.string().optional(),
            competitorSearch: z.boolean().optional(),
            competitorQuery: z.string().optional(),
            referenceImageUri: z.string().optional(),
            referenceImageMimeType: z.string().optional(),
            workflowProfile: z.string().optional(),
            workflowContext: z.string().optional(),
            workflowCollectionItems: z.array(
                z.object({
                    rank: z.number().optional(),
                    title: z.string().optional(),
                    url: z.string().optional(),
                    domain: z.string().optional(),
                    reason: z.string().optional(),
                    style_tags: z.array(z.string()).optional(),
                    previewImageUrl: z.string().optional(),
                    imageGcsUri: z.string().optional(),
                    imageMimeType: z.string().optional(),
                    imageSource: z.string().optional(),
                })
            ).optional(),
            autoReferenceFrameConsent: z.boolean().optional(),
            model: z.string().optional(),
            ratio: z.string().optional(),
            durationSeconds: z.number().optional(),
            resolution: z.string().optional(),
            promptEnhancement: z.boolean().optional(),
            watermark: z.boolean().optional(),
            voiceStyle: z.string().optional(),
            outputStorageUri: z.string().optional(),
            projectId: z.string().optional(),
            location: z.string().optional(),
            veoModelId: z.string().optional(),
        }),
        outputSchema: z.object({
            // Polymorphic output: could be a plan (text) or a video (uri)
            type: z.enum(['plan', 'answer', 'preview', 'video']),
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
                build_process: z.array(z.string()).optional(),
                question: z.string().optional(),
                question_items: z.array(z.string()).optional(),
                chips: z.array(z.string()).optional(),
                research_note: z.string().optional(),
                grounding_used: z.boolean().optional(),
                grounding_query: z.string().optional(),
                grounding_competitor_query: z.string().optional(),
                grounding_ad_library_query: z.string().optional(),
                grounding_sources: z.array(z.string()).optional(),
                grounding_competitor_sources: z.array(z.string()).optional(),
                grounding_ad_library_sources: z.array(z.string()).optional(),
                grounding_ad_cards: z.array(
                    z.object({
                        id: z.string(),
                        platform: z.string(),
                        advertiser: z.string(),
                        advertiserId: z.string(),
                        creativeId: z.string(),
                        format: z.string(),
                        headline: z.string(),
                        body: z.string(),
                        cta: z.string(),
                        landingPageUrl: z.string(),
                        mediaUrl: z.string(),
                        previewImageUrl: z.string(),
                        detailsUrl: z.string(),
                        firstShownAt: z.string(),
                        lastShownAt: z.string(),
                        region: z.string(),
                        source: z.string(),
                        confidence: z.number().nullable().optional(),
                    })
                ).optional(),
                grounding_blocked_sources: z.array(z.string()).optional(),
                grounding_quality_score: z.number().optional(),
                grounding_confidence: z.number().optional(),
                grounding_unique_domains: z.number().optional(),
                grounding_min_domains_met: z.boolean().optional(),
                grounding_source_details: z.array(
                    z.object({
                        url: z.string(),
                        domain: z.string(),
                        trust: z.string(),
                        quality_score: z.number(),
                    })
                ).optional(),
                collection_items: z.array(
                    z.object({
                        rank: z.number(),
                        title: z.string(),
                        url: z.string(),
                        domain: z.string(),
                        reason: z.string(),
                        style_tags: z.array(z.string()).optional(),
                        previewImageUrl: z.string().optional(),
                        imageGcsUri: z.string().optional(),
                        imageMimeType: z.string().optional(),
                        imageSource: z.string().optional(),
                    })
                ).optional(),
                clarification_confidence: z.number().optional(),
                use_case: z.string().optional(),
                intent_family: z.string().optional(),
                missing_fields: z.array(z.string()).optional(),
                research_mode: z.string().optional(),
                voice_style: z.string().optional(),
                agent_mode: z.string().optional(),
                workflow_profile: z.string().optional(),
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
            intentHint = '',
            agentMode = 'quick',
            competitorSearch = false,
            competitorQuery = '',
            referenceImageUri = '',
            referenceImageMimeType = '',
            workflowProfile = '',
            workflowContext = '',
            workflowCollectionItems = [],
            autoReferenceFrameConsent = false,
            model,
            ratio = '16:9',
            durationSeconds = 4,
            resolution = '1080p',
            promptEnhancement = false,
            voiceStyle = 'studio',
            outputStorageUri,
            projectId,
            location,
            veoModelId,
        } = input;
        const rawIntentHint = String(intentHint || '').trim().toLowerCase();
        const disableResearch = rawIntentHint === NO_RESEARCH_FAST_MODE;
        const resolvedAgentMode = normalizeAgentMode(agentMode);
        const isProAgent = resolvedAgentMode === 'pro';
        const workflowProfileNormalized = String(workflowProfile || '').trim().toLowerCase();
        const isDundasWorkflow =
            workflowProfileNormalized === 'dundas_life' ||
            DUNDAS_WORKFLOW_PATTERN.test(`${prompt || ''}\n${userResponse || ''}\n${previousPlan || ''}\n${workflowContext || ''}`);
        const workflowCollectionScaffold = normalizeWorkflowCollectionItems(workflowCollectionItems);
        const maxClarificationQuestionsBase = isProAgent ? MAX_CLARIFICATION_QUESTIONS_PRO : MAX_CLARIFICATION_QUESTIONS_QUICK;
        const maxClarificationQuestions = isDundasWorkflow
            ? Math.min(2, maxClarificationQuestionsBase)
            : maxClarificationQuestionsBase;
        const maxClarificationTurns = isProAgent ? MAX_CLARIFICATION_TURNS_PRO : MAX_CLARIFICATION_TURNS_QUICK;
        const explicitCompetitorSearchRequest = Boolean(competitorSearch) || Boolean(String(competitorQuery || '').trim());
        const forcedIntentHint =
            rawIntentHint && rawIntentHint !== 'auto' && rawIntentHint !== NO_RESEARCH_FAST_MODE
                ? normalizeUseCase(rawIntentHint)
                : '';
        const workflowForcedUseCase = isDundasWorkflow ? 'financial_services' : '';
        // Keep voiceover quality consistent across runs.
        const selectedVoiceStyle = 'studio';
        const workflowContextBlock = String(workflowContext || '').trim();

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

        const collectGrounding = async ({ enabled = false, searchQuery = '' }) => {
            const normalizedQuery = String(searchQuery || '').trim();
            const empty = {
                allSources: [],
                trustedSources: [],
                blockedSources: [],
                uniqueTrustedDomains: 0,
                minimumDomainsMet: false,
                overallQualityScore: 0,
                confidence: 0,
                groundedUsed: false,
                contextBlock: '',
                query: normalizedQuery,
            };
            if (!enabled || !normalizedQuery) return empty;
            const rawResults = await groundedSearch(normalizedQuery, 6);
            const summary = summarizeGroundingResults(rawResults);
            if (summary.allSources.length > 0) {
                console.log(
                    `[Agent] Grounded research collected (${summary.allSources.length} sources, ${summary.uniqueTrustedDomains} trusted domains).`
                );
            }
            return {
                ...summary,
                contextBlock: buildGroundingContext(summary.trustedSources),
                query: normalizedQuery,
            };
        };

        const collectGroundingWithCompetitors = async ({
            enabled = false,
            primaryQuery = '',
            includeCompetitorScan = false,
            competitorQueryText = '',
            includeAdLibrary = false,
            adLibrarySeedQuery = '',
        }) => {
            const primary = await collectGrounding({
                enabled,
                searchQuery: primaryQuery,
            });
            const emptySummary = {
                allSources: [],
                trustedSources: [],
                blockedSources: [],
                uniqueTrustedDomains: 0,
                minimumDomainsMet: false,
                overallQualityScore: 0,
                confidence: 0,
                groundedUsed: false,
                contextBlock: '',
                query: '',
            };
            const resolvedCompetitorQuery = String(competitorQueryText || '').trim();
            const competitor = (enabled && includeCompetitorScan && resolvedCompetitorQuery)
                ? await collectGrounding({
                    enabled,
                    searchQuery: resolvedCompetitorQuery,
                })
                : emptySummary;
            const resolvedAdLibrarySeed = String(adLibrarySeedQuery || resolvedCompetitorQuery || primaryQuery || '').trim();
            const adLibrary = (enabled && includeAdLibrary && resolvedAdLibrarySeed)
                ? await collectAdLibraryGrounding({
                    enabled,
                    seedQuery: resolvedAdLibrarySeed,
                })
                : emptySummary;
            const merged = mergeGroundingSummaries({
                primary,
                competitor,
                adLibrary,
            });
            const adCards = (enabled && includeAdLibrary && resolvedAdLibrarySeed)
                ? await collectAdCreativeCards({
                    enabled: true,
                    seedQuery: resolvedAdLibrarySeed,
                    adLibrarySources: Array.isArray(adLibrary.trustedSources) ? adLibrary.trustedSources : [],
                    limit: MAX_AD_CARDS,
                })
                : [];
            return {
                groundingSummary: merged,
                competitorQueryResolved: resolvedCompetitorQuery,
                competitorSourceUrls: (Array.isArray(merged.competitorSources) ? merged.competitorSources : [])
                    .map((item) => item?.url)
                    .filter(Boolean),
                adLibraryQueryResolved: String(merged.adLibraryQuery || ''),
                adLibrarySourceUrls: (Array.isArray(merged.adLibrarySources) ? merged.adLibrarySources : [])
                    .map((item) => item?.url)
                    .filter(Boolean),
                adCards: Array.isArray(adCards) ? adCards : [],
            };
        };

        const buildResearchNote = ({
            grounding,
            fastMode = false,
            fallback = '',
            competitorQueryText = '',
            includeCompetitorScan = false,
            adLibraryQueryText = '',
            includeAdLibrary = false,
            adLibrarySourceCount = 0,
            adCardCount = 0,
        }) => {
            if (fastMode) return 'Research skipped (fast mode).';
            if (!grounding || !Array.isArray(grounding.allSources) || grounding.allSources.length === 0) return '';
            const competitorSuffix = includeCompetitorScan && competitorQueryText
                ? ' Competitor scan included.'
                : '';
            const adLibrarySuffix = includeAdLibrary && adLibraryQueryText
                ? adLibrarySourceCount > 0
                    ? ` Ad library sources included (${adLibrarySourceCount}).`
                    : ' Ad library search included.'
                : '';
            const adCardSuffix = includeAdLibrary && adCardCount > 0
                ? ` Ingested ${adCardCount} ad creatives.`
                : '';
            if (grounding.groundedUsed) {
                return `${String(fallback || `Used ${grounding.trustedSources.length} grounded sources.`).trim()}${competitorSuffix}${adLibrarySuffix}${adCardSuffix}`.trim();
            }
            if (grounding.trustedSources.length > 0 && !grounding.minimumDomainsMet) {
                return `Found trusted sources, but need at least 2 unique domains before marking grounded.${competitorSuffix}${adLibrarySuffix}${adCardSuffix}`.trim();
            }
            if (grounding.blockedSources.length > 0 && grounding.trustedSources.length === 0) {
                return `Only low-trust sources were found, so grounding was not applied.${competitorSuffix}${adLibrarySuffix}${adCardSuffix}`.trim();
            }
            return '';
        };

        const buildGroundingMetadata = ({
            grounding,
            clarificationConfidence = null,
            researchNote = '',
            researchMode = 'standard',
            competitorQueryText = '',
            competitorSourceUrls = [],
            adLibraryQueryText = '',
            adLibrarySourceUrls = [],
            adCards = [],
            collectionItems = [],
            agentModeValue = 'quick',
        }) => {
            const summary = grounding || {};
            const sourceDetails = Array.isArray(summary.allSources)
                ? summary.allSources
                    .slice(0, 6)
                    .map((item) => ({
                        url: item.url,
                        domain: item.domain || '',
                        trust: item.trust || 'unknown',
                        quality_score: Number(item.qualityScore || 0),
                    }))
                : [];
            return {
                research_note: researchNote || '',
                grounding_used: Boolean(summary.groundedUsed),
                grounding_query: String(summary.query || ''),
                grounding_competitor_query: String(competitorQueryText || ''),
                grounding_ad_library_query: String(adLibraryQueryText || ''),
                grounding_sources: (Array.isArray(summary.trustedSources) ? summary.trustedSources : [])
                    .map((item) => item.url)
                    .slice(0, 6),
                grounding_competitor_sources: (Array.isArray(competitorSourceUrls) ? competitorSourceUrls : [])
                    .map((item) => String(item || '').trim())
                    .filter(Boolean)
                    .slice(0, 6),
                grounding_ad_library_sources: (Array.isArray(adLibrarySourceUrls) ? adLibrarySourceUrls : [])
                    .map((item) => String(item || '').trim())
                    .filter(Boolean)
                    .slice(0, 8),
                grounding_ad_cards: dedupeAdCards(Array.isArray(adCards) ? adCards : [], MAX_AD_CARDS),
                grounding_blocked_sources: (Array.isArray(summary.blockedSources) ? summary.blockedSources : [])
                    .map((item) => item.url)
                    .slice(0, 6),
                grounding_quality_score: Number(summary.overallQualityScore || 0),
                grounding_confidence: Number(summary.confidence || 0),
                grounding_unique_domains: Number(summary.uniqueTrustedDomains || 0),
                grounding_min_domains_met: Boolean(summary.minimumDomainsMet),
                grounding_source_details: sourceDetails,
                collection_items: (Array.isArray(collectionItems) ? collectionItems : []).slice(0, MAX_COLLECTION_ITEMS),
                clarification_confidence:
                    typeof clarificationConfidence === 'number' ? Number(clarificationConfidence) : undefined,
                research_mode: researchMode,
                agent_mode: normalizeAgentMode(agentModeValue),
                workflow_profile: isDundasWorkflow ? 'dundas_life' : 'standard',
            };
        };

        const determineResponseRoute = async ({ currentInput = '' }) => {
            const inputText = String(currentInput || '').trim();
            if (!inputText) {
                return { route: 'generate', reason: 'empty_input' };
            }
            if (JUST_GENERATE_PATTERN.test(inputText)) {
                return { route: 'generate', reason: 'explicit_generate' };
            }

            const forcedGenerationByMode = Boolean(forcedIntentHint && forcedIntentHint !== 'other');
            const likelyVideoIntent =
                forcedGenerationByMode ||
                hasVideoCreationIntent(inputText) ||
                (!userResponse && (isGenericVideoRequest(prompt) || hasVideoCreationIntent(prompt)));
            if (!looksLikeQuestion(inputText) || likelyVideoIntent) {
                return { route: 'generate', reason: likelyVideoIntent ? 'video_intent' : 'not_question' };
            }

            try {
                const routeResponse = await safeGenerate({
                    prompt: `Decide whether this user input should be answered directly or routed into video-generation planning.

Return strict JSON only:
{
  "route": "answer|generate",
  "confidence": 0.0,
  "reason": "short reason"
}

Rules:
- "answer": user asks an informational/how-to/explanation question.
- "generate": user asks to create, revise, or render a video output now.
- If uncertain, prefer "answer".

Original prompt: "${prompt}"
User response: "${userResponse || ''}"
Current input: "${inputText}"
Prior plan/context: "${previousPlan || ''}"
Workflow context:
${workflowContextBlock || 'None'}`,
                    preferredModel: 'intent',
                });
                const parsed = JSON.parse((routeResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
                const route = String(parsed.route || '').trim().toLowerCase();
                const confidence = Number(parsed.confidence || 0);
                if (route === 'answer' && confidence >= 0.45) {
                    return { route: 'answer', reason: String(parsed.reason || 'direct_answer_route') };
                }
                return { route: 'generate', reason: String(parsed.reason || 'generation_route') };
            } catch {
                return { route: 'answer', reason: 'route_fallback_to_answer' };
            }
        };

        const generateDirectAnswer = async ({ questionText = '' }) => {
            const response = await safeGenerate({
                prompt: `You are a practical assistant inside a video creation app.

Answer the user's question directly first.
Keep it concise and actionable.
If assumptions are needed, state them briefly.
If the user can continue with generation, end with one short next step.

Original prompt: "${prompt}"
User reply: "${userResponse || ''}"
Current question: "${questionText}"
Prior plan/context: "${previousPlan || ''}"
Conversation memory:
${memoryContext || 'None'}
Skill guidance:
${skillContext || 'None'}
Workflow context:
${workflowContextBlock || 'None'}`,
                preferredModel: 'analysis',
            });
            return String(response.text || '').trim();
        };

        const routeInput = String(userResponse || prompt || '').trim();
        const routeDecision = await determineResponseRoute({ currentInput: routeInput });
        if (routeDecision.route === 'answer') {
            const answerText = await generateDirectAnswer({ questionText: routeInput });
            const answerChips = dedupeList(
                (userResponse || previousPlan)
                    ? ['Just generate', 'Add one detail', 'Ask another question']
                    : ['Create a product ad', 'Create a meme short', 'Just generate'],
                3
            );
            return {
                type: 'answer',
                content: answerText || 'I can help with that. Tell me what outcome you want and I will adapt the plan.',
                metadata: {
                    thinking_line: 'Answered directly with best assumptions.',
                    chips: answerChips,
                    agent_mode: resolvedAgentMode,
                    workflow_profile: isDundasWorkflow ? 'dundas_life' : 'standard',
                },
            };
        }
        const researchModeBase = disableResearch ? 'fast_no_research' : (isProAgent ? 'pro' : 'standard');

        // --- PHASE 1: PLANNING & CLARIFICATION (First Turn) ---
        // If we don't have a userResponse yet, we need to plan.
        if (!userResponse) {
            const classificationResponse = await safeGenerate({
                prompt: `Classify this request into one best-fit video use case.

Allowed use_case values:
${ALL_USE_CASES.join(', ')}

Request: "${prompt}"
Prior Conversation Context:
${memoryContext || 'None'}
Skill Guidance:
${skillContext || 'None'}
Workflow context:
${workflowContextBlock || 'None'}
User mode hint:
${intentHint || 'auto'}

Return strict JSON only:
{
  "use_case": "one of allowed values",
  "intent_family": "commercial|creative|editorial|informative|entertainment|institutional|impact|content|general",
  "confidence": 0.0,
  "need_grounding": true|false,
  "search_query": "short optional query",
  "missing_fields": ["field1","field2","field3"]
}

Rules:
- If uncertain, choose "other" and confidence below 0.6.
- Use grounding for unknown brands, specific organizations, or current-events topics.
- missing_fields should be concrete requirement names.`,
                preferredModel: 'intent',
            });

            let parsedClassification = {};
            try {
                parsedClassification = JSON.parse((classificationResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
            } catch {
                parsedClassification = {};
            }

            const useCase = workflowForcedUseCase || forcedIntentHint || normalizeUseCase(parsedClassification.use_case);
            const profile = getUseCaseProfile(useCase);
            const intentFamily = String(parsedClassification.intent_family || profile.family || 'general').trim().toLowerCase();
            const missingFields = dedupeList(
                Array.isArray(parsedClassification.missing_fields) ? parsedClassification.missing_fields : [],
                6
            );
            const confidence = Number(parsedClassification.confidence || 0);

            const fallbackGroundingCases = new Set([
                'news_update',
                'brand_story',
                'product_marketing',
                'performance_ads',
                'real_estate_listing',
                'corporate_explainer',
                'public_service_announcement',
            ]);
            const modelRequestedGrounding = Boolean(parsedClassification.need_grounding);
            const fallbackGrounding = fallbackGroundingCases.has(useCase) && (confidence < 0.8 || missingFields.length > 0);
            const forceGrounding = shouldForceGrounding({ prompt, userResponse: '', previousPlan: '' });
            const needGrounding = !disableResearch && (modelRequestedGrounding || fallbackGrounding || forceGrounding);
            const searchQuery = String(parsedClassification.search_query || prompt).trim();
            const includeCompetitorScan = shouldRunCompetitorSearch({
                isProAgent,
                useCase,
                prompt,
                userResponse: '',
                explicitRequest: explicitCompetitorSearchRequest,
            });
            const competitorQueryText = includeCompetitorScan
                ? String(competitorQuery || '').trim() || buildCompetitorSearchQuery({
                    baseQuery: searchQuery,
                    prompt,
                    useCase,
                })
                : '';
            const shouldRunGrounding = needGrounding || (!disableResearch && includeCompetitorScan);
            const planningGrounding = await collectGroundingWithCompetitors({
                enabled: shouldRunGrounding,
                primaryQuery: searchQuery,
                includeCompetitorScan,
                competitorQueryText,
                includeAdLibrary: includeCompetitorScan,
                adLibrarySeedQuery: competitorQueryText || searchQuery,
            });
            const groundingSummary = planningGrounding.groundingSummary;
            const competitorQueryResolved = planningGrounding.competitorQueryResolved;
            const competitorSourceUrls = planningGrounding.competitorSourceUrls;
            const adLibraryQueryResolved = planningGrounding.adLibraryQueryResolved;
            const adLibrarySourceUrls = planningGrounding.adLibrarySourceUrls;
            const adCards = Array.isArray(planningGrounding.adCards) ? planningGrounding.adCards : [];
            const groundedCollectionItems = buildReferenceCollection({
                grounding: groundingSummary,
                useCase,
                prompt,
                maxItems: MAX_COLLECTION_ITEMS,
            });
            const collectionItems = isDundasWorkflow
                ? workflowCollectionScaffold.slice(0, MAX_COLLECTION_ITEMS)
                : mergeCollectionItems({
                    workflowItems: workflowCollectionScaffold,
                    groundedItems: groundedCollectionItems,
                    maxItems: MAX_COLLECTION_ITEMS,
                });
            const collectionContext = buildCollectionContext(collectionItems);
            const adCardContext = buildAdCardContext(adCards);
            const groundingContext = groundingSummary.contextBlock;
            const researchMode = disableResearch
                ? 'fast_no_research'
                : isDundasWorkflow
                    ? 'dundas_pro_workflow'
                    : includeCompetitorScan
                        ? 'pro_competitor_grounded'
                        : researchModeBase;

            const researchResponse = await safeGenerate({
                prompt: `You are a senior creative strategist.

Use case: ${profile.label}
Use case lens: ${profile.planningLens}
Intent family: ${intentFamily}
User request: "${prompt}"
Conversation memory:
${memoryContext || 'None'}
Skill guidance:
${skillContext || 'None'}
Workflow context:
${workflowContextBlock || 'None'}
User mode hint:
${intentHint || 'auto'}
Grounded sources:
${groundingContext || 'None'}
Collection shortlist:
${collectionContext || 'None'}
Ad creative cards:
${adCardContext || 'None'}

Give exactly 3 concise bullets:
1) Messaging strategy
2) Visual strategy
3) Pacing/editing strategy
Keep each bullet under 18 words.`,
                preferredModel: 'analysis',
            });
            const researchInsights = String(researchResponse.text || '').trim();
            console.log(`[Agent] Research insights generated for ${useCase}.`);

            const planResponse = await safeGenerate({
                prompt: `You are a Creative Director preparing a clarification-first plan.

Use case: ${profile.label}
Use case lens: ${profile.planningLens}
Required fields for this mode: ${profile.requiredFields.join(', ')}
Current missing fields: ${missingFields.join(', ') || 'none'}
Intent family: ${intentFamily}
User request: "${prompt}"
Memory context:
${memoryContext || 'None'}
Skill guidance:
${skillContext || 'None'}
Workflow context:
${workflowContextBlock || 'None'}
User mode hint:
${intentHint || 'auto'}
Grounded sources:
${groundingContext || 'None'}
Collection shortlist:
${collectionContext || 'None'}
Ad creative cards:
${adCardContext || 'None'}
Research insights:
${researchInsights || 'None'}

Return strict JSON only:
{
  "thinking_line": "short status line under 12 words",
  "plan": "2 concise sentences",
  "build_process": ["phase 1", "phase 2", "phase 3"],
  "question": "short lead-in line for questions",
  "question_items": ["question 1", "question 2", "question 3"],
  "chips": ["short option A", "short option B", "Just generate"],
  "research_note": "short sentence if grounded sources used, otherwise empty",
  "missing_fields": ["field1","field2"]
}

Constraints:
- ${isDundasWorkflow ? '1-2' : isProAgent ? '1-3' : '1-2'} question_items.
- If pro mode, include 3-4 concise build_process phases.
- Keep question_items concrete and under 14 words.
- Align questions to required fields and current missing fields.
- chips should be short (max 6 words each).`,
                preferredModel: 'analysis',
            });

            let parsedPlan = {};
            try {
                parsedPlan = JSON.parse((planResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
            } catch {
                parsedPlan = {};
            }

            const thinkingLine = String(parsedPlan.thinking_line || `Preparing ${profile.label} direction.`).slice(0, 120);
            const concisePlan = String(parsedPlan.plan || '').trim() || `I will shape this as a ${profile.label} concept with clear output goals.`;
            let conciseQuestion = String(parsedPlan.question || '').trim() || 'Please confirm these details so I can generate accurately:';
            const buildProcessFallback = isDundasWorkflow
                ? [
                    'Phase 1: Search Reddit, Google, and Pinterest for realistic POV references.',
                    'Phase 2: Generate a Nano Banana first-frame match in a natural setting.',
                    'Phase 3: Build Dundas script, shot plan, and final Veo prompt.',
                    'Phase 4: Render, review, and polish final output.',
                ]
                : [
                    'Phase 1: Clarify goals, audience, and success criteria.',
                    'Phase 2: Curate references and competitor signals.',
                    'Phase 3: Build creative direction, shot plan, and prompt stack.',
                    'Phase 4: Generate, review outputs, and iterate final polish.',
                ];
            const buildProcess = (isProAgent || isDundasWorkflow)
                ? dedupeList(
                    (Array.isArray(parsedPlan.build_process) ? parsedPlan.build_process : []).concat(buildProcessFallback),
                    5
                )
                : [];
            const planMissingFields = dedupeList(
                Array.isArray(parsedPlan.missing_fields) ? parsedPlan.missing_fields : [],
                6
            );
            const combinedMissingFields = dedupeList([...missingFields, ...planMissingFields], 8);
            const recentQuestionKeys = buildRecentQuestionKeySet(memoryContext);
            const missingFieldQuestions = combinedMissingFields
                .map((field) => buildMissingFieldQuestion(field))
                .filter(Boolean);
            const questionCandidates = dedupeList(
                (Array.isArray(parsedPlan.question_items) ? parsedPlan.question_items : [])
                    .concat(missingFieldQuestions)
                    .concat(profile.defaultQuestions || []),
                10
            );
            let questionItems = selectNonRepeatedQuestions({
                candidates: questionCandidates,
                recentQuestionKeys,
                max: maxClarificationQuestions,
            });
            if (questionItems.length === 0) {
                questionItems = selectNonRepeatedQuestions({
                    candidates: dedupeList(missingFieldQuestions.concat(profile.defaultQuestions || []), 8),
                    recentQuestionKeys: new Set(),
                    max: maxClarificationQuestions,
                });
            }
            const rawChips = Array.isArray(parsedPlan.chips) ? parsedPlan.chips : [];
            let chips = dedupeList(
                rawChips
                    .map((c) => compactChipText(c))
                    .concat(profile.quickChips || [])
                    .concat(isProAgent ? ['Search competitors'] : [])
                    .concat('Just generate'),
                isProAgent ? 4 : 3
            );
            if (isDundasWorkflow) {
                conciseQuestion = 'Quick confirm and I will render Dundas creative:';
                questionItems = selectNonRepeatedQuestions({
                    candidates: dedupeList(
                        questionItems.concat([
                            'Who is the exact viewer persona for this Dundas story?',
                            'Any mandatory compliance line or CTA to include?',
                        ]),
                        8
                    ),
                    recentQuestionKeys,
                    max: Math.min(2, maxClarificationQuestions),
                });
                if (questionItems.length === 0) {
                    questionItems = ['Who is the exact viewer persona for this Dundas story?'];
                }
                chips = dedupeList(
                    rawChips
                        .map((c) => compactChipText(c))
                        .concat(['Use Dundas defaults', 'Search competitors', 'Just generate']),
                    3
                );
            }
            const researchNote = buildResearchNote({
                grounding: groundingSummary,
                fastMode: disableResearch,
                fallback: parsedPlan.research_note,
                competitorQueryText: competitorQueryResolved,
                includeCompetitorScan,
                adLibraryQueryText: adLibraryQueryResolved,
                includeAdLibrary: includeCompetitorScan,
                adLibrarySourceCount: adLibrarySourceUrls.length,
                adCardCount: adCards.length,
            });

            if (isGenericVideoRequest(prompt) && !isDundasWorkflow) {
                conciseQuestion = 'Share one or two details, or I can generate now:';
                const genericQuestionCandidates = dedupeList(
                    [
                        'Do you want Nano Banana to create a first-frame image first?',
                        'If generated, should that image be the video reference frame?',
                    ].concat(missingFieldQuestions).concat([
                        'What type of video do you want?',
                        'Who is the target audience?',
                        'What tone should the video have?',
                        'What outcome should this drive?',
                    ]),
                    10
                );
                questionItems = selectNonRepeatedQuestions({
                    candidates: genericQuestionCandidates,
                    recentQuestionKeys,
                    max: maxClarificationQuestions,
                });
                if (questionItems.length === 0) {
                    questionItems = ['Do you want Nano Banana to create a first-frame image first?'];
                }
                chips = dedupeList(
                    rawChips
                        .map((c) => compactChipText(c))
                        .concat(['Use Nano Banana first frame', 'Skip first frame', 'Just generate']),
                    3
                );
            }

            const composedPlanText = [
                `**Plan**: ${concisePlan}`,
                (isProAgent || isDundasWorkflow) ? `**Build Process**:\n${buildProcess.map((item) => `- ${item}`).join('\n')}` : '',
                collectionItems.length > 0
                    ? `**Collection**:\n${collectionItems.map((item) => `- ${item.title} (${item.domain || 'source'})`).join('\n')}`
                    : '',
                `**Question**: ${conciseQuestion}\n${questionItems.map((item) => `- ${item}`).join('\n')}`,
                researchNote ? `**Research**: ${researchNote}` : '',
            ].filter(Boolean).join('\n\n');

            console.log(`[Agent] Plan generated (${useCase}): ${composedPlanText.substring(0, 64)}...`);

            return {
                type: 'plan',
                content: composedPlanText,
                metadata: {
                    enhanced_prompt: researchInsights,
                    thinking_line: thinkingLine,
                    plan: concisePlan,
                    build_process: buildProcess,
                    question: conciseQuestion,
                    question_items: questionItems,
                    chips,
                    ...buildGroundingMetadata({
                        grounding: groundingSummary,
                        researchNote,
                        researchMode,
                        competitorQueryText: competitorQueryResolved,
                        competitorSourceUrls,
                        adLibraryQueryText: adLibraryQueryResolved,
                        adLibrarySourceUrls,
                        adCards,
                        collectionItems,
                        agentModeValue: resolvedAgentMode,
                    }),
                    use_case: useCase,
                    intent_family: intentFamily,
                    missing_fields: combinedMissingFields,
                    voice_style: selectedVoiceStyle,
                    agent_mode: resolvedAgentMode,
                }
            };
        }

        // --- PHASE 2: EXECUTION (Second Turn) ---
        // We have the prompt, the previous plan (optional but good context), and the user's answer.

        const executionClassification = await safeGenerate({
            prompt: `Classify this generation request for execution.

Allowed use_case values:
${ALL_USE_CASES.join(', ')}

Original request: "${prompt}"
User reply: "${userResponse || ''}"
Prior plan/context: "${previousPlan || ''}"
Skill guidance:
${skillContext || 'None'}
Workflow context:
${workflowContextBlock || 'None'}

Return strict JSON only:
{
  "use_case": "one allowed value",
  "intent_family": "commercial|creative|editorial|informative|entertainment|institutional|impact|content|general",
  "confidence": 0.0,
  "need_grounding": true|false,
  "search_query": "short optional query",
  "missing_fields": ["field1","field2"]
}`,
            preferredModel: 'intent',
        });

        let executionRoute = {};
        try {
            executionRoute = JSON.parse((executionClassification.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
        } catch {
            executionRoute = {};
        }
        const executionUseCase = workflowForcedUseCase || forcedIntentHint || normalizeUseCase(executionRoute.use_case);
        const executionProfile = getUseCaseProfile(executionUseCase);
        const executionIntentFamily = String(executionRoute.intent_family || executionProfile.family || 'general')
            .trim()
            .toLowerCase();
        const executionConfidence = Number(executionRoute.confidence || 0);
        const executionMissingFields = dedupeList(
            Array.isArray(executionRoute.missing_fields) ? executionRoute.missing_fields : [],
            6
        );
        const executionFallbackGroundingCases = new Set([
            'news_update',
            'brand_story',
            'product_marketing',
            'performance_ads',
            'real_estate_listing',
            'corporate_explainer',
            'public_service_announcement',
        ]);
        const executionModelRequestedGrounding = Boolean(executionRoute.need_grounding);
        const executionFallbackGrounding =
            executionFallbackGroundingCases.has(executionUseCase) &&
            (executionConfidence < 0.8 || executionMissingFields.length > 0);
        const executionForceGrounding = shouldForceGrounding({ prompt, userResponse, previousPlan });
        const executionNeedGrounding =
            !disableResearch && (executionModelRequestedGrounding || executionFallbackGrounding || executionForceGrounding);
        const executionSearchQuery = String(executionRoute.search_query || prompt || userResponse || '').trim();
        const executionIncludeCompetitorScan = shouldRunCompetitorSearch({
            isProAgent,
            useCase: executionUseCase,
            prompt,
            userResponse,
            explicitRequest: explicitCompetitorSearchRequest,
        });
        const executionCompetitorQueryText = executionIncludeCompetitorScan
            ? String(competitorQuery || '').trim() || buildCompetitorSearchQuery({
                baseQuery: executionSearchQuery,
                prompt,
                userResponse,
                useCase: executionUseCase,
            })
            : '';
        const executionShouldRunGrounding = executionNeedGrounding || (!disableResearch && executionIncludeCompetitorScan);
        const executionGroundingResult = await collectGroundingWithCompetitors({
            enabled: executionShouldRunGrounding,
            primaryQuery: executionSearchQuery,
            includeCompetitorScan: executionIncludeCompetitorScan,
            competitorQueryText: executionCompetitorQueryText,
            includeAdLibrary: executionIncludeCompetitorScan,
            adLibrarySeedQuery: executionCompetitorQueryText || executionSearchQuery,
        });
        const executionGroundingSummary = executionGroundingResult.groundingSummary;
        const executionCompetitorQueryResolved = executionGroundingResult.competitorQueryResolved;
        const executionCompetitorSourceUrls = executionGroundingResult.competitorSourceUrls;
        const executionAdLibraryQueryResolved = executionGroundingResult.adLibraryQueryResolved;
        const executionAdLibrarySourceUrls = executionGroundingResult.adLibrarySourceUrls;
        const executionAdCards = Array.isArray(executionGroundingResult.adCards) ? executionGroundingResult.adCards : [];
        const executionGroundedCollectionItems = buildReferenceCollection({
            grounding: executionGroundingSummary,
            useCase: executionUseCase,
            prompt: `${prompt || ''}\n${userResponse || ''}`.trim(),
            maxItems: MAX_COLLECTION_ITEMS,
        });
        const executionCollectionItems = isDundasWorkflow
            ? workflowCollectionScaffold.slice(0, MAX_COLLECTION_ITEMS)
            : mergeCollectionItems({
                workflowItems: workflowCollectionScaffold,
                groundedItems: executionGroundedCollectionItems,
                maxItems: MAX_COLLECTION_ITEMS,
            });
        const executionCollectionContext = buildCollectionContext(executionCollectionItems);
        const executionAdCardContext = buildAdCardContext(executionAdCards);
        const executionGroundingContext = executionGroundingSummary.contextBlock;
        const executionResearchMode = disableResearch
            ? 'fast_no_research'
            : isDundasWorkflow
                ? 'dundas_pro_workflow'
                : executionIncludeCompetitorScan
                    ? 'pro_competitor_grounded'
                    : researchModeBase;
        const executionResearchNote = buildResearchNote({
            grounding: executionGroundingSummary,
            fastMode: disableResearch,
            competitorQueryText: executionCompetitorQueryResolved,
            includeCompetitorScan: executionIncludeCompetitorScan,
            adLibraryQueryText: executionAdLibraryQueryResolved,
            includeAdLibrary: executionIncludeCompetitorScan,
            adLibrarySourceCount: executionAdLibrarySourceUrls.length,
            adCardCount: executionAdCards.length,
        });
        const firstFramePreference = detectFirstFramePreference(userResponse || '');
        const shouldUseReferenceImage = Boolean(referenceImageUri) && firstFramePreference !== 'skip';
        const nanoFirstFrameContext = `${previousPlan || ''}\n${memoryContext || ''}\n${userResponse || ''}`;
        const hasWorkflowReferenceConsent = Boolean(autoReferenceFrameConsent) && isDundasWorkflow;
        const requiresReferenceConfirmation =
            Boolean(referenceImageUri) &&
            !hasWorkflowReferenceConsent &&
            (isGenericVideoRequest(prompt) ||
                NANO_BANANA_PATTERN.test(nanoFirstFrameContext) ||
                FIRST_FRAME_PATTERN.test(nanoFirstFrameContext));
        const hasReferenceConsent = hasWorkflowReferenceConsent || hasExplicitReferenceFrameConsent({
            userResponse,
            previousPlan,
            memoryContext,
        });

        if (
            requiresReferenceConfirmation &&
            !hasReferenceConsent &&
            firstFramePreference !== 'skip' &&
            !JUST_GENERATE_PATTERN.test(String(userResponse || ''))
        ) {
            return {
                type: 'plan',
                content: [
                    '**Plan**: I found a first-frame reference candidate and need your explicit confirmation before using it.',
                    '**Question**: Please confirm this choice:\n- Should I use the generated image as the first reference frame for this video?',
                ].join('\n\n'),
                metadata: {
                    thinking_line: 'Waiting for explicit first-frame confirmation.',
                    plan: 'Use the first-frame reference only after explicit user approval.',
                    question: 'Please confirm this choice:',
                    question_items: ['Should I use the generated image as the first reference frame for this video?'],
                    chips: ['Use as first frame', 'Skip first frame', 'Just generate'],
                    ...buildGroundingMetadata({
                        grounding: executionGroundingSummary,
                        researchNote: executionResearchNote,
                        researchMode: executionResearchMode,
                        competitorQueryText: executionCompetitorQueryResolved,
                        competitorSourceUrls: executionCompetitorSourceUrls,
                        adLibraryQueryText: executionAdLibraryQueryResolved,
                        adLibrarySourceUrls: executionAdLibrarySourceUrls,
                        adCards: executionAdCards,
                        collectionItems: executionCollectionItems,
                        agentModeValue: resolvedAgentMode,
                    }),
                    use_case: executionUseCase,
                    intent_family: executionIntentFamily,
                    voice_style: selectedVoiceStyle,
                    agent_mode: resolvedAgentMode,
                },
            };
        }

        const clarificationCheck = await safeGenerate({
            prompt: `You are validating whether we have enough details to generate a high-quality video without guessing.

Original request: "${prompt}"
User reply: "${userResponse || ''}"
Prior plan/context: "${previousPlan || ''}"
Use case: ${executionProfile.label}
Use case lens: ${executionProfile.planningLens}
Required fields: ${executionProfile.requiredFields.join(', ')}
Current missing fields: ${executionMissingFields.join(', ') || 'none'}
Workflow context:
${workflowContextBlock || 'None'}

Return strict JSON only:
{
  "need_clarification": true|false,
  "confidence": 0.0,
  "reason": "short reason",
  "question_lead": "short lead line",
  "question_items": ["question 1", "question 2", "question 3"],
  "chips": ["short option A", "short option B", "Just generate"],
  "missing_fields": ["field1","field2"]
}

Rules:
- If user reply is mostly another question, set need_clarification=true.
- If required fields are missing, set need_clarification=true.
- ${isProAgent ? 'Allow up to two clarification rounds before proceeding.' : 'Prefer one final clarification at most, then proceed with best assumptions.'}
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
        const clarificationMissingFields = dedupeList(
            Array.isArray(clarification.missing_fields) ? clarification.missing_fields : [],
            6
        );
        const hasPriorPlanContext = Boolean(String(previousPlan || '').trim());
        const priorClarificationTurns = countAgentPlanTurns(memoryContext);
        const reachedClarificationTurnLimit = priorClarificationTurns >= maxClarificationTurns;
        const shouldForceProceed =
            JUST_GENERATE_PATTERN.test(String(userResponse || '')) ||
            (!isProAgent && hasPriorPlanContext) ||
            reachedClarificationTurnLimit;
        const clarificationNeeded =
            Boolean(clarification.need_clarification) ||
            executionMissingFields.length > 0 ||
            clarificationMissingFields.length > 0;
        if (clarificationNeeded && !shouldForceProceed) {
            const questionLead = String(clarification.question_lead || 'Please confirm these details before I generate:').trim();
            const items = dedupeList(
                Array.isArray(clarification.question_items) ? clarification.question_items : [],
                6
            );
            const missingFieldQuestions = dedupeList(
                clarificationMissingFields
                    .concat(executionMissingFields)
                    .map((field) => buildMissingFieldQuestion(field))
                    .filter(Boolean),
                8
            );
            const recentQuestionKeys = buildRecentQuestionKeySet(memoryContext, previousPlan);
            const fallbackItems = selectNonRepeatedQuestions({
                candidates: dedupeList(
                    items
                        .concat(missingFieldQuestions)
                        .concat(executionProfile.defaultQuestions || []),
                    12
                ),
                recentQuestionKeys,
                max: maxClarificationQuestions,
            });
            const chips = [
                ...new Set(
                    (Array.isArray(clarification.chips) ? clarification.chips : [])
                        .map((item) => compactChipText(item))
                        .filter(Boolean)
                        .slice(0, 2)
                        .concat((executionProfile.quickChips || []).slice(0, 2))
                        .concat(isProAgent ? ['Search competitors'] : [])
                        .concat('Just generate')
                ),
            ];
            if (fallbackItems.length > 0) {
                return {
                    type: 'plan',
                    content: [
                        `**Plan**: I need a bit more context so this ${executionProfile.label.toLowerCase()} output is accurate and useful.`,
                        `**Question**: ${questionLead}\n${fallbackItems.map((item) => `- ${item}`).join('\n')}`,
                    ].join('\n\n'),
                    metadata: {
                        thinking_line: String(clarification.reason || 'Request needs more context.').slice(0, 120),
                        plan: `I need a bit more context so this ${executionProfile.label.toLowerCase()} output is accurate and useful.`,
                        question: questionLead,
                        question_items: fallbackItems,
                        chips,
                        ...buildGroundingMetadata({
                            grounding: executionGroundingSummary,
                            clarificationConfidence: Number(clarification.confidence || 0),
                            researchNote: executionResearchNote,
                            researchMode: executionResearchMode,
                            competitorQueryText: executionCompetitorQueryResolved,
                            competitorSourceUrls: executionCompetitorSourceUrls,
                            adLibraryQueryText: executionAdLibraryQueryResolved,
                            adLibrarySourceUrls: executionAdLibrarySourceUrls,
                            adCards: executionAdCards,
                            collectionItems: executionCollectionItems,
                            agentModeValue: resolvedAgentMode,
                        }),
                        use_case: executionUseCase,
                        intent_family: executionIntentFamily,
                        missing_fields: dedupeList([...executionMissingFields, ...clarificationMissingFields], 8),
                        voice_style: selectedVoiceStyle,
                        agent_mode: resolvedAgentMode,
                    },
                };
            }
            console.log('[Agent] Clarification skipped to avoid repeated question loop; proceeding with assumptions.');
        }

        // Step 4: Prompt Engineering (Merge all context)
        const normalizedDurationSeconds = Math.max(4, Math.min(30, Number(durationSeconds || 4)));
        const dialogueWordRange = getDialogueWordRangeForDuration(normalizedDurationSeconds);
        const shotBeatPlan = getShotBeatPlanForDuration(normalizedDurationSeconds);
        let smartCameraPlan = '';
        const cameraPlanStructureGuidance = shotBeatPlan.targetBeats <= 1
            ? '- Provide one complete beat that covers opening composition, subject action, and ending motion cue.'
            : shotBeatPlan.targetBeats === 2
                ? '- Beat 1 must establish the opening composition.\n- Beat 2 must land the ending action and motion cue.'
                : `- Beat 1 must establish the opening composition.\n- Beats 2-${shotBeatPlan.targetBeats - 1} should progress action and transitions.\n- Beat ${shotBeatPlan.targetBeats} must land the ending action and motion cue.`;
        const cameraPlanResponse = await safeGenerate({
            prompt: `You are a cinematographer planning a short AI video.

Original request: "${prompt}"
User refinement: "${userResponse || 'None'}"
Prior context: "${previousPlan || ''}"
Skill guidance: "${skillContext || 'None'}"
Workflow context: "${workflowContextBlock || 'None'}"
Grounded sources:
${executionGroundingContext || 'None'}
Collection shortlist:
${executionCollectionContext || 'None'}
Ad creative cards:
${executionAdCardContext || 'None'}
Use case: ${executionProfile.label}
Use case lens: ${executionProfile.planningLens}
Intent family: ${executionIntentFamily}
Target clip duration: ${normalizedDurationSeconds}s.

Return exactly ${shotBeatPlan.targetBeats} concise beats (numbered 1 to ${shotBeatPlan.targetBeats}).
- Each beat should map to approximately ${shotBeatPlan.avgSecondsPerBeat}s and stay within a 2-4 second visual beat rhythm.
${cameraPlanStructureGuidance}

Output plain text only.`,
            preferredModel: 'analysis',
        });
        smartCameraPlan = cameraPlanResponse.text.trim();

        const useBusinessIntroTemplate = shouldUseBusinessIntroTemplate({
            useCase: executionUseCase,
            intentFamily: executionIntentFamily,
            prompt,
            userResponse,
            intentHint,
        });
        const speechPreference = resolveSpeechPreference({ prompt, userResponse });
        const speechRequested = speechPreference === 'on';
        const speechSuppressed = speechPreference === 'off';
        const voiceStylePreset = getVoiceStylePreset(selectedVoiceStyle);
        const speechStyleGuidance = speechRequested
            ? `Speech is requested. Voice preset: ${voiceStylePreset.label}. ${voiceStylePreset.guidance} For ${normalizedDurationSeconds}s, target ${dialogueWordRange.min}-${dialogueWordRange.max} spoken words with natural micro-pauses. Keep audio studio-clean: one close speaker voice, low background noise, and no synthetic/robotic pacing. Avoid announcer delivery and over-enunciation.`
            : speechSuppressed
                ? 'Speech is explicitly disabled by the user. Do not include voiceover, narration, dialogue, or lip-synced talking.'
                : `Speech is not explicitly requested. Prefer visual storytelling with no narration or dialogue.`;
        const speechRuleLine = speechRequested
            ? `- If speech is included, keep it concise for duration (${normalizedDurationSeconds}s): ${dialogueWordRange.min}-${dialogueWordRange.max} words, natural and human in ${voiceStylePreset.label} style.`
            : '- Do not include spoken dialogue, voiceover, narration, or lip-synced talking.';
        const promptWordLimit = normalizedDurationSeconds <= 12
            ? 180
            : Math.min(320, 180 + Math.max(0, shotBeatPlan.targetBeats - 4) * 18);

        let finalPrompt = refinedPrompt;
        if (!finalPrompt && useBusinessIntroTemplate && speechRequested) {
            const businessTemplateResponse = await safeGenerate({
                prompt: `ROLE: UGC Video Prompt Builder (Business INTRO)

CONTEXT:
- This is a business-service video (not a physical product).
- Build only INTRO clip copy that creates curiosity.
- Infer brand/service details from user input; do not copy any fixed sample content.

REQUEST INPUTS:
- Original request: "${prompt}"
- User refinement: "${userResponse || 'None'}"
- Prior plan/context: "${previousPlan || 'None'}"
- Skill guidance: "${skillContext || 'None'}"
- Workflow context: "${workflowContextBlock || 'None'}"
- Grounded sources:
${executionGroundingContext || 'None'}
- Collection shortlist:
${executionCollectionContext || 'None'}
- Ad creative cards:
${executionAdCardContext || 'None'}

SCRIPT REQUIREMENTS:
- Target clip duration: ${normalizedDurationSeconds} seconds.
- Spoken dialogue must be ${dialogueWordRange.min}-${dialogueWordRange.max} words for this duration.
- Voice style preset: ${voiceStylePreset.label}. ${voiceStylePreset.guidance}
- Tone: mature, direct, conversational, slightly upbeat.
- Hook should create tension/curiosity/relatability.
- Do not resolve the story in this clip.
- No salesy language.
- Do not use voiceover-announcer style. It must sound like a real person talking naturally on camera.

BANNED WORDS/PHRASES:
${BUSINESS_BANNED_PHRASES.map((item) => `- ${item}`).join('\n')}

VISUAL REQUIREMENTS:
- Person speaks directly to camera.
- Casual home setting (couch, kitchen, home office).
- Phone-video vibe: handheld, natural light, slightly off-center framing.
- Include this exact direction:
"Character speaks at a natural, conversational pace with slight energy"
- Keep delivery human: short clauses, natural pauses, no robotic cadence.
- Avoid ellipses, filler utterances ("uh/um"), or awkward tag endings like "okay?".

OUTPUT (strict JSON only, no markdown):
{
  "video_prompt": "scene description with spoken dialogue in quotes, camera and setting details",
  "spoken_script": "exact spoken words only"
}`,
                preferredModel: 'analysis',
            });
            try {
                const payload = JSON.parse((businessTemplateResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
                const candidateVideoPrompt = String(payload.video_prompt || '').trim();
                const candidateSpokenScript = String(payload.spoken_script || '').trim();
                const spokenWordCount = countWords(candidateSpokenScript);
                const hasBannedPhrase = containsBannedBusinessPhrase(candidateSpokenScript);
                if (
                    candidateVideoPrompt &&
                    candidateSpokenScript &&
                    spokenWordCount >= dialogueWordRange.min &&
                    spokenWordCount <= dialogueWordRange.max &&
                    !hasBannedPhrase
                ) {
                    finalPrompt = [
                        candidateVideoPrompt,
                        `Spoken dialogue (exact): "${candidateSpokenScript}"`,
                    ].join('\n');
                }
            } catch {
                // Fall through to default prompt generation.
            }
        }
        if (!finalPrompt && useBusinessIntroTemplate && !speechRequested) {
            const businessVisualTemplateResponse = await safeGenerate({
                prompt: `ROLE: UGC Video Prompt Builder (Business INTRO, VISUAL-ONLY)

CONTEXT:
- This is a business-service video (not a physical product).
- Build only INTRO clip copy that creates curiosity.
- Infer brand/service details from user input; do not copy any fixed sample content.
- User did not ask for speech, so this clip must be visual-only.

REQUEST INPUTS:
- Original request: "${prompt}"
- User refinement: "${userResponse || 'None'}"
- Prior plan/context: "${previousPlan || 'None'}"
- Skill guidance: "${skillContext || 'None'}"
- Workflow context: "${workflowContextBlock || 'None'}"
- Grounded sources:
${executionGroundingContext || 'None'}
- Collection shortlist:
${executionCollectionContext || 'None'}
- Ad creative cards:
${executionAdCardContext || 'None'}

SCRIPT REQUIREMENTS:
- Target clip duration: ${normalizedDurationSeconds} seconds.
- No dialogue, no voiceover, no narration, no on-screen speaking.
- Use visual tension/curiosity/relatability only.
- Tone: mature, direct, visually clear.
- Do not resolve the story in this clip.
- No salesy language.

VISUAL REQUIREMENTS:
- Person can appear on camera but should not speak.
- Casual home setting (couch, kitchen, home office).
- Phone-video vibe: handheld, natural light, slightly off-center framing.

OUTPUT (strict JSON only, no markdown):
{
  "video_prompt": "scene description with camera and setting details, no spoken lines"
}`,
                preferredModel: 'analysis',
            });
            try {
                const payload = JSON.parse((businessVisualTemplateResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
                const candidateVideoPrompt = String(payload.video_prompt || '').trim();
                if (candidateVideoPrompt) {
                    finalPrompt = [
                        candidateVideoPrompt,
                        'No spoken dialogue or voiceover.',
                    ].join('\n');
                }
            } catch {
                // Fall through to default prompt generation.
            }
        }

        if (!finalPrompt) {
            const promptGenResponse = await safeGenerate({
                prompt: `You are an expert prompt engineer for Veo (Google's video generation model).
      
      Original Request: "${prompt}"
      User's Refinement/Answer: "${userResponse}"
      Context/Plan: "${previousPlan || ''}"
      Prior Conversation Context: "${memoryContext || 'None'}"
      Use Case: ${executionProfile.label}
      Use Case Lens: ${executionProfile.planningLens}
      Intent Family: ${executionIntentFamily}
      Required Focus Fields: ${executionProfile.requiredFields.join(', ')}
      Skill Guidance:
      ${skillContext || 'None'}
      Workflow Profile:
      ${isDundasWorkflow ? 'dundas_life' : 'standard'}
      Workflow Context:
      ${workflowContextBlock || 'None'}
      Grounded Sources:
      ${executionGroundingContext || 'None'}
      Collection Shortlist:
      ${executionCollectionContext || 'None'}
      Ad Creative Cards:
      ${executionAdCardContext || 'None'}
      Smart Camera Planner:
      ${smartCameraPlan || 'Use a clean cinematic progression'}
      Reference Image:
      ${shouldUseReferenceImage ? 'A first-frame reference image will be provided separately by the API.' : 'None.'}
      Audio Realism Guidance:
      ${speechStyleGuidance}
      Workflow-specific constraints:
      ${isDundasWorkflow
                        ? '- Use a believable human subject in a natural everyday setting. Keep POV and realism over glossy ad aesthetics.'
                        : '- No additional workflow constraints.'}
      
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
      - Shot List must contain exactly ${shotBeatPlan.targetBeats} beats in order, each one sentence.
      - Pace each beat as a 2-4 second shot.
      - For ${normalizedDurationSeconds}s total runtime, use ${shotBeatPlan.targetBeats} beats (~${shotBeatPlan.avgSecondsPerBeat}s per beat). Do not cram extra scenes.
      - Keep language concrete and visually testable.
      - Mention camera movement and lighting explicitly.
      ${speechRuleLine}
      - If speech is included, avoid robotic or voiceover-announcer tone.
      - If user adds extra instructions, prioritize them over defaults.
      - Align script structure with this use case:
        ${executionProfile.label} -> ${executionProfile.planningLens}
      - Keep total length under ${promptWordLimit} words.
      - Output ONLY the refined prompt text.`,
                preferredModel: 'analysis',
            });
            finalPrompt = promptGenResponse.text;
        }

        const enforceSpeechRules = async (promptText = '') => {
            const normalizedPrompt = String(promptText || '').trim();
            if (!normalizedPrompt || !speechRequested) {
                return {
                    prompt: normalizedPrompt,
                    spokenScript: extractSpokenScriptFromPrompt(normalizedPrompt),
                };
            }

            const currentScript = sanitizeSpeechText(extractSpokenScriptFromPrompt(normalizedPrompt));
            const currentWordCount = countWords(currentScript);
            const requiresWordCountRewrite =
                !currentScript ||
                currentWordCount < dialogueWordRange.min ||
                currentWordCount > dialogueWordRange.max;
            const requiresToneRewrite = hasAnnouncerTone(currentScript) || hasRoboticTone(currentScript);
            const requiresArtifactRewrite = hasUnnaturalSpeechArtifacts(currentScript);
            const hasBannedBusinessLanguage = useBusinessIntroTemplate && containsBannedBusinessPhrase(currentScript);
            if (!requiresWordCountRewrite && !requiresToneRewrite && !requiresArtifactRewrite && !hasBannedBusinessLanguage) {
                return {
                    prompt: replaceSpokenScriptInPrompt({
                        promptText: normalizedPrompt,
                        spokenScript: currentScript,
                        voiceStyle: selectedVoiceStyle,
                    }),
                    spokenScript: currentScript,
                };
            }

            try {
                const rewriteResponse = await safeGenerate({
                    prompt: `You are rewriting short spoken dialogue for a human on-camera delivery.

Input refined prompt:
${normalizedPrompt}

Rewrite requirements:
- Keep the same meaning and scene intent.
- Spoken script must be ${dialogueWordRange.min}-${dialogueWordRange.max} words.
- Voice style: ${voiceStylePreset.label}. ${voiceStylePreset.guidance}
- Must sound like a real person (no robotic cadence).
- Must NOT use announcer language.
- Remove ellipses and filler utterances ("uh", "um"), and avoid awkward tag endings like "okay?".
- Avoid these terms/phrases: introducing, presenting, discover, unleash, revolutionary, ultimate, don't miss, act now, limited time.
- Return strict JSON only:
{
  "spoken_script": "exact spoken line"
}
`,
                    preferredModel: 'analysis',
                });
                const payload = JSON.parse((rewriteResponse.text.match(/\{[\s\S]*\}/) || [null])[0] || '{}');
                const rewritten = sanitizeSpeechText(payload?.spoken_script || '');
                const rewrittenWords = countWords(rewritten);
                const rewrittenValid =
                    rewritten &&
                    rewrittenWords >= dialogueWordRange.min &&
                    rewrittenWords <= dialogueWordRange.max &&
                    !hasAnnouncerTone(rewritten) &&
                    !hasRoboticTone(rewritten) &&
                    !hasUnnaturalSpeechArtifacts(rewritten) &&
                    !(useBusinessIntroTemplate && containsBannedBusinessPhrase(rewritten));
                if (rewrittenValid) {
                    return {
                        prompt: replaceSpokenScriptInPrompt({
                            promptText: normalizedPrompt,
                            spokenScript: rewritten,
                            voiceStyle: selectedVoiceStyle,
                        }),
                        spokenScript: rewritten,
                    };
                }
            } catch {
                // Fall through to deterministic fallback below.
            }

            const fallbackScript = sanitizeSpeechText(currentScript || 'I finally looked into this and realized I had been overthinking it for years.');
            const fallbackWords = countWords(fallbackScript);
            if (
                fallbackWords >= dialogueWordRange.min &&
                fallbackWords <= dialogueWordRange.max &&
                !hasAnnouncerTone(fallbackScript) &&
                !hasRoboticTone(fallbackScript) &&
                !hasUnnaturalSpeechArtifacts(fallbackScript)
            ) {
                return {
                    prompt: replaceSpokenScriptInPrompt({
                        promptText: normalizedPrompt,
                        spokenScript: fallbackScript,
                        voiceStyle: selectedVoiceStyle,
                    }),
                    spokenScript: fallbackScript,
                };
            }
            return {
                prompt: replaceSpokenScriptInPrompt({
                    promptText: normalizedPrompt,
                    spokenScript: 'I put this off for too long, then one call changed how I think about protecting my family.',
                    voiceStyle: selectedVoiceStyle,
                }),
                spokenScript: 'I put this off for too long, then one call changed how I think about protecting my family.',
            };
        };

        const speechEnforcement = await enforceSpeechRules(finalPrompt);
        finalPrompt = speechEnforcement.prompt;
        if (shouldUseReferenceImage) {
            const referenceFrameRule =
                'Reference-frame requirement: the opening frame must match the attached reference image composition, subject identity, styling, and lighting before any motion begins.';
            if (!/reference-frame requirement:/i.test(finalPrompt)) {
                finalPrompt = `${finalPrompt}\n${referenceFrameRule}`;
            }
        }

        console.log(`[Agent] Final Prompt generated: ${finalPrompt}`);

        if (previewOnly) {
            return {
                type: 'preview',
                content: `**Refined Prompt**\n${finalPrompt}`,
                metadata: {
                    enhanced_prompt: finalPrompt,
                    ...buildGroundingMetadata({
                        grounding: executionGroundingSummary,
                        researchNote: executionResearchNote,
                        researchMode: executionResearchMode,
                        competitorQueryText: executionCompetitorQueryResolved,
                        competitorSourceUrls: executionCompetitorSourceUrls,
                        adLibraryQueryText: executionAdLibraryQueryResolved,
                        adLibrarySourceUrls: executionAdLibrarySourceUrls,
                        adCards: executionAdCards,
                        collectionItems: executionCollectionItems,
                        agentModeValue: resolvedAgentMode,
                    }),
                    use_case: executionUseCase,
                    intent_family: executionIntentFamily,
                    voice_style: selectedVoiceStyle,
                    agent_mode: resolvedAgentMode,
                },
            };
        }

        // Step 5: Video Generation (Existing Logic)
        // Use defaults if hardcoded env vars are passed in input or available in process.env
        const finalProjectId = projectId || process.env.GCP_PROJECT_ID;
        const finalLocation = location || process.env.GCP_LOCATION || 'us-central1';
        const finalModelId = veoModelId || process.env.VERTEX_VEO_MODEL_ID || 'veo-3.1-generate-001';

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

        if (shouldUseReferenceImage) {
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

        const pollTimeoutMs = Number(process.env.VERTEX_POLL_TIMEOUT_MS || 1200000); // 20 minutes
        const pollIntervalMs = Number(process.env.VERTEX_POLL_INTERVAL_MS || 5000);
        const retryCountRaw = Number(process.env.VERTEX_INTERNAL_ERROR_RETRIES || 1);
        const maxInternalRetries = Math.max(
            0,
            Math.min(3, Number.isFinite(retryCountRaw) ? retryCountRaw : 1)
        );
        const isRetriableVertexInternalMessage = (value = '') => {
            const text = String(value || '').toLowerCase();
            return (
                text.includes('vertex operation failed (13)') ||
                text.includes('"code":13') ||
                text.includes('status":"internal"') ||
                text.includes('internal error')
            );
        };

        let operation = null;
        for (let attempt = 0; attempt <= maxInternalRetries; attempt += 1) {
            try {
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

                const pollStartedAt = Date.now();
                let attemptOperation = initialOperation;

                while (!attemptOperation.done) {
                    if (Date.now() - pollStartedAt > pollTimeoutMs) {
                        throw new Error(
                            `Vertex operation timed out after ${pollTimeoutMs}ms. Operation: ${attemptOperation.name}`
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
                            operationName: attemptOperation.name,
                        }),
                    });
                    if (!operationResponse.ok) {
                        const errorText = await operationResponse.text();
                        throw new Error(
                            `Vertex operation status error (${operationResponse.status}): ${errorText}`
                        );
                    }
                    attemptOperation = await operationResponse.json();
                }

                if (attemptOperation.error) {
                    const errorCode = attemptOperation.error.code ?? 'unknown';
                    const errorMessage = attemptOperation.error.message ?? 'unknown error';
                    const operationId = attemptOperation.name ? ` Operation ID: ${attemptOperation.name}.` : '';
                    throw new Error(`Vertex operation failed (${errorCode}): ${errorMessage}${operationId}`);
                }

                operation = attemptOperation;
                break;
            } catch (operationError) {
                const errorMessage =
                    operationError instanceof Error ? operationError.message : String(operationError || '');
                const canRetry =
                    attempt < maxInternalRetries && isRetriableVertexInternalMessage(errorMessage);
                if (!canRetry) throw operationError;
                console.warn(
                    `[Vertex] Internal error during video generation attempt ${attempt + 1}/${maxInternalRetries + 1}. Retrying...`
                );
                await sleep(1000 * (attempt + 1));
            }
        }

        if (!operation) {
            throw new Error('Vertex operation failed before completion.');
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
            enhanced_prompt: finalPrompt,
            ...buildGroundingMetadata({
                grounding: executionGroundingSummary,
                researchNote: executionResearchNote,
                researchMode: executionResearchMode,
                competitorQueryText: executionCompetitorQueryResolved,
                competitorSourceUrls: executionCompetitorSourceUrls,
                adLibraryQueryText: executionAdLibraryQueryResolved,
                adLibrarySourceUrls: executionAdLibrarySourceUrls,
                adCards: executionAdCards,
                collectionItems: executionCollectionItems,
                agentModeValue: resolvedAgentMode,
            }),
            use_case: executionUseCase,
            intent_family: executionIntentFamily,
            voice_style: selectedVoiceStyle,
            agent_mode: resolvedAgentMode,
        };

        return result;
    }
);
