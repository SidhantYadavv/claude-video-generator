import React, { useState, useEffect, useRef } from 'react';
import Canvas from './Canvas';
import BottomBar from './BottomBar';
import SidebarLeft from './SidebarLeft';
import { generateVideo, fetchHistory, bootstrapUser, fetchSkills, createShare, uploadReferenceImage, importReferenceImageFromUrl, generateFirstFrame, rateVideo, fetchSubscriptionStatus, stitchVideos } from '../services/api';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, useClerk, UserButton } from '@clerk/clerk-react';
import { estimateGenerationCredits } from '../utils/credits';
import { getIntentModeLabel } from '../constants/intentModes';
import {
    isSimpleAffirmative,
    isFirstFrameApprovalExpired,
    normalizeFirstFrameTimeoutMs,
    resolveFirstFrameDecisionIntent,
    resolveFirstFrameVariantIntent,
    resolveNextApprovalStatus,
    shouldBlockRenderPendingApproval,
    shouldRouteToFirstFrameGeneration,
} from '../utils/firstFrameFlow';

function Studio() {
    const defaultChat = { id: 'default', title: 'New Story', messages: [] };
    const promptTemplateStorageKey = 'veo.promptTemplates.v1';
    const agentModePreferenceStorageKey = 'veo.agentModePreference.v1';
    const normalizeAgentMode = (value = '') => (String(value || '').trim().toLowerCase() === 'pro' ? 'pro' : 'quick');
    const toTimestamp = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const normalizeVariantGroupKey = (value = '') => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 240);
    const createGenerationState = (label, state = 'info') => {
        const nowMs = Date.now();
        return {
            id: `${nowMs}-${Math.random()}`,
            label,
            state,
            timestamp: toTimestamp(),
            timestampMs: nowMs,
        };
    };
    const inferErrorCategory = (error) => {
        if (error?.category) return error.category;
        const text = String(error?.message || '').toLowerCase();
        if (
            text.includes('vertex operation failed (13)') ||
            (text.includes('vertex') && text.includes('internal error')) ||
            text.includes('status":"internal"')
        ) {
            return 'vertex_internal';
        }
        if (text.includes('subscription')) return 'subscription';
        if (text.includes('quota') || text.includes('limit')) return 'quota';
        if (text.includes('permission') || text.includes('forbidden') || text.includes('403')) return 'permissions';
        if (text.includes('timeout') || text.includes('deadline')) return 'timeout';
        if (text.includes('mime') || text.includes('invalid') || text.includes('400')) return 'validation';
        return 'unknown';
    };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const getTokenWithRetry = async (tokenGetter, attempts = 8, delayMs = 300) => {
        if (!tokenGetter) return null;
        for (let i = 0; i < attempts; i += 1) {
            const token = await tokenGetter();
            if (token) return token;
            if (i < attempts - 1) await sleep(delayMs);
        }
        return null;
    };

    const isRetryableStartupAuthError = (error) => {
        const raw = error instanceof Error ? error.message : String(error || '');
        const normalized = raw.toLowerCase();
        return (
            normalized.includes('unauthorized') ||
            normalized.includes('missing auth token') ||
            normalized.includes('failed to fetch')
        );
    };

    const isProtectedVideoProxyUrl = (value = '') => String(value || '').includes('/api/video-file?gcsUri=');

    const normalizeProtectedVideoProxyUrl = (value = '') => {
        const raw = String(value || '').trim();
        if (!raw || !isProtectedVideoProxyUrl(raw)) return raw;
        if (typeof window === 'undefined') return raw;
        try {
            const parsed = new URL(raw, window.location.origin);
            return `${window.location.origin}${parsed.pathname}${parsed.search}`;
        } catch {
            return raw.startsWith('/') ? `${window.location.origin}${raw}` : raw;
        }
    };

    const normalizeChatVideoUrls = (chat) => ({
        ...chat,
        messages: Array.isArray(chat?.messages)
            ? chat.messages.map((message) => (
                message?.videoUrl
                    ? { ...message, videoUrl: normalizeProtectedVideoProxyUrl(message.videoUrl) }
                    : message
            ))
            : [],
    });

    // Data State
    const [chats, setChats] = useState([defaultChat]);
    const [currentChatId, setCurrentChatId] = useState('default');
    const [isHistoryLoading, setIsHistoryLoading] = useState(false);
    const [isHistoryLoadingMore, setIsHistoryLoadingMore] = useState(false);
    const [historyHasMore, setHistoryHasMore] = useState(false);
    const [historyNextOffset, setHistoryNextOffset] = useState(0);
    const [skills, setSkills] = useState([]);
    const [selectedSkillIds, setSelectedSkillIds] = useState([]);
    const [shareStatus, setShareStatus] = useState('');
    const [referenceImage, setReferenceImage] = useState(null);
    const [firstFrameApproval, setFirstFrameApproval] = useState(null);
    const [firstFrameCandidates, setFirstFrameCandidates] = useState([]);
    const [isUploadingImage, setIsUploadingImage] = useState(false);
    const [quickChips, setQuickChips] = useState([]);
    const [promptTemplates, setPromptTemplates] = useState([]);
    const [subscriptionStatus, setSubscriptionStatus] = useState({ usage: { used: 0, limit: null } });
    const [billingModal, setBillingModal] = useState({ open: false, title: '', message: '' });
    const [nanoPromptComposer, setNanoPromptComposer] = useState({
        open: false,
        item: null,
        sourceTitle: '',
        value: '',
    });

    // UI State
    const [isGenerating, setIsGenerating] = useState(false);

    // Hoisted Settings State
    const [prompt, setPrompt] = useState('');
    const [model, setModel] = useState('veo-3.1-generate-preview');
    const [ratio, setRatio] = useState('16:9');
    const [duration, setDuration] = useState('4s');
    const [resolution, setResolution] = useState('1080p');
    const [watermark, setWatermark] = useState(true);
    const [targetLength, setTargetLength] = useState(4);
    const [stitchTransition, setStitchTransition] = useState('cut');
    const [intentHint, setIntentHint] = useState('auto');
    const voiceStyle = 'studio';
    const firstFrameApprovalTimeoutMs = normalizeFirstFrameTimeoutMs(
        import.meta.env.VITE_FIRST_FRAME_APPROVAL_TIMEOUT_MS
    );
    const { getToken, isSignedIn, isLoaded } = useAuth();
    const { openSignIn } = useClerk();

    const location = useLocation();
    const routeAgentMode = location.pathname.startsWith('/create/pro') ? 'pro' : 'quick';
    const isProAgentRoute = routeAgentMode === 'pro';
    const navigate = useNavigate();
    const hasAutoGeneratedRef = useRef(false);
    const hasLoadedHistoryRef = useRef(false);
    const historyLoadAttemptsRef = useRef(0);
    const historyRetryTimerRef = useRef(null);
    const hasAppliedAgentRoutingRef = useRef(false);
    const [historyLoadTick, setHistoryLoadTick] = useState(0);
    const [searchParams, setSearchParams] = useSearchParams();
    const [competitorSearch, setCompetitorSearch] = useState(isProAgentRoute);

    // State for Active Agent Plan
    const [activePlan, setActivePlan] = useState(null); // { originalPrompt, content }
    const historyVideoBlobUrlsRef = useRef([]);
    const hydratedChatIdsRef = useRef(new Set());
    const lastBillingReasonRef = useRef('');
    const collectionUploadInputRef = useRef(null);

    // Derived State
    const currentChat = chats.find(c => c.id === currentChatId) || chats[0] || defaultChat;
    const effectiveCompetitorSearch = isProAgentRoute && Boolean(competitorSearch);
    const maxQuickChipCount = isProAgentRoute ? 4 : 3;
    const estimatedCredits = estimateGenerationCredits({
        durationSeconds: Number(targetLength || 4),
        model,
        resolution,
        ratio,
    });
    const usedCredits = Number(subscriptionStatus?.usage?.used || 0);
    const creditLimit = subscriptionStatus?.usage?.limit == null ? null : Number(subscriptionStatus.usage.limit || 0);
    const remainingCredits = creditLimit == null ? null : Math.max(0, creditLimit - usedCredits);
    const availableCredits = subscriptionStatus?.remainingCredits == null
        ? remainingCredits
        : Number(subscriptionStatus.remainingCredits || 0);

    useEffect(() => {
        setCompetitorSearch(isProAgentRoute);
    }, [isProAgentRoute]);

    const readAgentModePreference = () => {
        try {
            const stored = localStorage.getItem(agentModePreferenceStorageKey);
            if (!stored) return '';
            return normalizeAgentMode(stored);
        } catch {
            return '';
        }
    };

    const persistAgentModePreference = (mode = 'quick') => {
        const normalized = normalizeAgentMode(mode);
        try {
            localStorage.setItem(agentModePreferenceStorageKey, normalized);
        } catch {
            // Ignore storage persistence failures.
        }
        return normalized;
    };

    const handleAgentModeToggle = (mode = 'quick') => {
        const normalized = normalizeAgentMode(mode);
        persistAgentModePreference(normalized);
        setCompetitorSearch(normalized === 'pro');
        const nextPath = normalized === 'pro' ? '/create/pro' : '/create';
        if (nextPath === location.pathname) return;
        navigate(`${nextPath}${location.search || ''}`);
    };

    const loadPromptTemplates = () => {
        try {
            const raw = localStorage.getItem(promptTemplateStorageKey);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    };

    const persistPromptTemplates = (templates) => {
        setPromptTemplates(templates);
        localStorage.setItem(promptTemplateStorageKey, JSON.stringify(templates));
    };

    const upsertPromptTemplate = ({ name, promptText }) => {
        const normalizedPrompt = String(promptText || '').trim();
        if (!normalizedPrompt) return;
        const normalizedName = String(name || '').trim() || normalizedPrompt.slice(0, 44);
        const existing = loadPromptTemplates();
        const withoutDuplicate = existing.filter((item) => item.prompt !== normalizedPrompt && item.name !== normalizedName);
        const next = [
            {
                id: `tpl-${Date.now()}`,
                name: normalizedName,
                prompt: normalizedPrompt,
                createdAt: new Date().toISOString(),
            },
            ...withoutDuplicate,
        ].slice(0, 20);
        persistPromptTemplates(next);
    };

    const removePromptTemplate = (templateId) => {
        const existing = loadPromptTemplates();
        persistPromptTemplates(existing.filter((item) => item.id !== templateId));
    };

    const updateMessageById = (chatId, messageId, updater) => {
        setChats((prev) => prev.map((chat) => {
            if (chat.id !== chatId) return chat;
            return {
                ...chat,
                messages: chat.messages.map((msg) => (msg.id === messageId ? updater(msg) : msg)),
            };
        }));
    };

    const appendGenerationState = (chatId, messageId, label, state = 'info') => {
        if (!label) return;
        updateMessageById(chatId, messageId, (msg) => {
            const timeline = Array.isArray(msg.generationTimeline) ? [...msg.generationTimeline] : [];
            const last = timeline[timeline.length - 1];
            if (last?.label === label) return msg;
            timeline.push(createGenerationState(label, state));
            return { ...msg, generationTimeline: timeline, statusText: label };
        });
    };

    const createFirstFrameApprovalState = ({ originalPrompt = '', planContent = '' } = {}) => ({
        status: 'pending',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + firstFrameApprovalTimeoutMs).toISOString(),
        originalPrompt: String(originalPrompt || '').trim(),
        planContent: String(planContent || '').trim(),
        selectedVariant: '',
    });

    const normalizeFirstFrameVariant = (forced = '') => {
        const normalized = String(forced || '').trim().toUpperCase();
        if (normalized === 'A' || normalized === 'B') return normalized;
        return '';
    };

    const mapFirstFrameToCandidate = (firstFrame = {}, fallbackVariant = '') => {
        const variant = normalizeFirstFrameVariant(firstFrame?.templateVariant || fallbackVariant) || 'A';
        const previewImageUrl =
            firstFrame?.previewCdnUrl ||
            firstFrame?.compressedPreviewUrl ||
            firstFrame?.dataUrl ||
            firstFrame?.previewUrl ||
            '';
        return {
            templateVariant: variant,
            gcsUri: firstFrame?.gcsUri || '',
            previewUrl: previewImageUrl || firstFrame?.previewUrl || '',
            serverPreviewUrl: firstFrame?.previewUrl || '',
            mimeType: firstFrame?.mimeType || 'image/png',
            modelId: firstFrame?.modelId || '',
            promptTemplateVersion: firstFrame?.promptTemplateVersion || 'v1',
        };
    };

    const resolveCollectionPreviewImageUrl = (item = {}) =>
        [
            item?.previewImageUrl,
            item?.imageUrl,
            item?.previewUrl,
            item?.serverPreviewUrl,
        ]
            .map((value) => String(value || '').trim())
            .find(Boolean) || '';

    const shouldAutoConsentReferenceImage = (reference = null) => {
        const gcsUri = String(reference?.gcsUri || '').trim();
        const source = String(reference?.source || '').trim().toLowerCase();
        if (!gcsUri) return false;
        return source === 'first_frame' || source === 'collection' || source === 'uploaded';
    };

    const applyFirstFrameCandidate = (variant = '') => {
        const normalized = normalizeFirstFrameVariant(variant);
        if (!normalized) return null;
        const selected = firstFrameCandidates.find((candidate) => candidate.templateVariant === normalized);
        if (!selected?.gcsUri) return null;
        setReferenceImage({
            gcsUri: selected.gcsUri,
            previewUrl: selected.previewUrl,
            serverPreviewUrl: selected.serverPreviewUrl,
            mimeType: selected.mimeType,
            source: 'first_frame',
            modelId: selected.modelId,
            templateVariant: selected.templateVariant,
        });
        setFirstFrameApproval((prev) => (
            prev ? { ...prev, selectedVariant: normalized } : prev
        ));
        return selected;
    };

    const appendAgentAnswerEvent = ({ eventType = '', text = '', thinkingLine = '', quickReplies = [] }) => {
        const body = String(text || '').trim();
        if (!body) return;
        const normalizedQuickReplies = Array.from(
            new Set(
                (Array.isArray(quickReplies) ? quickReplies : [])
                    .map((chip) => String(chip || '').trim())
                    .filter(Boolean)
            )
        ).slice(0, 4);
        setChats((prev) => prev.map((chat) => {
            if (chat.id !== currentChatId) return chat;
            if (eventType && chat.messages.some((msg) => msg.type === 'agent_answer' && msg.eventType === eventType)) {
                return chat;
            }
            return {
                ...chat,
                messages: [
                    ...chat.messages,
                    {
                        id: `${Date.now()}-${Math.random()}`,
                        type: 'agent_answer',
                        eventType: eventType || undefined,
                        text: body,
                        thinkingLine: thinkingLine || '',
                        quickReplies: normalizedQuickReplies,
                        timestamp: toTimestamp(),
                    },
                ],
            };
        }));
    };

    const composeAgentPlanText = ({
        plan = '',
        buildProcess = [],
        collectionItems = [],
        question = '',
        questionItems = [],
        researchNote = '',
        content = '',
    } = {}) => {
        const normalizedBuildProcess = Array.isArray(buildProcess)
            ? buildProcess.map((item) => String(item || '').trim()).filter(Boolean)
            : [];
        const normalizedCollection = Array.isArray(collectionItems)
            ? collectionItems
                .map((item) => item && typeof item === 'object' ? item : null)
                .filter(Boolean)
                .map((item) => ({
                    title: String(item.title || '').trim(),
                    domain: String(item.domain || '').trim(),
                }))
                .filter((item) => item.title)
            : [];
        const normalizedQuestionItems = Array.isArray(questionItems)
            ? questionItems.map((item) => String(item || '').trim()).filter(Boolean)
            : [];
        const sections = [
            plan ? `**Plan**: ${plan}` : null,
            normalizedBuildProcess.length > 0
                ? `**Build Process**:\n${normalizedBuildProcess.map((item) => `- ${item}`).join('\n')}`
                : null,
            normalizedCollection.length > 0
                ? `**Collection**:\n${normalizedCollection.map((item) => `- ${item.title}${item.domain ? ` (${item.domain})` : ''}`).join('\n')}`
                : null,
            question
                ? `**Question**: ${question}${normalizedQuestionItems.length > 0 ? `\n${normalizedQuestionItems.map((item) => `- ${item}`).join('\n')}` : ''}`
                : null,
            researchNote ? `**Research**: ${researchNote}` : null,
        ].filter(Boolean);
        return sections.join('\n\n') || String(content || '').trim();
    };

    const buildAgentPlanMessage = (result = {}) => {
        const workflowProfile = String(result.workflowProfile || '').trim().toLowerCase();
        const isDundasWorkflow = workflowProfile === 'dundas_life';
        const collectionItems = Array.isArray(result.collectionItems) ? result.collectionItems : [];
        return {
            id: Date.now() + Math.random(),
            type: 'agent_plan',
            text: composeAgentPlanText({
                plan: result.plan,
                buildProcess: result.buildProcess,
                collectionItems,
                question: result.question,
                questionItems: result.questionItems,
                researchNote: result.researchNote,
                content: result.content,
            }),
            thinkingLine: result.thinking || '',
            useCase: result.useCase || '',
            intentFamily: result.intentFamily || '',
            workflowProfile,
            buildProcess: isDundasWorkflow ? [] : (Array.isArray(result.buildProcess) ? result.buildProcess : []),
            collectionItems: isDundasWorkflow ? collectionItems.slice(0, 4) : collectionItems,
            missingFields: Array.isArray(result.missingFields) ? result.missingFields : [],
            grounding: result?.grounding || null,
            timestamp: toTimestamp(),
        };
    };

    const refreshSubscriptionUsage = async () => {
        try {
            const status = await fetchSubscriptionStatus({ getToken });
            setSubscriptionStatus(status || { usage: { used: 0, limit: null } });
        } catch (error) {
            console.warn('Failed to load subscription status:', error);
        }
    };

    const maybeShowBillingModal = (error) => {
        const statusCode = Number(error?.statusCode || 0);
        const category = String(error?.category || '').toLowerCase();
        const shouldShow = statusCode === 402 || category === 'quota' || category === 'subscription';
        if (!shouldShow) return false;
        const message = String(error?.message || 'Your trial or subscription limit has been reached.');
        setBillingModal({
            open: true,
            title: 'Upgrade Required',
            message,
        });
        return true;
    };

    const buildShotDurations = (seconds) => {
        const total = Math.max(4, Math.min(30, Number(seconds || 4)));
        const roundedTotal = total % 2 === 0 ? total : total - 1;
        const allowedDurations = [8, 6, 4];
        const memo = new Map();

        const solve = (remaining) => {
            if (remaining === 0) return [];
            if (remaining < 0) return null;
            if (memo.has(remaining)) return memo.get(remaining);
            let best = null;
            for (const durationValue of allowedDurations) {
                const next = solve(remaining - durationValue);
                if (!next) continue;
                const candidate = [durationValue, ...next];
                if (!best || candidate.length < best.length) {
                    best = candidate;
                }
            }
            memo.set(remaining, best);
            return best;
        };

        const resolved = solve(roundedTotal);
        if (resolved && resolved.length > 0) return resolved;
        return [4];
    };

    const createNewChat = () => {
        const newId = Date.now().toString();
        const newChat = { id: newId, title: 'New Story', messages: [] };
        setChats(prev => [newChat, ...prev]);
        setCurrentChatId(newId);
        setActivePlan(null);
        setFirstFrameApproval(null);
        setFirstFrameCandidates([]);
        setReferenceImage(null);
    };

    const switchChat = (id) => {
        setCurrentChatId(id);
        setActivePlan(null); // Reset when switching chats? Maybe store plan in chat object?
        setFirstFrameApproval(null);
        setFirstFrameCandidates([]);
        setReferenceImage(null);
        hydrateChatVideos(id);
    };

    const resolvePlayableVideoUrl = async (url) => {
        if (!url || typeof url !== 'string') return url;
        const normalizedUrl = normalizeProtectedVideoProxyUrl(url);
        const isProtectedVideoProxy = isProtectedVideoProxyUrl(normalizedUrl);
        if (!isProtectedVideoProxy) return url;

        const token = await getTokenWithRetry(getToken);
        if (!token) return normalizedUrl;

        try {
            const absoluteUrl = normalizedUrl.startsWith('http')
                ? normalizedUrl
                : `${window.location.origin}${normalizedUrl.startsWith('/') ? '' : '/'}${normalizedUrl}`;
            const response = await fetch(absoluteUrl, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            });
            if (!response.ok) return normalizedUrl;
            const blob = await response.blob();
            const objectUrl = URL.createObjectURL(blob);
            historyVideoBlobUrlsRef.current.push(objectUrl);
            return objectUrl;
        } catch {
            return normalizedUrl;
        }
    };

    const generateFirstFrameCandidates = async ({
        prompt: basePrompt = '',
        userResponse = '',
        previousPlan = '',
        ratioValue = ratio,
    } = {}) => {
        const variants = ['A', 'B'];
        const settled = await Promise.allSettled(
            variants.map((templateVariant) => generateFirstFrame({
                prompt: basePrompt,
                userResponse,
                previousPlan,
                ratio: ratioValue,
                templateVariant,
                getToken,
            }))
        );
        const candidates = settled
            .map((item, index) => {
                if (item.status !== 'fulfilled') return null;
                return mapFirstFrameToCandidate(item.value, variants[index]);
            })
            .filter((item) => item && item.gcsUri)
            .sort((a, b) => a.templateVariant.localeCompare(b.templateVariant));
        if (candidates.length === 0) {
            const firstError = settled.find((item) => item.status === 'rejected');
            throw firstError?.reason || new Error('Failed to generate first-frame candidates.');
        }
        return candidates;
    };

    const onGenerate = async (inputPrompt, options = {}) => {
        if (!inputPrompt.trim()) return;

        if (!isSignedIn) {
            openSignIn();
            return;
        }

        const nowMs = Date.now();
        const variantOverride = normalizeFirstFrameVariant(
            options.firstFrameVariantOverride || resolveFirstFrameVariantIntent(inputPrompt)
        );
        const overriddenCandidate = variantOverride
            ? firstFrameCandidates.find((candidate) => candidate.templateVariant === variantOverride)
            : null;
        if (overriddenCandidate?.gcsUri) {
            applyFirstFrameCandidate(variantOverride);
        }
        const effectiveReferenceImage = overriddenCandidate?.gcsUri
            ? {
                ...overriddenCandidate,
                source: 'first_frame',
            }
            : referenceImage;
        const isFirstFrameReference = effectiveReferenceImage?.source === 'first_frame';
        const hasFirstFrameDraft = firstFrameCandidates.length > 0 || isFirstFrameReference;
        const decisionIntent =
            options.firstFrameDecisionOverride || resolveFirstFrameDecisionIntent(inputPrompt);
        const lastAgentPlanMessage = [...(currentChat?.messages || [])]
            .reverse()
            .find((message) => message?.type === 'agent_plan');
        const firstFramePlanHint = [
            String(activePlan?.content || ''),
            String(lastAgentPlanMessage?.text || ''),
            ...(Array.isArray(quickChips) ? quickChips.map((chip) => String(chip || '')) : []),
        ]
            .join('\n')
            .toLowerCase();
        const awaitingFirstFrameConfirmation =
            !hasFirstFrameDraft &&
            /nano\s*banana|first[-\s]?frame|reference frame/.test(firstFramePlanHint) &&
            isSimpleAffirmative(inputPrompt);
        const approvalStatus = String(firstFrameApproval?.status || '').trim().toLowerCase();
        const approvalExpiresAt = firstFrameApproval?.expiresAt;
        const approvalExpired = isFirstFrameApprovalExpired(approvalExpiresAt, nowMs);

        if (
            hasFirstFrameDraft &&
            approvalStatus === 'pending' &&
            approvalExpired &&
            !['regenerate', 'skip'].includes(decisionIntent)
        ) {
            setFirstFrameApproval((prev) => (
                prev && prev.status === 'pending'
                    ? { ...prev, status: 'expired', expiredAt: new Date().toISOString() }
                    : prev
            ));
            appendAgentAnswerEvent({
                eventType: 'first_frame_approval_timeout',
                thinkingLine: 'First-frame confirmation timed out.',
                text: 'First-frame approval timed out. I kept the frame draft, but I will not render with it. Generate a new first frame or skip first frame to continue.',
            });
            return;
        }

        if (
            hasFirstFrameDraft &&
            ['rejected', 'expired'].includes(approvalStatus) &&
            !['regenerate', 'skip'].includes(decisionIntent) &&
            !options.bypassFirstFrameGate
        ) {
            appendAgentAnswerEvent({
                eventType: approvalStatus === 'expired' ? 'first_frame_approval_timeout' : 'first_frame_rejected',
                thinkingLine: 'First-frame confirmation required before render.',
                text: approvalStatus === 'expired'
                    ? 'First-frame approval expired. Regenerate first frame or skip first frame to continue.'
                    : 'First-frame drafts were rejected. Regenerate first frame or skip first frame to continue.',
            });
            return;
        }

        if (
            hasFirstFrameDraft &&
            shouldBlockRenderPendingApproval({
                approvalStatus,
                approvalExpiresAt,
                decision: decisionIntent,
                nowMs,
            }) &&
            !options.bypassFirstFrameGate
        ) {
            if (decisionIntent === 'reject') {
                setFirstFrameApproval((prev) => (
                    prev && prev.status === 'pending'
                        ? { ...prev, status: 'rejected', rejectedAt: new Date().toISOString() }
                        : prev
                ));
                appendAgentAnswerEvent({
                    eventType: 'first_frame_rejected',
                    thinkingLine: 'First frame rejected.',
                    text: 'I marked this first frame as rejected. I will not render with it. Generate a new first frame or skip first frame to continue.',
                });
                return;
            }
            appendAgentAnswerEvent({
                eventType: 'first_frame_requires_approval',
                thinkingLine: 'Approval required before rendering.',
                text: firstFrameCandidates.length > 1
                    ? 'Please pick Frame A or Frame B before rendering the final video.'
                    : 'Please approve or reject the first-frame draft before rendering the final video.',
            });
            return;
        }

        if (decisionIntent === 'skip' && hasFirstFrameDraft) {
            setFirstFrameApproval((prev) => (prev ? { ...prev, status: 'skipped', skippedAt: new Date().toISOString() } : prev));
            setReferenceImage(null);
            setFirstFrameCandidates([]);
        }
        if (decisionIntent === 'approve' && hasFirstFrameDraft) {
            const nextStatus = resolveNextApprovalStatus({
                currentStatus: approvalStatus,
                decision: 'approve',
                approvalExpiresAt,
                nowMs,
            });
            setFirstFrameApproval((prev) => (
                prev
                    ? {
                        ...prev,
                        status: nextStatus,
                        approvedAt: new Date().toISOString(),
                        selectedVariant: variantOverride || prev.selectedVariant || effectiveReferenceImage?.templateVariant || '',
                    }
                    : prev
            ));
        }

        const selectedVariantForRender =
            variantOverride ||
            normalizeFirstFrameVariant(firstFrameApproval?.selectedVariant || '') ||
            normalizeFirstFrameVariant(effectiveReferenceImage?.templateVariant || '') ||
            (firstFrameCandidates.length === 1 ? firstFrameCandidates[0].templateVariant : '');
        const selectedCandidate = selectedVariantForRender
            ? firstFrameCandidates.find((candidate) => candidate.templateVariant === selectedVariantForRender)
            : null;
        const selectedFirstFrameReference = selectedCandidate?.gcsUri
            ? {
                gcsUri: selectedCandidate.gcsUri,
                mimeType: selectedCandidate.mimeType,
                source: 'first_frame',
                templateVariant: selectedCandidate.templateVariant,
            }
            : (isFirstFrameReference ? effectiveReferenceImage : null);

        if (
            hasFirstFrameDraft &&
            decisionIntent === 'approve' &&
            !selectedFirstFrameReference?.gcsUri
        ) {
            appendAgentAnswerEvent({
                eventType: 'first_frame_pick_required',
                thinkingLine: 'Winner selection required.',
                text: 'Please choose Frame A or Frame B first. I will use that winner as the video reference frame.',
            });
            return;
        }

        const shouldUseReferenceImage = Boolean(
            (selectedFirstFrameReference?.gcsUri || effectiveReferenceImage?.gcsUri) &&
            decisionIntent !== 'skip'
        );
        const referenceForRequest =
            !shouldUseReferenceImage
                ? null
                : {
                    gcsUri: selectedFirstFrameReference?.gcsUri || effectiveReferenceImage?.gcsUri,
                    mimeType: selectedFirstFrameReference?.mimeType || effectiveReferenceImage?.mimeType,
                    source: selectedFirstFrameReference?.source || effectiveReferenceImage?.source || '',
                };
        const referenceAutoConsentForRequest = shouldAutoConsentReferenceImage(referenceForRequest);

        // Scenario 1: User is REPLYING to a Plan
        if (activePlan) {
            let loadingMsgId = null;
            let stopThinkingTicker = null;
            const userReplyMsg = {
                id: Date.now(),
                type: 'user_reply',
                prompt: inputPrompt,
                timestamp: toTimestamp()
            };

            // Add Reply first. Refined prompt and loading are appended after preview.
            setChats(prev => prev.map(chat => {
                if (chat.id === currentChatId) {
                    return { ...chat, messages: [...chat.messages, userReplyMsg] };
                }
                return chat;
            }));

            setIsGenerating(true);
            setPrompt('');
            setQuickChips([]);

            try {
                const shouldGenerateFirstFrame = !options.bypassFirstFrameGeneration && shouldRouteToFirstFrameGeneration({
                    value: inputPrompt,
                    hasReference: Boolean(referenceImage?.gcsUri || firstFrameCandidates.length > 0),
                    approvalStatus: firstFrameApproval?.status,
                    approvalExpiresAt: firstFrameApproval?.expiresAt,
                    awaitingFirstFrameConfirmation,
                    nowMs,
                });
                if (shouldGenerateFirstFrame) {
                    const candidates = await generateFirstFrameCandidates({
                        prompt: activePlan.originalPrompt,
                        userResponse: inputPrompt,
                        previousPlan: activePlan.content,
                        ratioValue: ratio,
                    });
                    const approvalState = createFirstFrameApprovalState({
                        originalPrompt: activePlan.originalPrompt,
                        planContent: activePlan.content,
                    });
                    setFirstFrameCandidates(candidates);
                    setReferenceImage(null);
                    setFirstFrameApproval(approvalState);
                    setChats((prev) => prev.map((chat) => {
                        if (chat.id !== currentChatId) return chat;
                        const baseId = Date.now() + Math.floor(Math.random() * 1000);
                        const candidateMessages = candidates.map((candidate, idx) => ({
                            id: baseId + idx + 1,
                            type: 'video',
                            prompt: `Nano Banana first-frame preview ${candidate.templateVariant}`,
                            isGenerating: false,
                            imageUrl: candidate.previewUrl || null,
                            ratio,
                            generationTimeline: [
                                createGenerationState(
                                    `Frame ${candidate.templateVariant} generated (model ${candidate.modelId || 'unknown'}).`,
                                    'success'
                                ),
                            ],
                            timestamp: toTimestamp(),
                        }));
                        return {
                            ...chat,
                            messages: [
                                ...chat.messages,
                                ...candidateMessages,
                                {
                                    id: baseId + candidates.length + 2,
                                    type: 'agent_plan',
                                    text: [
                                        '**Plan**: I generated A/B first-frame previews using Nano Banana.',
                                        '**Question**: Pick the winner (Frame A or Frame B) to use as the reference frame.',
                                    ].join('\n\n'),
                                    thinkingLine: 'A/B first-frame previews ready.',
                                    firstFrameApproval: {
                                        status: approvalState.status,
                                        expiresAt: approvalState.expiresAt,
                                    },
                                    timestamp: toTimestamp(),
                                },
                            ],
                        };
                    }));
                    setQuickChips(
                        candidates.length > 1
                            ? ['Use frame A', 'Use frame B', 'Regenerate first frame']
                            : ['Use this first frame', 'Regenerate first frame', 'Skip first frame']
                    );
                    return;
                }

                const preview = await generateVideo({
                    prompt: activePlan.originalPrompt,
                    userResponse: inputPrompt,
                    previousPlan: activePlan.content,
                    conversationId: currentChatId,
                    previewOnly: true,
                    model,
                    ratio,
                    durationSeconds: parseInt(duration, 10),
                    resolution,
                    promptEnhancement: false,
                    watermark,
                    skillIds: selectedSkillIds,
                    intentHint,
                    agentMode: routeAgentMode,
                    competitorSearch: effectiveCompetitorSearch,
                    voiceStyle,
                    referenceImageUri: referenceForRequest?.gcsUri || '',
                    referenceImageMimeType: referenceForRequest?.mimeType || '',
                    referenceImageAutoConsent: referenceAutoConsentForRequest,
                    getToken,
                });

                if (preview?.type === 'plan') {
                    setChats(prev => prev.map(chat => {
                        if (chat.id !== currentChatId) return chat;
                        const nextMessages = [...chat.messages];
                        nextMessages.push(buildAgentPlanMessage(preview));
                        return { ...chat, messages: nextMessages };
                    }));
                    setActivePlan({ originalPrompt: activePlan.originalPrompt, content: preview.content || activePlan.content });
                    setQuickChips(
                        Array.isArray(preview.chips) && preview.chips.length > 0
                            ? preview.chips.slice(0, maxQuickChipCount)
                            : ['Option A', 'Option B', 'Just generate']
                    );
                    return;
                }

                if (preview?.type === 'answer') {
                    setChats(prev => prev.map(chat => {
                        if (chat.id !== currentChatId) return chat;
                        const nextMessages = [...chat.messages];
                        nextMessages.push({
                            id: Date.now() + 1,
                            type: 'agent_answer',
                            text: preview.content || '',
                            thinkingLine: preview.thinking || '',
                            timestamp: toTimestamp(),
                        });
                        return { ...chat, messages: nextMessages };
                    }));
                    setQuickChips(
                        Array.isArray(preview.chips) && preview.chips.length > 0
                            ? preview.chips.slice(0, maxQuickChipCount)
                            : ['Just generate', 'Add one detail', 'Ask another question']
                    );
                    return;
                }

                const refinedPromptText = preview?.refinedPrompt || preview?.content?.replace('**Refined Prompt**', '').trim();
                const refinedMsgId = Date.now() + 1;
                loadingMsgId = Date.now() + 2;

                setChats(prev => prev.map(chat => {
                    if (chat.id === currentChatId) {
                        const nextMessages = [...chat.messages];
                        if (refinedPromptText) {
                            nextMessages.push({
                                id: refinedMsgId,
                                type: 'refined_prompt',
                                text: refinedPromptText,
                                timestamp: toTimestamp()
                            });
                        }
                        nextMessages.push({
                            id: loadingMsgId,
                            type: 'video',
                            prompt: "Generating final video...",
                            isGenerating: true,
                            statusText: 'Refining your brief...',
                            videoUrl: null,
                            ratio,
                            refinedPrompt: refinedPromptText || '',
                            variantGroupKey: normalizeVariantGroupKey(refinedPromptText || activePlan.originalPrompt),
                            generationTimeline: [createGenerationState('Refining your brief...', 'running')],
                            timestamp: toTimestamp()
                        });
                        return { ...chat, messages: nextMessages };
                    }
                    return chat;
                }));
                stopThinkingTicker = startThinkingTicker(
                    currentChatId,
                    loadingMsgId,
                    [
                        'Refining your brief...',
                        'Applying camera and scene plan...',
                        'Preparing render prompt...',
                        'Submitting render job...',
                        'Rendering your final video...',
                    ],
                    {
                        waitStages: [
                            'Render in progress on model...',
                            'Polling for output...',
                            'Finalizing output package...',
                        ],
                        intervalMs: 1800,
                        includeElapsed: false,
                    }
                );
                const totalRequestedSeconds = Math.max(4, Math.min(30, Number(targetLength || parseInt(duration, 10) || 4)));
                const shotDurations = totalRequestedSeconds > 8 ? buildShotDurations(totalRequestedSeconds) : [totalRequestedSeconds];
                const basePrompt = refinedPromptText || activePlan.originalPrompt;

                if (shotDurations.length === 1) {
                    const result = await generateVideo({
                        prompt: activePlan.originalPrompt,
                        userResponse: inputPrompt,
                        previousPlan: activePlan.content,
                        conversationId: currentChatId,
                        refinedPrompt: refinedPromptText,
                        model,
                        ratio,
                        durationSeconds: shotDurations[0],
                        resolution,
                        promptEnhancement: false, // Already enhanced by agent flow
                        watermark,
                        skillIds: selectedSkillIds,
                        intentHint,
                        agentMode: routeAgentMode,
                        competitorSearch: effectiveCompetitorSearch,
                        voiceStyle,
                        referenceImageUri: referenceForRequest?.gcsUri || '',
                        referenceImageMimeType: referenceForRequest?.mimeType || '',
                        referenceImageAutoConsent: referenceAutoConsentForRequest,
                        getToken,
                    });
                    if (result?.type === 'plan') {
                        setChats(prev => prev.map(chat => {
                            if (chat.id !== currentChatId) return chat;
                            const filtered = chat.messages.filter((msg) => msg.id !== loadingMsgId);
                            filtered.push(buildAgentPlanMessage(result));
                            return { ...chat, messages: filtered };
                        }));
                        setActivePlan({ originalPrompt: activePlan.originalPrompt, content: result.content || activePlan.content });
                        setQuickChips(
                            Array.isArray(result.chips) && result.chips.length > 0
                                ? result.chips.slice(0, maxQuickChipCount)
                                : ['Option A', 'Option B', 'Just generate']
                        );
                        return;
                    }
                    if (result?.type === 'answer') {
                        setChats(prev => prev.map(chat => {
                            if (chat.id !== currentChatId) return chat;
                            const filtered = chat.messages.filter((msg) => msg.id !== loadingMsgId);
                            filtered.push({
                                id: Date.now() + 3,
                                type: 'agent_answer',
                                text: result.content || '',
                                thinkingLine: result.thinking || '',
                                timestamp: toTimestamp(),
                            });
                            return { ...chat, messages: filtered };
                        }));
                        setQuickChips(
                            Array.isArray(result.chips) && result.chips.length > 0
                                ? result.chips.slice(0, maxQuickChipCount)
                                : ['Just generate', 'Add one detail', 'Ask another question']
                        );
                        return;
                    }
                    const playableVideoUrl = await resolvePlayableVideoUrl(result.videoUrl);

                    // Update Loading Msg with Video Result
                    setChats(prev => prev.map(chat => {
                        if (chat.id === currentChatId) {
                            return {
                                ...chat,
                                messages: chat.messages.map(msg =>
                                    msg.id === loadingMsgId
                                        ? {
                                            ...msg,
                                            isGenerating: false,
                                            requestId: result.requestId,
                                            rating: result.rating ?? null,
                                            videoUrl: playableVideoUrl,
                                            videoSourceUri: result.videoSourceUri,
                                            imageUrl: result.imageUrl,
                                            generatedText: result.generatedText || { title: result.title, description: result.description },
                                            refinedPrompt: refinedPromptText || '',
                                            generationTimeline: [
                                                ...(msg.generationTimeline || []),
                                                createGenerationState('Video generated successfully.', 'success'),
                                            ],
                                        }
                                        : msg
                                )
                            };
                        }
                        return chat;
                    }));
                } else {
                    appendGenerationState(currentChatId, loadingMsgId, `Batch queue started (${shotDurations.length} shots).`, 'running');
                    const shots = [];
                    let shotStart = 0;
                    for (let i = 0; i < shotDurations.length; i += 1) {
                        const shotDuration = shotDurations[i];
                        const shotPrompt = [
                            `Shot ${i + 1}/${shotDurations.length}.`,
                            basePrompt,
                            `Keep continuity with same characters, styling, and lighting.`,
                        ].filter(Boolean).join('\n');
                        shots.push({
                            index: i + 1,
                            durationSeconds: shotDuration,
                            prompt: shotPrompt,
                            status: 'queued',
                            videoUrl: null,
                            videoSourceUri: null,
                            error: null,
                        });
                        shotStart += shotDuration;
                    }
                    updateMessageById(currentChatId, loadingMsgId, (msg) => ({
                        ...msg,
                        targetLengthSeconds: totalRequestedSeconds,
                        stitchTransition,
                        shots,
                        batchProgress: { total: shots.length, completed: 0, failed: 0 },
                    }));

                    const generationTasks = shots.map((shot) => (async () => {
                        updateMessageById(currentChatId, loadingMsgId, (msg) => ({
                            ...msg,
                            shots: (msg.shots || []).map((item) => (item.index === shot.index ? { ...item, status: 'running' } : item)),
                        }));
                        try {
                            const shotResult = await generateVideo({
                                prompt: activePlan.originalPrompt,
                                userResponse: `Generate only shot ${shot.index}/${shotDurations.length}. ${inputPrompt}`,
                                previousPlan: activePlan.content,
                                conversationId: currentChatId,
                                refinedPrompt: shot.prompt,
                                model,
                                ratio,
                                durationSeconds: shot.durationSeconds,
                                resolution,
                                promptEnhancement: false,
                                watermark,
                                skillIds: selectedSkillIds,
                                intentHint,
                                agentMode: routeAgentMode,
                                competitorSearch: effectiveCompetitorSearch,
                                voiceStyle,
                                referenceImageUri: referenceForRequest?.gcsUri || '',
                                referenceImageMimeType: referenceForRequest?.mimeType || '',
                                referenceImageAutoConsent: referenceAutoConsentForRequest,
                                getToken,
                            });
                            const playableUrl = await resolvePlayableVideoUrl(shotResult.videoUrl);
                            updateMessageById(currentChatId, loadingMsgId, (msg) => {
                                const nextShots = (msg.shots || []).map((item) => (
                                    item.index === shot.index
                                        ? {
                                            ...item,
                                            status: 'done',
                                            requestId: shotResult.requestId,
                                            videoUrl: playableUrl,
                                            videoSourceUri: shotResult.videoSourceUri,
                                            error: null,
                                        }
                                        : item
                                ));
                                const completed = nextShots.filter((item) => item.status === 'done').length;
                                const failed = nextShots.filter((item) => item.status === 'failed').length;
                                return {
                                    ...msg,
                                    shots: nextShots,
                                    batchProgress: { total: nextShots.length, completed, failed },
                                };
                            });
                            return {
                                ...shot,
                                status: 'done',
                                requestId: shotResult.requestId,
                                videoUrl: playableUrl,
                                videoSourceUri: shotResult.videoSourceUri,
                            };
                        } catch (shotError) {
                            updateMessageById(currentChatId, loadingMsgId, (msg) => {
                                const nextShots = (msg.shots || []).map((item) => (
                                    item.index === shot.index
                                        ? {
                                            ...item,
                                            status: 'failed',
                                            error: shotError?.message || 'Shot failed',
                                        }
                                        : item
                                ));
                                const completed = nextShots.filter((item) => item.status === 'done').length;
                                const failed = nextShots.filter((item) => item.status === 'failed').length;
                                return {
                                    ...msg,
                                    shots: nextShots,
                                    batchProgress: { total: nextShots.length, completed, failed },
                                };
                            });
                            return {
                                ...shot,
                                status: 'failed',
                                error: shotError?.message || 'Shot failed',
                            };
                        }
                    })());

                    const resolvedShots = await Promise.all(generationTasks);
                    const completedShots = resolvedShots.filter((shot) => shot.status === 'done' && shot.videoSourceUri);
                    if (completedShots.length !== shotDurations.length) {
                        throw new Error('One or more shots failed. Use "Regenerate shot" to retry specific clips.');
                    }
                    appendGenerationState(currentChatId, loadingMsgId, `Stitching ${completedShots.length} shots (${stitchTransition}).`, 'running');
                    const stitched = await stitchVideos({
                        videoUris: completedShots.map((shot) => shot.videoSourceUri),
                        transition: stitchTransition,
                        getToken,
                    });
                    const stitchedPlayableUrl = await resolvePlayableVideoUrl(stitched.videoUrl);
                    updateMessageById(currentChatId, loadingMsgId, (msg) => ({
                        ...msg,
                        isGenerating: false,
                        videoUrl: stitchedPlayableUrl,
                        videoSourceUri: stitched.stitchedUri,
                        generatedText: { title: `Auto-stitched ${totalRequestedSeconds}s video`, description: `Transition: ${stitchTransition}` },
                        generationTimeline: [
                            ...(msg.generationTimeline || []),
                            createGenerationState(`Stitched ${completedShots.length} shots into final video.`, 'success'),
                        ],
                    }));
                }
                // Reset Plan
                setActivePlan(null);
                if (decisionIntent === 'skip') {
                    setReferenceImage(null);
                    setFirstFrameApproval(null);
                    setFirstFrameCandidates([]);
                } else if ((selectedFirstFrameReference?.source === 'first_frame' || referenceImage?.source === 'first_frame') && (decisionIntent === 'approve' || firstFrameApproval?.status === 'approved')) {
                    setFirstFrameApproval(null);
                    setFirstFrameCandidates([]);
                }
                upsertPromptTemplate({
                    name: `Successful ${toTimestamp()}`,
                    promptText: refinedPromptText || activePlan.originalPrompt,
                });

            } catch (error) {
                console.error("Failed to generate video (Phase 2):", error);
                maybeShowBillingModal(error);
                const errorMessage = error?.message || "Failed to generate video. Please try again.";
                if (!loadingMsgId) {
                    setChats(prev => prev.map(chat => {
                        if (chat.id !== currentChatId) return chat;
                        return {
                            ...chat,
                            messages: [
                                ...chat.messages,
                                {
                                    id: Date.now(),
                                    type: 'agent_answer',
                                    text: errorMessage,
                                    thinkingLine: 'Generation failed.',
                                    timestamp: toTimestamp(),
                                },
                            ],
                        };
                    }));
                } else {
                    setChats(prev => prev.map(chat => {
                        if (chat.id === currentChatId) {
                            return {
                                ...chat,
                                messages: chat.messages.map(msg =>
                                    msg.id === loadingMsgId
                                        ? {
                                            ...msg,
                                            isGenerating: false,
                                            error: errorMessage,
                                            errorDetails: {
                                                category: inferErrorCategory(error),
                                                statusCode: error?.statusCode || null,
                                                retryable: Boolean(error?.retryable),
                                            },
                                            generationTimeline: [
                                                ...(msg.generationTimeline || []),
                                                createGenerationState('Generation failed.', 'error'),
                                            ],
                                        }
                                        : msg
                                )
                            };
                        }
                        return chat;
                    }));
                }
            } finally {
                if (stopThinkingTicker) stopThinkingTicker();
                setIsGenerating(false);
                refreshSubscriptionUsage();
            }
            return;
        }

        // Scenario 2: New Request (First Turn)
        if (!options.bypassFirstFrameGeneration && shouldRouteToFirstFrameGeneration({
            value: inputPrompt,
            hasReference: Boolean(referenceImage?.gcsUri || firstFrameCandidates.length > 0),
            approvalStatus: firstFrameApproval?.status,
            approvalExpiresAt: firstFrameApproval?.expiresAt,
            awaitingFirstFrameConfirmation,
            nowMs,
        })) {
            setIsGenerating(true);
            setPrompt('');
            setQuickChips([]);
            try {
                const candidates = await generateFirstFrameCandidates({
                    prompt: inputPrompt,
                    userResponse: '',
                    previousPlan: '',
                    ratioValue: ratio,
                });
                const approvalState = createFirstFrameApprovalState({
                    originalPrompt: inputPrompt,
                    planContent: 'A/B first-frame previews generated. Waiting for winner selection before render.',
                });
                setFirstFrameCandidates(candidates);
                setReferenceImage(null);
                setFirstFrameApproval(approvalState);
                const baseMessageId = Date.now();
                setChats((prev) => prev.map((chat) => {
                    if (chat.id !== currentChatId) return chat;
                    const nextMessages = [...chat.messages];
                    nextMessages.push({
                        id: baseMessageId,
                        type: 'user_reply',
                        prompt: inputPrompt,
                        timestamp: toTimestamp(),
                    });
                    candidates.forEach((candidate, idx) => {
                        nextMessages.push({
                            id: baseMessageId + idx + 1,
                            type: 'video',
                            prompt: `Nano Banana first-frame preview ${candidate.templateVariant}`,
                            isGenerating: false,
                            imageUrl: candidate.previewUrl || null,
                            ratio,
                            generationTimeline: [
                                createGenerationState(
                                    `Frame ${candidate.templateVariant} generated (model ${candidate.modelId || 'unknown'}).`,
                                    'success'
                                ),
                            ],
                            timestamp: toTimestamp(),
                        });
                    });
                    nextMessages.push({
                        id: baseMessageId + candidates.length + 2,
                        type: 'agent_plan',
                        text: [
                            '**Plan**: I generated A/B first-frame previews using Nano Banana.',
                            '**Question**: Pick Frame A or Frame B as the winner before final render.',
                        ].join('\n\n'),
                        thinkingLine: 'A/B first-frame previews ready.',
                        firstFrameApproval: {
                            status: approvalState.status,
                            expiresAt: approvalState.expiresAt,
                        },
                        timestamp: toTimestamp(),
                    });
                    return { ...chat, messages: nextMessages };
                }));
                setActivePlan({
                    originalPrompt: inputPrompt,
                    content: 'A/B first-frame previews generated. Confirm winner variant to use as reference frame for final video generation.',
                });
                setQuickChips(
                    candidates.length > 1
                        ? ['Use frame A', 'Use frame B', 'Regenerate first frame']
                        : ['Use this first frame', 'Regenerate first frame', 'Skip first frame']
                );
            } catch (error) {
                const message = error?.message || 'Failed to generate first frame.';
                const baseMessageId = Date.now();
                setChats((prev) => prev.map((chat) => {
                    if (chat.id !== currentChatId) return chat;
                    const nextMessages = [...chat.messages];
                    nextMessages.push({
                        id: baseMessageId,
                        type: 'user_reply',
                        prompt: inputPrompt,
                        timestamp: toTimestamp(),
                    });
                    nextMessages.push({
                        id: baseMessageId + 1,
                        type: 'agent_answer',
                        text: message,
                        thinkingLine: 'First-frame generation failed.',
                        timestamp: toTimestamp(),
                    });
                    return { ...chat, messages: nextMessages };
                }));
            } finally {
                setIsGenerating(false);
                refreshSubscriptionUsage();
            }
            return;
        }

        const newMsgId = Date.now();
        const newMessage = {
            id: newMsgId,
            type: 'video', // Default container
            prompt: inputPrompt,
            isGenerating: true,
            statusText: 'Understanding your request...',
            videoUrl: null,
            imageUrl: null,
            generatedText: null,
            ratio,
            targetLengthSeconds: Math.max(4, Math.min(30, Number(targetLength || 4))),
            variantGroupKey: normalizeVariantGroupKey(inputPrompt),
            generationTimeline: [createGenerationState('Understanding your request...', 'running')],
            timestamp: toTimestamp()
        };

        // Add Initial Message
        setChats(prev => prev.map(chat => {
            if (chat.id === currentChatId) {
                const newTitle = chat.messages.length === 0
                    ? (inputPrompt.length > 30 ? inputPrompt.substring(0, 30) + '...' : inputPrompt)
                    : chat.title;
                return { ...chat, title: newTitle, messages: [...chat.messages, newMessage] };
            }
            return chat;
        }));

        setIsGenerating(true);
        setPrompt('');
        setQuickChips([]);
        const stopThinkingTicker = startThinkingTicker(
            currentChatId,
            newMsgId,
            [
                'Understanding your request...',
                'Classifying your goal and workflow...',
                'Researching useful context...',
                'Grounded search: collecting trusted sources...',
                'Collection search: finding person references...',
                'Collection filter: removing non-person images...',
                'Preparing direction options...',
                'Drafting plan and clarifying questions...',
            ],
            {
                waitStages: [
                    'Still validating source quality...',
                    'Still ranking person-first references...',
                    'Still finalizing direction options...',
                ],
                intervalMs: 1700,
                includeElapsed: false,
            }
        );

        try {
            const result = await generateVideo({
                prompt: inputPrompt,
                conversationId: currentChatId,
                model,
                ratio,
                durationSeconds: Math.min(8, Math.max(4, Number(targetLength || parseInt(duration, 10) || 4))),
                resolution,
                promptEnhancement: false,
                watermark,
                skillIds: selectedSkillIds,
                intentHint,
                agentMode: routeAgentMode,
                competitorSearch: effectiveCompetitorSearch,
                voiceStyle,
                referenceImageUri: referenceForRequest?.gcsUri || '',
                referenceImageMimeType: referenceForRequest?.mimeType || '',
                referenceImageAutoConsent: referenceAutoConsentForRequest,
                getToken,
            });
            const playableVideoUrl = await resolvePlayableVideoUrl(result.videoUrl);

            if (result.type === 'answer') {
                setChats(prev => prev.map(chat => {
                    if (chat.id !== currentChatId) return chat;
                    const updatedMessages = chat.messages.map(msg =>
                        msg.id === newMsgId
                            ? {
                                ...msg,
                                isGenerating: false,
                                generationTimeline: [
                                    ...(msg.generationTimeline || []),
                                    createGenerationState('Answered directly.', 'info'),
                                ],
                            }
                            : msg
                    );
                    updatedMessages.push({
                        id: Date.now(),
                        type: 'agent_answer',
                        text: result.content || '',
                        thinkingLine: result.thinking || '',
                        timestamp: toTimestamp(),
                    });
                    return { ...chat, messages: updatedMessages };
                }));
                setQuickChips(
                    Array.isArray(result.chips) && result.chips.length > 0
                        ? result.chips.slice(0, maxQuickChipCount)
                        : ['Create a product ad', 'Create a meme short', 'Just generate']
                );
            } else if (result.type === 'plan') {
                // Agent wants clarification
                setChats(prev => prev.map(chat => {
                    if (chat.id === currentChatId) {
                        // 1. Stop loading on user prompt
                        const updatedMessages = chat.messages.map(msg =>
                            msg.id === newMsgId
                                ? {
                                    ...msg,
                                    isGenerating: false,
                                    generationTimeline: [
                                        ...(msg.generationTimeline || []),
                                        createGenerationState('Clarification requested.', 'info'),
                                    ],
                                }
                                : msg
                        );
                        // 2. Add Plan Message
                        updatedMessages.push(buildAgentPlanMessage(result));
                        return { ...chat, messages: updatedMessages };
                    }
                    return chat;
                }));

                setActivePlan({ originalPrompt: inputPrompt, content: result.content });
                setQuickChips(
                    Array.isArray(result.chips) && result.chips.length > 0
                        ? result.chips.slice(0, maxQuickChipCount)
                        : ['Option A', 'Option B', 'Just generate']
                );
            } else {
                // Generated Video Directly
                setChats(prev => prev.map(chat => {
                    if (chat.id === currentChatId) {
                        return {
                            ...chat,
                            messages: chat.messages.map(msg =>
                                msg.id === newMessage.id
                                    ? {
                                        ...msg,
                                        isGenerating: false,
                                        requestId: result.requestId,
                                        rating: result.rating ?? null,
                                        videoUrl: playableVideoUrl,
                                        videoSourceUri: result.videoSourceUri,
                                        imageUrl: result.imageUrl,
                                        generatedText: result.generatedText || { title: result.title, description: result.description },
                                        generationTimeline: [
                                            ...(msg.generationTimeline || []),
                                            createGenerationState('Video generated successfully.', 'success'),
                                        ],
                                    }
                                    : msg
                            )
                        };
                    }
                    return chat;
                }));
                upsertPromptTemplate({
                    name: `Successful ${toTimestamp()}`,
                    promptText: result?.refinedPrompt || inputPrompt,
                });
            }

        } catch (error) {
            console.error("Failed to generate video:", error);
            maybeShowBillingModal(error);
            const errorMessage = error.message || "Failed to generate video. Please try again.";

            setChats(prev => prev.map(chat => {
                if (chat.id === currentChatId) {
                    // Update the loading message to be an error message (text) instead of a broken video
                    const updatedMessages = chat.messages.map(msg =>
                        msg.id === newMessage.id
                            ? {
                                ...msg,
                                isGenerating: false,
                                error: errorMessage,
                                errorDetails: {
                                    category: inferErrorCategory(error),
                                    statusCode: error?.statusCode || null,
                                    retryable: Boolean(error?.retryable),
                                },
                                generationTimeline: [
                                    ...(msg.generationTimeline || []),
                                    createGenerationState('Generation failed.', 'error'),
                                ],
                            }
                            : msg
                    );
                    return { ...chat, messages: updatedMessages };
                }
                return chat;
            }));
        } finally {
            stopThinkingTicker();
            setIsGenerating(false);
            refreshSubscriptionUsage();
        }
    };

    const openNanoPromptComposer = ({ item = {}, sourceTitle = '' } = {}) => {
        const normalizedItem = item && typeof item === 'object' ? item : null;
        if (!normalizedItem) return;
        const resolvedSourceTitle = String(
            sourceTitle ||
            normalizedItem?.title ||
            'selected reference'
        ).trim();
        setNanoPromptComposer({
            open: true,
            item: normalizedItem,
            sourceTitle: resolvedSourceTitle,
            value: '',
        });
    };

    const closeNanoPromptComposer = () => {
        setNanoPromptComposer({
            open: false,
            item: null,
            sourceTitle: '',
            value: '',
        });
    };

    const handleQuickReply = (chipValue) => {
        if (isGenerating) return;
        const buildActiveReferenceCollectionItem = () => {
            const activeReferenceGcsUri = String(referenceImage?.gcsUri || '').trim();
            const activeReferencePreview = String(
                referenceImage?.previewUrl ||
                referenceImage?.serverPreviewUrl ||
                ''
            ).trim();
            if (!activeReferenceGcsUri && !activeReferencePreview) return null;
            return {
                title: 'Active reference image',
                url: activeReferenceGcsUri || activeReferencePreview,
                imageGcsUri: activeReferenceGcsUri,
                previewImageUrl: activeReferencePreview,
                imageMimeType: String(referenceImage?.mimeType || 'image/jpeg').trim(),
                imageSource: String(referenceImage?.source || 'active_reference').trim(),
            };
        };
        if (chipValue === 'Just generate') {
            onGenerate('Just generate using your best judgment based on our discussion.');
            return;
        }
        if (chipValue === 'Use this first frame') {
            onGenerate('Approve this frame and render the final video now.', {
                firstFrameDecisionOverride: 'approve',
                bypassFirstFrameGeneration: true,
            });
            return;
        }
        if (chipValue === 'Use frame A') {
            onGenerate('Use frame A and render now.', {
                firstFrameDecisionOverride: 'approve',
                firstFrameVariantOverride: 'A',
                bypassFirstFrameGeneration: true,
            });
            return;
        }
        if (chipValue === 'Use frame B') {
            onGenerate('Use frame B and render now.', {
                firstFrameDecisionOverride: 'approve',
                firstFrameVariantOverride: 'B',
                bypassFirstFrameGeneration: true,
            });
            return;
        }
        if (chipValue === 'Regenerate first frame') {
            onGenerate('Regenerate first frame with Nano Banana so I can compare.');
            return;
        }
        if (chipValue === 'Generate another similar image' || chipValue === 'Recreate similar image') {
            const activeItem = buildActiveReferenceCollectionItem();
            if (activeItem) {
                handleSelectCollectionImage({ item: activeItem, action: 'generate_similar' });
                return;
            }
            onGenerate('Regenerate first frame with Nano Banana so I can compare.');
            return;
        }
        if (chipValue === 'Adjust Nano Banana prompt') {
            const activeItem = buildActiveReferenceCollectionItem();
            if (!activeItem) {
                setShareStatus('Select a reference image first, then adjust Nano Banana prompt.');
                setTimeout(() => setShareStatus(''), 2800);
                return;
            }
            openNanoPromptComposer({
                item: activeItem,
                sourceTitle: String(activeItem?.title || 'active reference').trim(),
            });
            return;
        }
        if (chipValue === 'Skip first frame') {
            onGenerate('Skip first frame and generate the final video now.');
            return;
        }
        if (chipValue === 'Generate final video now') {
            onGenerate('Approve this frame and render the final video now.', {
                firstFrameDecisionOverride: 'approve',
                bypassFirstFrameGeneration: true,
            });
            return;
        }
        onGenerate(chipValue);
    };

    const handleFirstFrameAction = (action) => {
        if (isGenerating) return;
        if (action === 'use_a' || action === 'use_b') {
            const variant = action === 'use_a' ? 'A' : 'B';
            onGenerate(`Use frame ${variant} and render the final video now.`, {
                firstFrameDecisionOverride: 'approve',
                firstFrameVariantOverride: variant,
                bypassFirstFrameGeneration: true,
            });
            return;
        }
        if (action === 'approve') {
            onGenerate('Approve this frame and render the final video now.', {
                firstFrameDecisionOverride: 'approve',
                bypassFirstFrameGeneration: true,
            });
            return;
        }
        if (action === 'reject') {
            setFirstFrameApproval((prev) => (
                prev
                    ? { ...prev, status: 'rejected', rejectedAt: new Date().toISOString() }
                    : prev
            ));
            setReferenceImage(null);
            appendAgentAnswerEvent({
                eventType: 'first_frame_rejected',
                thinkingLine: 'First frame rejected.',
                text: 'I kept both frame drafts but render is blocked. Regenerate first frame or skip first frame to continue.',
            });
            return;
        }
        if (action === 'skip') {
            onGenerate('Skip first frame and generate the final video now.', {
                firstFrameDecisionOverride: 'skip',
                bypassFirstFrameGeneration: true,
            });
        }
    };

    const startThinkingTicker = (chatId, messageId, stages, options = {}) => {
        if (!Array.isArray(stages) || stages.length === 0) return () => { };
        const waitStages = Array.isArray(options?.waitStages) ? options.waitStages.filter(Boolean) : [];
        const intervalMs = Math.max(800, Number(options?.intervalMs || 1500));
        const includeElapsed = options?.includeElapsed === true;
        const startedAtMs = Date.now();
        let stageIndex = 0;
        let waitIndex = 0;

        const nextStatusText = () => {
            if (stageIndex < stages.length) {
                const value = String(stages[stageIndex] || '').trim();
                stageIndex += 1;
                return value;
            }
            if (waitStages.length === 0) {
                return String(stages[stages.length - 1] || '').trim();
            }
            const base = String(waitStages[waitIndex % waitStages.length] || '').trim();
            waitIndex += 1;
            if (!base) return '';
            if (!includeElapsed) return base;
            const elapsedSeconds = Math.max(1, Math.floor((Date.now() - startedAtMs) / 1000));
            return `${base} (${elapsedSeconds}s)`;
        };

        const applyStage = () => {
            const statusText = nextStatusText();
            if (!statusText) return;
            appendGenerationState(chatId, messageId, statusText, 'running');
        };

        applyStage();
        const intervalId = setInterval(() => {
            applyStage();
        }, intervalMs);
        return () => clearInterval(intervalId);
    };

    const fileToDataUrl = (file) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });

    const SUPPORTED_REFERENCE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const SUPPORTED_REFERENCE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

    const isSupportedReferenceUpload = (file) => {
        if (!file) return false;
        const mimeType = String(file.type || '').trim().toLowerCase();
        const extension = String(file.name || '')
            .trim()
            .toLowerCase()
            .split('.')
            .pop() || '';
        const mimeSupported = mimeType ? SUPPORTED_REFERENCE_MIME_TYPES.has(mimeType) : false;
        const extensionSupported = extension ? SUPPORTED_REFERENCE_EXTENSIONS.has(extension) : false;
        return mimeSupported || extensionSupported;
    };

    const handleImageUpload = async (file) => {
        try {
            if (!isSupportedReferenceUpload(file)) {
                setShareStatus('Unsupported image format. Use JPG, PNG, or WebP.');
                setTimeout(() => setShareStatus(''), 3200);
                return null;
            }
            setIsUploadingImage(true);
            const dataUrl = await fileToDataUrl(file);
            const uploaded = await uploadReferenceImage({
                dataUrl,
                fileName: file.name,
                mimeType: file.type || 'image/jpeg',
                getToken,
            });
            const uploadedReference = {
                gcsUri: uploaded.gcsUri,
                // Use local data URL for immediate preview so it does not depend on auth-protected image endpoint.
                previewUrl: dataUrl,
                serverPreviewUrl: uploaded.previewUrl,
                mimeType: uploaded.mimeType || file.type || 'image/jpeg',
                source: 'uploaded',
            };
            setReferenceImage(uploadedReference);
            setFirstFrameApproval(null);
            setFirstFrameCandidates([]);
            return uploadedReference;
        } catch (error) {
            console.error('Reference image upload failed:', error);
            setShareStatus('Image upload failed.');
            setTimeout(() => setShareStatus(''), 3000);
            return null;
        } finally {
            setIsUploadingImage(false);
        }
    };

    const handleClearReferenceImage = () => {
        setReferenceImage(null);
        setFirstFrameApproval(null);
        setFirstFrameCandidates([]);
    };

    const resolveCollectionReferenceAsset = async ({
        collectionItem = {},
        sourceTitle = '',
        sourceUrl = '',
        previewImageUrl = '',
        fallbackMimeType = 'image/jpeg',
    } = {}) => {
        const imageGcsUri = String(collectionItem?.imageGcsUri || collectionItem?.gcsUri || '').trim();
        if (imageGcsUri) {
            return {
                gcsUri: imageGcsUri,
                previewUrl: previewImageUrl,
                serverPreviewUrl: previewImageUrl,
                mimeType: fallbackMimeType,
                modelId: String(collectionItem?.imageSource || '').trim(),
                templateVariant: normalizeFirstFrameVariant(collectionItem?.templateVariant || ''),
            };
        }
        const imported = await importReferenceImageFromUrl({
            imageUrl: previewImageUrl,
            sourceUrl,
            title: sourceTitle,
            getToken,
        });
        const importedPreviewUrl =
            imported?.previewCdnUrl ||
            imported?.compressedPreviewUrl ||
            imported?.previewUrl ||
            previewImageUrl;
        return {
            gcsUri: String(imported?.gcsUri || '').trim(),
            previewUrl: importedPreviewUrl,
            serverPreviewUrl: String(imported?.previewUrl || '').trim(),
            mimeType: String(imported?.mimeType || fallbackMimeType).trim(),
            modelId: String(imported?.modelId || collectionItem?.imageSource || 'web-reference-import').trim(),
            templateVariant: normalizeFirstFrameVariant(imported?.templateVariant || collectionItem?.templateVariant || ''),
        };
    };

    const handleSelectCollectionImage = async ({
        item = {},
        action = 'use',
        customPromptOverride,
    } = {}) => {
        const normalizedAction = String(action || 'use').trim().toLowerCase();
        const actionMode = normalizedAction === 'generate_similar' || normalizedAction === 'generate_similar_custom_prompt'
            ? normalizedAction
            : 'use';
        const collectionItem = item && typeof item === 'object' ? item : {};
        const sourceTitle = String(collectionItem?.title || 'Selected reference').trim();
        const sourceUrl = String(collectionItem?.url || '').trim();
        const previewImageUrl = resolveCollectionPreviewImageUrl(collectionItem);
        const fallbackMimeType = String(collectionItem?.imageMimeType || collectionItem?.mimeType || 'image/jpeg').trim() || 'image/jpeg';
        const hasInlineGcsImage = Boolean(String(collectionItem?.imageGcsUri || collectionItem?.gcsUri || '').trim());
        if (!hasInlineGcsImage && !previewImageUrl) {
            setShareStatus('No preview image is available for this reference.');
            setTimeout(() => setShareStatus(''), 2800);
            return;
        }
        let customNanoPrompt = '';
        if (actionMode === 'generate_similar_custom_prompt') {
            if (typeof customPromptOverride === 'string') {
                customNanoPrompt = String(customPromptOverride || '').trim();
            } else {
                openNanoPromptComposer({ item: collectionItem, sourceTitle });
                return;
            }
        }

        let generationMessageId = '';
        try {
            setIsUploadingImage(true);
            const resolvedReference = await resolveCollectionReferenceAsset({
                collectionItem,
                sourceTitle,
                sourceUrl,
                previewImageUrl,
                fallbackMimeType,
            });
            if (!resolvedReference?.gcsUri) {
                throw new Error('Unable to import this reference image.');
            }
            if (actionMode === 'generate_similar') {
                const selectedReferencePreview = String(resolvedReference.previewUrl || previewImageUrl).trim();
                const now = Date.now();
                const selectedMessageId = `${now}-ref-${Math.random()}`;
                generationMessageId = `${now + 1}-nano-${Math.random()}`;
                setChats((prev) => prev.map((chat) => {
                    if (chat.id !== currentChatId) return chat;
                    return {
                        ...chat,
                        messages: [
                            ...chat.messages,
                            {
                                id: selectedMessageId,
                                type: 'video',
                                prompt: `Reference image: ${sourceTitle}`,
                                isGenerating: false,
                                imageUrl: selectedReferencePreview || null,
                                ratio,
                                generationTimeline: [
                                    createGenerationState('Reference image selected.', 'success'),
                                ],
                                timestamp: toTimestamp(),
                            },
                            {
                                id: generationMessageId,
                                type: 'video',
                                prompt: actionMode === 'generate_similar_custom_prompt'
                                    ? 'Nano Banana similar image (custom prompt)'
                                    : 'Nano Banana similar image',
                                isGenerating: true,
                                statusText: 'Calling Nano Banana...',
                                imageUrl: null,
                                ratio,
                                generationTimeline: [
                                    createGenerationState(
                                        actionMode === 'generate_similar_custom_prompt'
                                            ? 'Calling Nano Banana with your reference image and custom prompt.'
                                            : 'Calling Nano Banana with your reference image.',
                                        'running'
                                    ),
                                ],
                                timestamp: toTimestamp(),
                            },
                        ],
                    };
                }));
                appendAgentAnswerEvent({
                    thinkingLine: 'Nano Banana call started.',
                    text: actionMode === 'generate_similar_custom_prompt' && customNanoPrompt
                        ? 'Generating a similar image using your custom Nano Banana prompt.'
                        : actionMode === 'generate_similar_custom_prompt'
                            ? 'Generating a similar image with updated Nano Banana settings.'
                        : 'Generating a similar image now.',
                });
                const basePrompt = [
                    'Create a highly similar but slightly different variation of the attached reference image.',
                    'Photorealistic single-person selfie-style portrait, upper body, face centered, looking at camera.',
                    'Keep similar framing, camera distance, background category, and natural lighting as the reference.',
                    'Introduce subtle differences in expression, head angle, or hand position.',
                    'Do not add extra people and do not change scene type.',
                    customNanoPrompt ? `Additional user guidance: ${customNanoPrompt}` : '',
                ].join('\n');
                const generated = await generateFirstFrame({
                    prompt: basePrompt,
                    userResponse: [
                        `Reference source: ${sourceTitle}.`,
                        'Create one photorealistic image that closely matches the reference composition and subject styling but is not a duplicate.',
                        'Single realistic person only (exactly one person).',
                        'Preserve selfie/front-camera feel, upper-body framing, and direct eye-contact orientation.',
                        'No side-profile, no crowd, no two-person scene, no meeting scene.',
                        'No text, logos, subtitles, signs, labels, watermark, collage, or overlays.',
                        customNanoPrompt ? `User adjustments for this regeneration: ${customNanoPrompt}` : '',
                    ].join('\n'),
                    previousPlan: String(activePlan?.content || '').trim() || 'Use attached reference image as visual grounding.',
                    ratio,
                    templateVariant: 'A',
                    referenceImageUri: resolvedReference.gcsUri,
                    referenceImageMimeType: resolvedReference.mimeType || 'image/jpeg',
                    strictReference: true,
                    getToken,
                });
                const generatedCandidate = mapFirstFrameToCandidate(generated, 'A');
                const generatedPreview = String(
                    generatedCandidate.previewUrl ||
                    generated?.previewCdnUrl ||
                    generated?.compressedPreviewUrl ||
                    generated?.previewUrl ||
                    selectedReferencePreview
                ).trim();
                const generatedReference = {
                    gcsUri: String(generatedCandidate.gcsUri || generated?.gcsUri || '').trim(),
                    previewUrl: generatedPreview,
                    serverPreviewUrl: String(generatedCandidate.serverPreviewUrl || generated?.previewUrl || '').trim(),
                    mimeType: String(generatedCandidate.mimeType || generated?.mimeType || 'image/png').trim(),
                    source: 'first_frame',
                    modelId: String(generatedCandidate.modelId || generated?.modelId || 'nano-banana').trim(),
                    templateVariant: normalizeFirstFrameVariant(generatedCandidate.templateVariant || generated?.templateVariant || 'A'),
                };
                if (!generatedReference.gcsUri) {
                    throw new Error('Nano Banana returned no reference image URI.');
                }
                setReferenceImage({
                    ...generatedReference,
                });
                setFirstFrameApproval(null);
                setFirstFrameCandidates([]);
                setChats((prev) => prev.map((chat) => {
                    if (chat.id !== currentChatId) return chat;
                    return {
                        ...chat,
                        messages: chat.messages.map((message) => (
                            String(message.id) === String(generationMessageId)
                                ? {
                                    ...message,
                                    isGenerating: false,
                                    statusText: '',
                                    imageUrl: generatedPreview || message.imageUrl || null,
                                    generationTimeline: [
                                        ...(Array.isArray(message.generationTimeline) ? message.generationTimeline : []),
                                        createGenerationState(
                                            `Nano Banana output ready (${generatedReference.modelId || 'model'}).`,
                                            'success'
                                        ),
                                    ],
                                }
                                : message
                        )),
                    };
                }));
                appendAgentAnswerEvent({
                    thinkingLine: 'Nano Banana output ready.',
                    text: `Generated a similar image from "${sourceTitle}" and set it as your active reference frame.`,
                    quickReplies: [
                        'Generate another similar image',
                        'Adjust Nano Banana prompt',
                        'Use this first frame',
                        'Skip first frame',
                    ],
                });
                setShareStatus(`Generated similar image: ${sourceTitle}`);
                setTimeout(() => setShareStatus(''), 2800);
                return;
            }

            setReferenceImage({
                gcsUri: resolvedReference.gcsUri,
                previewUrl: resolvedReference.previewUrl,
                serverPreviewUrl: resolvedReference.serverPreviewUrl,
                mimeType: resolvedReference.mimeType,
                source: 'collection',
                modelId: resolvedReference.modelId,
                templateVariant: resolvedReference.templateVariant,
            });
            setFirstFrameApproval(null);
            setFirstFrameCandidates([]);
            appendAgentAnswerEvent({
                thinkingLine: 'Reference image selected.',
                text: `Using "${sourceTitle}" as the first-frame reference.`,
            });
            setShareStatus(`Selected: ${sourceTitle}`);
            setTimeout(() => setShareStatus(''), 2800);
        } catch (error) {
            if (generationMessageId) {
                setChats((prev) => prev.map((chat) => {
                    if (chat.id !== currentChatId) return chat;
                    return {
                        ...chat,
                        messages: chat.messages.map((message) => (
                            String(message.id) === String(generationMessageId)
                                ? {
                                    ...message,
                                    isGenerating: false,
                                    error: error?.message || 'Failed to generate similar image.',
                                    errorDetails: {
                                        category: inferErrorCategory(error),
                                        statusCode: error?.statusCode || null,
                                        retryable: Boolean(error?.retryable),
                                    },
                                    generationTimeline: [
                                        ...(Array.isArray(message.generationTimeline) ? message.generationTimeline : []),
                                        createGenerationState('Nano Banana generation failed.', 'error'),
                                    ],
                                }
                                : message
                        )),
                    };
                }));
            }
            console.error('Reference selection failed:', error);
            setShareStatus(error?.message || 'Failed to select this reference image.');
            setTimeout(() => setShareStatus(''), 3200);
        } finally {
            setIsUploadingImage(false);
        }
    };

    const openCollectionReferenceUpload = () => {
        if (isGenerating || isUploadingImage) return;
        if (!collectionUploadInputRef.current) return;
        collectionUploadInputRef.current.click();
    };

    const handleCollectionReferenceUploadChange = async (event) => {
        const file = event?.target?.files?.[0] || null;
        if (event?.target) {
            event.target.value = '';
        }
        if (!file) return;

        const uploadedReference = await handleImageUpload(file);
        if (!uploadedReference?.gcsUri) return;

        await handleSelectCollectionImage({
            item: {
                title: file.name ? `Uploaded reference (${file.name})` : 'Uploaded reference',
                url: String(uploadedReference.gcsUri || '').trim(),
                domain: 'uploaded',
                reason: 'User-uploaded reference image used for Nano Banana variation.',
                previewImageUrl: String(uploadedReference.previewUrl || '').trim(),
                imageGcsUri: String(uploadedReference.gcsUri || '').trim(),
                imageMimeType: String(uploadedReference.mimeType || 'image/jpeg').trim(),
                imageSource: 'user_upload',
                style_tags: ['uploaded_reference', 'person_pov'],
            },
            action: 'generate_similar',
        });
    };

    const submitNanoPromptComposer = async () => {
        if (isUploadingImage || isGenerating) return;
        const composerItem = nanoPromptComposer?.item;
        if (!composerItem || typeof composerItem !== 'object') {
            closeNanoPromptComposer();
            return;
        }
        const promptOverride = String(nanoPromptComposer?.value || '').trim();
        closeNanoPromptComposer();
        await handleSelectCollectionImage({
            item: composerItem,
            action: 'generate_similar_custom_prompt',
            customPromptOverride: promptOverride,
        });
    };

    const handleRateVideo = async ({ requestId, rating }) => {
        if (!requestId) return;
        try {
            await rateVideo({ requestId, rating, getToken });
            setChats((prev) =>
                prev.map((chat) =>
                    chat.id === currentChatId
                        ? {
                            ...chat,
                            messages: chat.messages.map((message) =>
                                message.requestId === requestId ? { ...message, rating } : message
                            ),
                        }
                        : chat
                )
            );
        } catch (error) {
            console.error('Rating failed:', error);
        }
    };

    const findCurrentMessageById = (messageId) => currentChat?.messages?.find((message) => String(message.id) === String(messageId));

    const handleVideoAction = async ({ action, messageId }) => {
        if (!messageId || !currentChatId) return;
        if (action === 'delete') {
            setChats((prev) => prev.map((chat) => (
                chat.id === currentChatId
                    ? { ...chat, messages: chat.messages.filter((message) => String(message.id) !== String(messageId)) }
                    : chat
            )));
            return;
        }
        if (action === 'rename') {
            const current = findCurrentMessageById(messageId);
            const currentValue = current?.displayName || current?.prompt || 'Video';
            const nextName = window.prompt('Rename this video', currentValue);
            if (!nextName || !nextName.trim()) return;
            updateMessageById(currentChatId, messageId, (message) => ({ ...message, displayName: nextName.trim() }));
            return;
        }
        if (action === 'duplicate') {
            setChats((prev) => prev.map((chat) => {
                if (chat.id !== currentChatId) return chat;
                const index = chat.messages.findIndex((message) => String(message.id) === String(messageId));
                if (index < 0) return chat;
                const target = chat.messages[index];
                const duplicate = {
                    ...target,
                    id: `${Date.now()}-dup`,
                    timestamp: toTimestamp(),
                    isPinned: false,
                };
                const nextMessages = [...chat.messages];
                nextMessages.splice(index + 1, 0, duplicate);
                return { ...chat, messages: nextMessages };
            }));
            return;
        }
        if (action === 'move_to_end') {
            setChats((prev) => prev.map((chat) => {
                if (chat.id !== currentChatId) return chat;
                const index = chat.messages.findIndex((message) => String(message.id) === String(messageId));
                if (index < 0) return chat;
                const nextMessages = [...chat.messages];
                const [target] = nextMessages.splice(index, 1);
                nextMessages.push(target);
                return { ...chat, messages: nextMessages };
            }));
            return;
        }
        if (action === 'toggle_pin') {
            setChats((prev) => prev.map((chat) => {
                if (chat.id !== currentChatId) return chat;
                const index = chat.messages.findIndex((message) => String(message.id) === String(messageId));
                if (index < 0) return chat;
                const nextMessages = [...chat.messages];
                const target = { ...nextMessages[index], isPinned: !nextMessages[index]?.isPinned };
                nextMessages.splice(index, 1);
                if (target.isPinned) {
                    nextMessages.unshift(target);
                } else {
                    nextMessages.push(target);
                }
                return { ...chat, messages: nextMessages };
            }));
            return;
        }
        if (action === 'save_template') {
            const target = findCurrentMessageById(messageId);
            const sourcePrompt = target?.refinedPrompt || target?.prompt || '';
            if (!sourcePrompt.trim()) return;
            const suggestedName = (target?.displayName || target?.prompt || 'Template').slice(0, 40);
            upsertPromptTemplate({ name: suggestedName, promptText: sourcePrompt });
        }
    };

    const handleCreateVariant = async ({ messageId }) => {
        const baseMessage = findCurrentMessageById(messageId);
        if (!baseMessage || isGenerating) return;
        const basePrompt = String(baseMessage.prompt || '').trim();
        const baseRefinedPrompt = String(baseMessage.refinedPrompt || '').trim();
        if (!basePrompt && !baseRefinedPrompt) return;

        const variantMessageId = `${Date.now()}-variant`;
        const variantGroupKey = baseMessage.variantGroupKey || normalizeVariantGroupKey(baseRefinedPrompt || basePrompt);
        const placeholder = {
            id: variantMessageId,
            type: 'video',
            prompt: basePrompt || 'Variant',
            refinedPrompt: baseRefinedPrompt || '',
            displayName: baseMessage.displayName || 'Variant',
            variantGroupKey,
            variantOf: baseMessage.id,
            isGenerating: true,
            statusText: 'Rendering variant...',
            ratio,
            videoUrl: null,
            generationTimeline: [createGenerationState('Rendering variant...', 'running')],
            timestamp: toTimestamp(),
        };

        setChats((prev) => prev.map((chat) => (
            chat.id === currentChatId
                ? { ...chat, messages: [...chat.messages, placeholder] }
                : chat
        )));
        setIsGenerating(true);
        const stopTicker = startThinkingTicker(
            currentChatId,
            variantMessageId,
            [
                'Rendering variant...',
                'Sampling alternate direction...',
                'Applying variant motion and style...',
                'Finalizing variant output...',
            ],
            {
                waitStages: [
                    'Variant render still in progress...',
                    'Polling variant output...',
                ],
                intervalMs: 1700,
                includeElapsed: false,
            }
        );

        try {
            const result = await generateVideo({
                prompt: basePrompt || baseRefinedPrompt,
                userResponse: 'Generate a distinct variant using the same prompt context.',
                previousPlan: 'Variant generation request',
                refinedPrompt: baseRefinedPrompt || undefined,
                conversationId: currentChatId,
                model,
                ratio,
                durationSeconds: parseInt(duration, 10),
                resolution,
                promptEnhancement: false,
                watermark,
                skillIds: selectedSkillIds,
                intentHint,
                agentMode: routeAgentMode,
                competitorSearch: effectiveCompetitorSearch,
                voiceStyle,
                referenceImageUri: referenceImage?.gcsUri || '',
                referenceImageMimeType: referenceImage?.mimeType || '',
                referenceImageAutoConsent: shouldAutoConsentReferenceImage(referenceImage),
                getToken,
            });
            const playableVideoUrl = await resolvePlayableVideoUrl(result.videoUrl);
            updateMessageById(currentChatId, variantMessageId, (message) => ({
                ...message,
                isGenerating: false,
                requestId: result.requestId,
                rating: result.rating ?? null,
                videoUrl: playableVideoUrl,
                videoSourceUri: result.videoSourceUri,
                imageUrl: result.imageUrl,
                generatedText: result.generatedText || { title: result.title, description: result.description },
                generationTimeline: [
                    ...(message.generationTimeline || []),
                    createGenerationState('Variant generated successfully.', 'success'),
                ],
            }));
            upsertPromptTemplate({
                name: `Variant ${toTimestamp()}`,
                promptText: baseRefinedPrompt || basePrompt,
            });
        } catch (error) {
            maybeShowBillingModal(error);
            updateMessageById(currentChatId, variantMessageId, (message) => ({
                ...message,
                isGenerating: false,
                error: error?.message || 'Failed to generate variant.',
                errorDetails: {
                    category: inferErrorCategory(error),
                    statusCode: error?.statusCode || null,
                    retryable: Boolean(error?.retryable),
                },
                generationTimeline: [
                    ...(message.generationTimeline || []),
                    createGenerationState('Variant generation failed.', 'error'),
                ],
            }));
        } finally {
            stopTicker();
            setIsGenerating(false);
            refreshSubscriptionUsage();
        }
    };

    const handleRegenerateShot = async ({ messageId, shotIndex }) => {
        const targetMessage = findCurrentMessageById(messageId);
        const targetShot = (targetMessage?.shots || []).find((shot) => Number(shot.index) === Number(shotIndex));
        if (!targetMessage || !targetShot || isGenerating) return;

        setIsGenerating(true);
        updateMessageById(currentChatId, messageId, (message) => ({
            ...message,
            isGenerating: true,
            shots: (message.shots || []).map((shot) =>
                Number(shot.index) === Number(shotIndex) ? { ...shot, status: 'running', error: null } : shot
            ),
        }));
        appendGenerationState(currentChatId, messageId, `Regenerating shot ${shotIndex}...`, 'running');

        try {
            const shotResult = await generateVideo({
                prompt: targetMessage.prompt || '',
                userResponse: `Regenerate shot ${shotIndex} with a fresh take.`,
                previousPlan: 'Shot regeneration request',
                refinedPrompt: targetShot.prompt,
                conversationId: currentChatId,
                model,
                ratio,
                durationSeconds: Number(targetShot.durationSeconds || 4),
                resolution,
                promptEnhancement: false,
                watermark,
                skillIds: selectedSkillIds,
                intentHint,
                agentMode: routeAgentMode,
                competitorSearch: effectiveCompetitorSearch,
                voiceStyle,
                referenceImageUri: referenceImage?.gcsUri || '',
                referenceImageMimeType: referenceImage?.mimeType || '',
                referenceImageAutoConsent: shouldAutoConsentReferenceImage(referenceImage),
                getToken,
            });
            const playableUrl = await resolvePlayableVideoUrl(shotResult.videoUrl);
            let finishedShots = [];
            updateMessageById(currentChatId, messageId, (message) => {
                const nextShots = (message.shots || []).map((shot) =>
                    Number(shot.index) === Number(shotIndex)
                        ? {
                            ...shot,
                            status: 'done',
                            requestId: shotResult.requestId,
                            videoUrl: playableUrl,
                            videoSourceUri: shotResult.videoSourceUri,
                            error: null,
                        }
                        : shot
                );
                finishedShots = nextShots.filter((shot) => shot.status === 'done' && shot.videoSourceUri);
                const failed = nextShots.filter((shot) => shot.status === 'failed').length;
                return {
                    ...message,
                    shots: nextShots,
                    batchProgress: { total: nextShots.length, completed: finishedShots.length, failed },
                };
            });

            const allShots = (targetMessage.shots || []).length;
            if (finishedShots.length === allShots && allShots > 1) {
                appendGenerationState(currentChatId, messageId, `Re-stitching ${allShots} shots...`, 'running');
                const stitched = await stitchVideos({
                    videoUris: finishedShots.map((shot) => shot.videoSourceUri),
                    transition: targetMessage.stitchTransition || stitchTransition,
                    getToken,
                });
                const stitchedPlayableUrl = await resolvePlayableVideoUrl(stitched.videoUrl);
                updateMessageById(currentChatId, messageId, (message) => ({
                    ...message,
                    isGenerating: false,
                    videoUrl: stitchedPlayableUrl,
                    videoSourceUri: stitched.stitchedUri,
                    generationTimeline: [
                        ...(message.generationTimeline || []),
                        createGenerationState(`Shot ${shotIndex} regenerated and stitched.`, 'success'),
                    ],
                }));
            } else {
                updateMessageById(currentChatId, messageId, (message) => ({
                    ...message,
                    isGenerating: false,
                    generationTimeline: [
                        ...(message.generationTimeline || []),
                        createGenerationState(`Shot ${shotIndex} regenerated.`, 'success'),
                    ],
                }));
            }
        } catch (error) {
            maybeShowBillingModal(error);
            updateMessageById(currentChatId, messageId, (message) => ({
                ...message,
                isGenerating: false,
                shots: (message.shots || []).map((shot) =>
                    Number(shot.index) === Number(shotIndex)
                        ? { ...shot, status: 'failed', error: error?.message || 'Shot regeneration failed.' }
                        : shot
                ),
                generationTimeline: [
                    ...(message.generationTimeline || []),
                    createGenerationState(`Shot ${shotIndex} regeneration failed.`, 'error'),
                ],
            }));
        } finally {
            setIsGenerating(false);
            refreshSubscriptionUsage();
        }
    };

    const extractGcsUriFromMessage = (message) => {
        if (message?.videoSourceUri && String(message.videoSourceUri).startsWith('gs://')) {
            return message.videoSourceUri;
        }
        const rawUrl = String(message?.videoUrl || '');
        if (!rawUrl) return null;
        if (rawUrl.startsWith('gs://')) return rawUrl;
        try {
            const parsed = new URL(rawUrl, window.location.origin);
            const gcsUri = parsed.searchParams.get('gcsUri');
            return gcsUri && gcsUri.startsWith('gs://') ? gcsUri : null;
        } catch {
            return null;
        }
    };

    const handleShare = async () => {
        if (!currentChat?.messages?.length) {
            setShareStatus('Nothing to share yet.');
            return;
        }
        try {
            setShareStatus('Creating public link...');
            const normalizedChat = {
                id: currentChat.id,
                title: currentChat.title,
                messages: currentChat.messages.map((message) => ({
                    ...message,
                    gcsUri: extractGcsUriFromMessage(message),
                })),
            };
            const share = await createShare({ chat: normalizedChat, getToken });
            const shareUrl = `${window.location.origin}/share/${share.shareId}`;
            await navigator.clipboard.writeText(shareUrl);
            setShareStatus('Public link copied.');
            setTimeout(() => setShareStatus(''), 4000);
        } catch (error) {
            console.error('Share failed:', error);
            setShareStatus('Failed to create share link.');
        }
    };

    const hydrateChatVideos = async (chatId, chatData = null) => {
        if (!chatId || hydratedChatIdsRef.current.has(chatId)) return;
        const token = await getTokenWithRetry(getToken);
        if (!token) return;

        const resolveVideoUrl = async (url) => {
            if (!url || typeof url !== 'string') return url;
            const normalizedUrl = normalizeProtectedVideoProxyUrl(url);
            const isProtectedVideoProxy = isProtectedVideoProxyUrl(normalizedUrl);
            if (!isProtectedVideoProxy) return url;
            try {
                const absoluteUrl = normalizedUrl.startsWith('http')
                    ? normalizedUrl
                    : `${window.location.origin}${normalizedUrl.startsWith('/') ? '' : '/'}${normalizedUrl}`;
                const response = await fetch(absoluteUrl, {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                });
                if (!response.ok) return normalizedUrl;
                const blob = await response.blob();
                const objectUrl = URL.createObjectURL(blob);
                historyVideoBlobUrlsRef.current.push(objectUrl);
                return objectUrl;
            } catch {
                return normalizedUrl;
            }
        };

        const targetChat = chatData || chats.find((chat) => chat.id === chatId);
        if (!targetChat) return;
        const hydratedMessages = [];
        for (const msg of targetChat.messages || []) {
            if (msg?.videoUrl) {
                const playableVideoUrl = await resolveVideoUrl(msg.videoUrl);
                hydratedMessages.push({ ...msg, videoUrl: playableVideoUrl });
            } else {
                hydratedMessages.push(msg);
            }
        }
        hydratedChatIdsRef.current.add(chatId);
        setChats((prev) => prev.map((chat) => (chat.id === chatId ? { ...chat, messages: hydratedMessages } : chat)));
    };

    const loadHistoryPage = async ({ offset = 0, append = false }) => {
        const data = await fetchHistory({ getToken, offset, limit: 6, messageLimit: 18 });
        if (Array.isArray(data?.chats)) {
            const normalizedChats = data.chats.map((chat) => normalizeChatVideoUrls(chat));
            setChats((prev) => {
                if (!append) return normalizedChats.length > 0 ? normalizedChats : [defaultChat];
                const merged = [...prev];
                for (const chat of normalizedChats) {
                    if (!merged.some((existing) => existing.id === chat.id)) merged.push(chat);
                }
                return merged;
            });
            setHistoryHasMore(Boolean(data?.page?.hasMore));
            setHistoryNextOffset(Number(data?.page?.nextOffset || 0));
            if (!append && normalizedChats.length > 0) {
                setCurrentChatId(normalizedChats[0].id);
            }
        }
    };

    const handleLoadMoreHistory = async () => {
        if (isHistoryLoadingMore || !historyHasMore) return;
        try {
            setIsHistoryLoadingMore(true);
            await loadHistoryPage({ offset: historyNextOffset, append: true });
        } catch (error) {
            console.warn('Failed to load more history:', error);
        } finally {
            setIsHistoryLoadingMore(false);
        }
    };

    // Effect to handle prompt from Location State or Query Params
    useEffect(() => {
        const loadHistory = async () => {
            if (!isSignedIn || hasLoadedHistoryRef.current) return;
            setIsHistoryLoading(true);
            try {
                const bootstrap = await bootstrapUser({ getToken });
                const storedMode = readAgentModePreference();
                const recommendedMode = normalizeAgentMode(
                    bootstrap?.recommendedAgentMode || 'quick'
                );
                const preferredMode = storedMode || recommendedMode;
                if (!storedMode) {
                    persistAgentModePreference(preferredMode);
                }
                const preferredRoute = preferredMode === 'pro' ? '/create/pro' : '/create';
                if (!hasAppliedAgentRoutingRef.current && preferredRoute && preferredRoute !== location.pathname) {
                    hasAppliedAgentRoutingRef.current = true;
                    navigate(`${preferredRoute}${location.search || ''}`, { replace: true });
                }
                await loadHistoryPage({ offset: 0, append: false });
                hasLoadedHistoryRef.current = true;
                historyLoadAttemptsRef.current = 0;
            } catch (error) {
                console.warn('Failed to load history:', error);
                if (
                    isRetryableStartupAuthError(error) &&
                    historyLoadAttemptsRef.current < 6 &&
                    !hasLoadedHistoryRef.current
                ) {
                    historyLoadAttemptsRef.current += 1;
                    historyRetryTimerRef.current = setTimeout(() => {
                        setHistoryLoadTick((v) => v + 1);
                    }, 1000);
                }
            } finally {
                setIsHistoryLoading(false);
            }
        };
        loadHistory();
        return () => {
            if (historyRetryTimerRef.current) {
                clearTimeout(historyRetryTimerRef.current);
                historyRetryTimerRef.current = null;
            }
        };
    }, [isSignedIn, getToken, historyLoadTick, navigate, location.pathname, location.search]);

    useEffect(() => {
        if (!isSignedIn) {
            hasLoadedHistoryRef.current = false;
            historyLoadAttemptsRef.current = 0;
            hasAppliedAgentRoutingRef.current = false;
            setIsHistoryLoading(false);
            if (historyRetryTimerRef.current) {
                clearTimeout(historyRetryTimerRef.current);
                historyRetryTimerRef.current = null;
            }
        }
    }, [isSignedIn]);

    useEffect(() => {
        if (currentChatId) {
            hydrateChatVideos(currentChatId);
        }
    }, [currentChatId]);

    useEffect(() => {
        const loadSkills = async () => {
            if (!isSignedIn) return;
            try {
                const data = await fetchSkills({ getToken });
                if (Array.isArray(data?.skills)) {
                    setSkills(data.skills);
                    setSelectedSkillIds(data.skills.filter((skill) => skill.defaultSelected).map((skill) => skill.id));
                }
            } catch (error) {
                console.warn('Failed to load skills:', error);
            }
        };
        loadSkills();
    }, [isSignedIn, getToken]);

    useEffect(() => {
        setPromptTemplates(loadPromptTemplates());
    }, []);

    useEffect(() => {
        if (!isSignedIn) return;
        refreshSubscriptionUsage();
    }, [isSignedIn, getToken]);

    useEffect(() => {
        const allowed = subscriptionStatus?.allowed;
        const reason = String(subscriptionStatus?.reason || '').trim();
        if (allowed !== false || !reason) return;
        if (lastBillingReasonRef.current === reason) return;
        lastBillingReasonRef.current = reason;
        setBillingModal({
            open: true,
            title: 'Usage Limit Reached',
            message: reason,
        });
    }, [subscriptionStatus]);

    useEffect(() => {
        if (!firstFrameApproval || firstFrameApproval.status !== 'pending') return undefined;
        const intervalId = setInterval(() => {
            if (!isFirstFrameApprovalExpired(firstFrameApproval.expiresAt, Date.now())) return;
            setFirstFrameApproval((prev) => (
                prev && prev.status === 'pending'
                    ? { ...prev, status: 'expired', expiredAt: new Date().toISOString() }
                    : prev
            ));
            appendAgentAnswerEvent({
                eventType: 'first_frame_approval_timeout',
                thinkingLine: 'First-frame confirmation timed out.',
                text: 'First-frame approval timed out. I kept the frame draft, but I will not render with it. Generate a new first frame or skip first frame to continue.',
            });
        }, 5000);
        return () => clearInterval(intervalId);
    }, [firstFrameApproval?.status, firstFrameApproval?.expiresAt, currentChatId]);

    useEffect(() => {
        return () => {
            for (const url of historyVideoBlobUrlsRef.current) {
                URL.revokeObjectURL(url);
            }
            historyVideoBlobUrlsRef.current = [];
        };
    }, []);

    // Effect to handle prompt from Location State or Query Params
    useEffect(() => {
        // Wait for auth to load and history to bootstrap
        if (!isLoaded || !isSignedIn || isHistoryLoading || !hasLoadedHistoryRef.current) return;
        if (hasAutoGeneratedRef.current) return;

        const paramPrompt = searchParams.get('prompt');
        if (paramPrompt) {
            hasAutoGeneratedRef.current = true;
            onGenerate(paramPrompt);
            setSearchParams({}, { replace: true });
            return;
        }

        if (location.state?.prompt) {
            hasAutoGeneratedRef.current = true;
            const initialPrompt = location.state.prompt;
            onGenerate(initialPrompt);
            window.history.replaceState({}, document.title);
        }
    }, [isLoaded, isSignedIn, isHistoryLoading, location.state, searchParams]);

    return (
        <div className="relative w-full h-screen bg-brand-dark text-white font-sans overflow-hidden flex">
            <SidebarLeft
                chats={chats}
                currentChatId={currentChatId}
                switchChat={switchChat}
                createNewChat={createNewChat}
                onLoadMore={handleLoadMoreHistory}
                hasMore={historyHasMore}
                isLoadingMore={isHistoryLoadingMore}
            />

            {/* Main Content Area */}
            <div className="flex-1 flex flex-col relative h-full overflow-hidden">
                <div className="absolute inset-x-0 top-3 z-50 px-4 md:px-6 pointer-events-none">
                    <div className="pointer-events-auto rounded-2xl border border-white/10 bg-[#0a1324]/82 backdrop-blur-xl px-4 py-3 shadow-xl">
                        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                            <div className="min-w-0">
                                <p className="text-[11px] uppercase tracking-[0.2em] text-cyan-300/80">Studio Workspace</p>
                                <div className="flex items-center gap-2 mt-1">
                                    <h1 className="truncate text-lg font-semibold text-white">
                                        {currentChat?.title || 'New Story'}
                                    </h1>
                                    <span className="rounded-full border border-cyan-300/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-cyan-100">
                                        {getIntentModeLabel(intentHint)}
                                    </span>
                                    <div className="inline-flex items-center rounded-full border border-white/15 bg-black/25 p-0.5">
                                        <button
                                            type="button"
                                            onClick={() => handleAgentModeToggle('quick')}
                                            className={`rounded-full px-2.5 py-0.5 text-[10px] uppercase tracking-wide transition-colors ${!isProAgentRoute
                                                ? 'bg-slate-200 text-black'
                                                : 'text-slate-200 hover:bg-white/10'
                                                }`}
                                            title="Switch to Quick Agent"
                                        >
                                            Quick
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleAgentModeToggle('pro')}
                                            className={`rounded-full px-2.5 py-0.5 text-[10px] uppercase tracking-wide transition-colors ${isProAgentRoute
                                                ? 'bg-emerald-300 text-black'
                                                : 'text-emerald-100 hover:bg-emerald-900/45'
                                                }`}
                                            title="Switch to Pro Agent"
                                        >
                                            Pro
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 md:justify-end">
                                <div className="rounded-full border border-emerald-300/35 bg-emerald-900/30 px-3 py-1 text-xs text-emerald-100">
                                    {availableCredits != null ? `Credits ${availableCredits}` : 'Credits --'}
                                </div>
                                <button
                                    onClick={() => navigate('/billing')}
                                    className="rounded-full border border-white/20 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-white/10"
                                >
                                    Billing
                                </button>
                                <button
                                    onClick={handleShare}
                                    className="rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-black transition hover:bg-gray-200"
                                >
                                    Share
                                </button>
                                <div className="ml-1">
                                    <UserButton afterSignOutUrl="/" />
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                {shareStatus && (
                    <div className="absolute top-20 right-5 z-50 rounded-md border border-white/15 bg-black/70 px-3 py-2 text-xs text-white">
                        {shareStatus}
                    </div>
                )}

                <div className="flex-1 w-full h-full relative overflow-hidden">
                    <Canvas
                        messages={currentChat?.messages || []}
                        fullScreen={true}
                        onQuickReply={handleQuickReply}
                        isGenerating={isGenerating}
                        isHistoryLoading={isHistoryLoading}
                        onRateVideo={handleRateVideo}
                        onVideoAction={handleVideoAction}
                        onCreateVariant={handleCreateVariant}
                        onRegenerateShot={handleRegenerateShot}
                        onSelectCollectionImage={handleSelectCollectionImage}
                        onUploadCollectionReference={openCollectionReferenceUpload}
                    />
                </div>
                {activePlan && quickChips.length > 0 && (
                    <div className="absolute bottom-44 md:bottom-48 left-1/2 -translate-x-1/2 z-[70] w-full max-w-4xl px-6 pointer-events-none">
                        <div className="flex flex-wrap gap-2 justify-center">
                            {quickChips.map((chip) => (
                                <button
                                    key={`quick-chip-${chip}`}
                                    onClick={() => handleQuickReply(chip)}
                                    disabled={isGenerating}
                                    className={`pointer-events-auto px-4 py-2 rounded-full text-sm border backdrop-blur-md transition-colors ${isGenerating ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed' : 'bg-indigo-900/75 border-indigo-300/40 text-indigo-100 hover:bg-indigo-800/80'}`}
                                >
                                    {chip}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                {(firstFrameCandidates.length > 0 || referenceImage?.source === 'first_frame') &&
                    firstFrameApproval &&
                    ['pending', 'rejected', 'expired'].includes(String(firstFrameApproval.status || '').toLowerCase()) && (
                        <div className="absolute bottom-44 md:bottom-48 left-1/2 -translate-x-1/2 z-[72] w-full max-w-3xl px-6 pointer-events-none">
                            <div className="pointer-events-auto rounded-2xl border border-indigo-300/35 bg-[#0b1326]/92 backdrop-blur-xl p-4 shadow-xl">
                                <p className="text-[11px] uppercase tracking-[0.16em] text-indigo-200/80 mb-1.5">
                                    First Frame Approval
                                </p>
                                <p className="text-sm text-indigo-50">
                                    {firstFrameApproval.status === 'pending'
                                        ? (firstFrameCandidates.length > 1
                                            ? 'Pick the winning first frame (A/B) before final render.'
                                            : 'Review the first-frame draft before final render.')
                                        : firstFrameApproval.status === 'expired'
                                            ? 'Approval window expired. The draft is kept, but render is blocked.'
                                            : 'Draft rejected. Render is blocked until you regenerate or skip.'}
                                </p>
                                {firstFrameCandidates.length > 0 && (
                                    <div className="mt-3 grid grid-cols-2 gap-2">
                                        {firstFrameCandidates.map((candidate) => {
                                            const isSelected =
                                                normalizeFirstFrameVariant(firstFrameApproval?.selectedVariant || '') === candidate.templateVariant;
                                            return (
                                                <button
                                                    key={`frame-candidate-${candidate.templateVariant}`}
                                                    type="button"
                                                    onClick={() => applyFirstFrameCandidate(candidate.templateVariant)}
                                                    className={`rounded-xl border p-2 text-left transition-colors ${
                                                        isSelected
                                                            ? 'border-emerald-300/60 bg-emerald-900/25'
                                                            : 'border-indigo-300/35 bg-indigo-950/20 hover:bg-indigo-900/35'
                                                    }`}
                                                >
                                                    <p className="text-[11px] uppercase tracking-wide text-indigo-100 mb-1">
                                                        Frame {candidate.templateVariant}
                                                    </p>
                                                    {candidate.previewUrl ? (
                                                        <img
                                                            src={candidate.previewUrl}
                                                            alt={`First frame ${candidate.templateVariant}`}
                                                            className="h-20 w-full object-cover rounded-md border border-white/15"
                                                        />
                                                    ) : (
                                                        <div className="h-20 w-full rounded-md border border-white/15 bg-black/30" />
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                                <div className="mt-3 flex flex-wrap gap-2">
                                    {firstFrameCandidates.length > 1 ? (
                                        <>
                                            <button
                                                onClick={() => handleFirstFrameAction('use_a')}
                                                disabled={isGenerating || ['expired', 'rejected'].includes(firstFrameApproval.status)}
                                                className={`px-4 py-2 rounded-full text-sm border transition-colors ${
                                                    isGenerating || ['expired', 'rejected'].includes(firstFrameApproval.status)
                                                        ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed'
                                                        : 'bg-emerald-900/55 border-emerald-300/45 text-emerald-100 hover:bg-emerald-800/70'
                                                }`}
                                            >
                                                Use Frame A
                                            </button>
                                            <button
                                                onClick={() => handleFirstFrameAction('use_b')}
                                                disabled={isGenerating || ['expired', 'rejected'].includes(firstFrameApproval.status)}
                                                className={`px-4 py-2 rounded-full text-sm border transition-colors ${
                                                    isGenerating || ['expired', 'rejected'].includes(firstFrameApproval.status)
                                                        ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed'
                                                        : 'bg-emerald-900/55 border-emerald-300/45 text-emerald-100 hover:bg-emerald-800/70'
                                                }`}
                                            >
                                                Use Frame B
                                            </button>
                                        </>
                                    ) : (
                                        <button
                                            onClick={() => handleFirstFrameAction('approve')}
                                            disabled={isGenerating || ['expired', 'rejected'].includes(firstFrameApproval.status)}
                                            className={`px-4 py-2 rounded-full text-sm border transition-colors ${isGenerating || ['expired', 'rejected'].includes(firstFrameApproval.status)
                                                ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed'
                                                : 'bg-emerald-900/55 border-emerald-300/45 text-emerald-100 hover:bg-emerald-800/70'
                                                }`}
                                        >
                                            Approve
                                        </button>
                                    )}
                                    <button
                                        onClick={() => handleFirstFrameAction('reject')}
                                        disabled={isGenerating}
                                        className={`px-4 py-2 rounded-full text-sm border transition-colors ${isGenerating
                                            ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed'
                                            : 'bg-amber-900/50 border-amber-300/45 text-amber-100 hover:bg-amber-800/70'
                                            }`}
                                    >
                                        Reject
                                    </button>
                                    <button
                                        onClick={() => onGenerate('Regenerate first frame with Nano Banana so I can compare.')}
                                        disabled={isGenerating}
                                        className={`px-4 py-2 rounded-full text-sm border transition-colors ${
                                            isGenerating
                                                ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed'
                                                : 'bg-sky-900/55 border-sky-300/45 text-sky-100 hover:bg-sky-800/70'
                                        }`}
                                    >
                                        Regenerate A/B
                                    </button>
                                    <button
                                        onClick={() => handleFirstFrameAction('skip')}
                                        disabled={isGenerating}
                                        className={`px-4 py-2 rounded-full text-sm border transition-colors ${isGenerating
                                            ? 'bg-gray-800/70 border-gray-700 text-gray-500 cursor-not-allowed'
                                            : 'bg-indigo-900/65 border-indigo-300/45 text-indigo-100 hover:bg-indigo-800/80'
                                            }`}
                                    >
                                        Skip Frame
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                {nanoPromptComposer.open && (
                    <div className="absolute bottom-36 left-1/2 -translate-x-1/2 z-[78] w-full max-w-2xl px-6 pointer-events-none">
                        <div className="pointer-events-auto rounded-2xl border border-cyan-300/35 bg-[#081423]/94 backdrop-blur-xl p-4 shadow-2xl">
                            <p className="text-[11px] uppercase tracking-[0.16em] text-cyan-200/85 mb-1">
                                Nano Banana Prompt
                            </p>
                            <p className="text-sm text-slate-100">
                                Adjust prompt for <span className="text-cyan-200">{nanoPromptComposer.sourceTitle || 'selected reference'}</span>.
                            </p>
                            <textarea
                                value={nanoPromptComposer.value}
                                onChange={(event) =>
                                    setNanoPromptComposer((prev) => ({ ...prev, value: event.target.value }))
                                }
                                placeholder="Optional: e.g., keep one person with similar framing, but change expression and head angle slightly."
                                className="mt-3 min-h-[86px] w-full rounded-xl border border-cyan-300/30 bg-slate-950/55 px-3 py-2 text-sm text-cyan-50 placeholder:text-cyan-200/45 outline-none focus:border-cyan-300/55"
                                disabled={isGenerating || isUploadingImage}
                            />
                            <div className="mt-3 flex items-center justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={closeNanoPromptComposer}
                                    disabled={isGenerating || isUploadingImage}
                                    className={`rounded-full border px-3.5 py-1.5 text-xs transition-colors ${
                                        isGenerating || isUploadingImage
                                            ? 'cursor-not-allowed border-gray-700 bg-gray-800/70 text-gray-500'
                                            : 'border-slate-300/30 bg-slate-900/45 text-slate-200 hover:bg-slate-800/60'
                                    }`}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={submitNanoPromptComposer}
                                    disabled={isGenerating || isUploadingImage}
                                    className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                                        isGenerating || isUploadingImage
                                            ? 'cursor-not-allowed border-gray-700 bg-gray-800/70 text-gray-500'
                                            : 'border-cyan-300/45 bg-cyan-900/40 text-cyan-100 hover:bg-cyan-800/55'
                                    }`}
                                >
                                    Regenerate
                                </button>
                            </div>
                        </div>
                    </div>
                )}
                <input
                    ref={collectionUploadInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleCollectionReferenceUploadChange}
                />
                <BottomBar
                    prompt={prompt} setPrompt={setPrompt}
                    agentMode={routeAgentMode}
                    onAgentModeChange={handleAgentModeToggle}
                    competitorSearch={effectiveCompetitorSearch}
                    setCompetitorSearch={setCompetitorSearch}
                    intentHint={intentHint} setIntentHint={setIntentHint}
                    model={model} setModel={setModel}
                    ratio={ratio} setRatio={setRatio}
                    duration={duration} setDuration={setDuration}
                    targetLength={targetLength} setTargetLength={setTargetLength}
                    stitchTransition={stitchTransition} setStitchTransition={setStitchTransition}
                    resolution={resolution} setResolution={setResolution}
                    watermark={watermark} setWatermark={setWatermark}
                    isGenerating={isGenerating}
                    onGenerate={onGenerate}
                    skills={skills}
                    selectedSkillIds={selectedSkillIds}
                    setSelectedSkillIds={setSelectedSkillIds}
                    onImageUpload={handleImageUpload}
                    onClearReferenceImage={handleClearReferenceImage}
                    uploadedImagePreviewUrl={referenceImage?.previewUrl}
                    isUploadingImage={isUploadingImage}
                    templates={promptTemplates}
                    onApplyTemplate={(templatePrompt) => setPrompt(templatePrompt)}
                    onDeleteTemplate={removePromptTemplate}
                    estimatedCredits={estimatedCredits}
                    remainingCredits={remainingCredits}
                />
            </div>
            {billingModal.open && (
                <div className="absolute inset-0 z-[90] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="w-full max-w-md rounded-2xl border border-indigo-300/35 bg-[#0a1220] p-5">
                        <p className="text-xs uppercase tracking-wider text-indigo-200/80 mb-2">{billingModal.title || 'Upgrade Required'}</p>
                        <p className="text-sm text-gray-200 leading-6">{billingModal.message}</p>
                        <div className="mt-5 flex items-center justify-end gap-2">
                            <button
                                onClick={() => setBillingModal({ open: false, title: '', message: '' })}
                                className="px-3 py-2 rounded-full border border-white/20 text-sm text-gray-300 hover:bg-white/10"
                            >
                                Close
                            </button>
                            <button
                                onClick={() => {
                                    setBillingModal({ open: false, title: '', message: '' });
                                    navigate('/billing');
                                }}
                                className="px-4 py-2 rounded-full bg-white text-black text-sm font-semibold hover:bg-gray-200"
                            >
                                View Pricing
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default Studio;
