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
            'Do you want voiceover-style pacing?',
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

const MAX_CLARIFICATION_QUESTIONS = 2;
const JUST_GENERATE_PATTERN = /\bjust\s+generate\b/i;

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
    max = MAX_CLARIFICATION_QUESTIONS,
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
                question: z.string().optional(),
                question_items: z.array(z.string()).optional(),
                chips: z.array(z.string()).optional(),
                research_note: z.string().optional(),
                grounding_used: z.boolean().optional(),
                grounding_query: z.string().optional(),
                grounding_sources: z.array(z.string()).optional(),
                clarification_confidence: z.number().optional(),
                use_case: z.string().optional(),
                intent_family: z.string().optional(),
                missing_fields: z.array(z.string()).optional(),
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
        const rawIntentHint = String(intentHint || '').trim().toLowerCase();
        const forcedIntentHint = rawIntentHint && rawIntentHint !== 'auto' ? normalizeUseCase(rawIntentHint) : '';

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
Prior plan/context: "${previousPlan || ''}"`,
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
${skillContext || 'None'}`,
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
                },
            };
        }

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

            const useCase = forcedIntentHint || normalizeUseCase(parsedClassification.use_case);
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
            const needGrounding = modelRequestedGrounding || fallbackGrounding;
            const searchQuery = String(parsedClassification.search_query || prompt).trim();

            let groundingContext = '';
            let groundedResults = [];
            if (needGrounding && searchQuery) {
                groundedResults = await groundedSearch(searchQuery, 4);
                if (groundedResults.length > 0) {
                    groundingContext = groundedResults
                        .map((r, i) => `${i + 1}. ${r.title}\nURL: ${r.url}\nSnippet: ${r.snippet || 'N/A'}`)
                        .join('\n\n');
                    console.log(`[Agent] Grounded research collected (${groundedResults.length} sources).`);
                }
            }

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
User mode hint:
${intentHint || 'auto'}
Grounded sources:
${groundingContext || 'None'}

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
User mode hint:
${intentHint || 'auto'}
Grounded sources:
${groundingContext || 'None'}
Research insights:
${researchInsights || 'None'}

Return strict JSON only:
{
  "thinking_line": "short status line under 12 words",
  "plan": "2 concise sentences",
  "question": "short lead-in line for questions",
  "question_items": ["question 1", "question 2", "question 3", "question 4"],
  "chips": ["short option A", "short option B", "Just generate"],
  "research_note": "short sentence if grounded sources used, otherwise empty",
  "missing_fields": ["field1","field2"]
}

Constraints:
- 1-2 question_items.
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
                max: MAX_CLARIFICATION_QUESTIONS,
            });
            if (questionItems.length === 0) {
                questionItems = selectNonRepeatedQuestions({
                    candidates: dedupeList(missingFieldQuestions.concat(profile.defaultQuestions || []), 8),
                    recentQuestionKeys: new Set(),
                    max: MAX_CLARIFICATION_QUESTIONS,
                });
            }
            const rawChips = Array.isArray(parsedPlan.chips) ? parsedPlan.chips : [];
            let chips = dedupeList(
                rawChips.map((c) => compactChipText(c)).concat(profile.quickChips || []).concat('Just generate'),
                3
            );
            const researchNote = String(parsedPlan.research_note || '').trim();

            if (isGenericVideoRequest(prompt)) {
                conciseQuestion = 'Share one or two details, or I can generate now:';
                const genericQuestionCandidates = dedupeList(
                    missingFieldQuestions.concat([
                        'What type of video do you want?',
                        'Who is the target audience?',
                        'What tone should the video have?',
                        'What outcome should this drive?',
                    ]),
                    8
                );
                questionItems = selectNonRepeatedQuestions({
                    candidates: genericQuestionCandidates,
                    recentQuestionKeys,
                    max: MAX_CLARIFICATION_QUESTIONS,
                });
                if (questionItems.length === 0) {
                    questionItems = ['What type of video do you want?'];
                }
                chips = dedupeList(
                    rawChips
                        .map((c) => compactChipText(c))
                        .concat(['Product ad', 'Meme short', 'News brief', 'Just generate']),
                    3
                );
            }

            const composedPlanText = [
                `**Plan**: ${concisePlan}`,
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
                    question: conciseQuestion,
                    question_items: questionItems,
                    chips,
                    research_note: researchNote,
                    grounding_used: groundedResults.length > 0,
                    grounding_query: searchQuery,
                    grounding_sources: groundedResults.map((item) => item.url).slice(0, 4),
                    use_case: useCase,
                    intent_family: intentFamily,
                    missing_fields: combinedMissingFields,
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

Return strict JSON only:
{
  "use_case": "one allowed value",
  "intent_family": "commercial|creative|editorial|informative|entertainment|institutional|impact|content|general",
  "confidence": 0.0,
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
        const executionUseCase = forcedIntentHint || normalizeUseCase(executionRoute.use_case);
        const executionProfile = getUseCaseProfile(executionUseCase);
        const executionIntentFamily = String(executionRoute.intent_family || executionProfile.family || 'general')
            .trim()
            .toLowerCase();
        const executionMissingFields = dedupeList(
            Array.isArray(executionRoute.missing_fields) ? executionRoute.missing_fields : [],
            6
        );

        const clarificationCheck = await safeGenerate({
            prompt: `You are validating whether we have enough details to generate a high-quality video without guessing.

Original request: "${prompt}"
User reply: "${userResponse || ''}"
Prior plan/context: "${previousPlan || ''}"
Use case: ${executionProfile.label}
Use case lens: ${executionProfile.planningLens}
Required fields: ${executionProfile.requiredFields.join(', ')}
Current missing fields: ${executionMissingFields.join(', ') || 'none'}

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
- Prefer one final clarification at most, then proceed with best assumptions.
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
        const shouldForceProceed =
            hasPriorPlanContext ||
            JUST_GENERATE_PATTERN.test(String(userResponse || ''));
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
                max: MAX_CLARIFICATION_QUESTIONS,
            });
            const chips = [
                ...new Set(
                    (Array.isArray(clarification.chips) ? clarification.chips : [])
                        .map((item) => compactChipText(item))
                        .filter(Boolean)
                        .slice(0, 2)
                        .concat((executionProfile.quickChips || []).slice(0, 2))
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
                        clarification_confidence: Number(clarification.confidence || 0),
                        use_case: executionUseCase,
                        intent_family: executionIntentFamily,
                        missing_fields: dedupeList([...executionMissingFields, ...clarificationMissingFields], 8),
                    },
                };
            }
            console.log('[Agent] Clarification skipped to avoid repeated question loop; proceeding with assumptions.');
        }

        // Step 4: Prompt Engineering (Merge all context)
        let smartCameraPlan = '';
        const cameraPlanResponse = await safeGenerate({
            prompt: `You are a cinematographer planning a short AI video.

Original request: "${prompt}"
User refinement: "${userResponse || 'None'}"
Prior context: "${previousPlan || ''}"
Skill guidance: "${skillContext || 'None'}"
Use case: ${executionProfile.label}
Use case lens: ${executionProfile.planningLens}
Intent family: ${executionIntentFamily}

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
      Use Case: ${executionProfile.label}
      Use Case Lens: ${executionProfile.planningLens}
      Intent Family: ${executionIntentFamily}
      Required Focus Fields: ${executionProfile.requiredFields.join(', ')}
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
      - Align script structure with this use case:
        ${executionProfile.label} -> ${executionProfile.planningLens}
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
                    use_case: executionUseCase,
                    intent_family: executionIntentFamily,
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
            enhanced_prompt: finalPrompt,
            use_case: executionUseCase,
            intent_family: executionIntentFamily,
        };

        return result;
    }
);
