import React, { useEffect, useRef } from 'react';

const parseBulletList = (text = '') =>
    String(text || '')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => /^[-*•]\s+/.test(line))
        .map((line) => line.replace(/^[-*•]\s+/, '').trim())
        .filter(Boolean);

const parseAgentPlanSections = (text = '') => {
    const raw = String(text || '');
    const planMatch = raw.match(/\*\*Plan\*\*:\s*([\s\S]*?)(?=\n+\s*\*\*(Build Process|Collection|Question|Research)\*\*:|$)/i);
    const buildProcessMatch = raw.match(/\*\*Build Process\*\*:\s*([\s\S]*?)(?=\n+\s*\*\*(Collection|Question|Research)\*\*:|$)/i);
    const collectionMatch = raw.match(/\*\*Collection\*\*:\s*([\s\S]*?)(?=\n+\s*\*\*(Question|Research)\*\*:|$)/i);
    const questionMatch = raw.match(/\*\*Question\*\*:\s*([\s\S]*?)(?=\n+\s*\*\*Research\*\*:|$)/i);
    const researchMatch = raw.match(/\*\*Research\*\*:\s*([\s\S]*)$/i);

    const questionText = (questionMatch?.[1] || '').trim();
    const extractedList = parseBulletList(questionText);
    const inlineList = extractedList.length === 0
        ? questionText
            .replace(/^Please pick these details so I can generate the right video:\s*/i, '')
            .split(/\s*-\s+/)
            .map((item) => item.trim())
            .filter(Boolean)
        : extractedList;
    const normalizedLead = questionText
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line && !/^[-*•]\s+/.test(line)) || '';
    const lead = normalizedLead || questionText.replace(/\n/g, ' ').replace(/\s*-\s+.+$/, '').trim();
    const dedupedItems = inlineList.filter((item) => {
        const a = item.toLowerCase().replace(/[^\w\s]/g, '').trim();
        const b = lead.toLowerCase().replace(/[^\w\s]/g, '').trim();
        return a && a !== b;
    });

    return {
        plan: (planMatch?.[1] || raw).trim(),
        buildProcessItems: parseBulletList(buildProcessMatch?.[1] || ''),
        collectionItems: parseBulletList(collectionMatch?.[1] || ''),
        questionLead: lead,
        questionItems: dedupedItems,
        research: (researchMatch?.[1] || '').trim(),
    };
};

const parsePromptBlocks = (text = '') => {
    return text
        .split(/\n{2,}/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((block) => {
            const headingMatch = block.match(/^\*\*([^*]+)\*\*\s*:?\s*([\s\S]*)$/);
            if (headingMatch) {
                return {
                    heading: headingMatch[1].trim().replace(/:$/, ''),
                    body: headingMatch[2].trim(),
                };
            }
            return { heading: '', body: block };
        });
};

const errorCategoryHelp = {
    subscription: 'Your account needs an active plan.',
    quota: 'You have reached the generation quota for your plan.',
    permissions: 'Service account or project permissions are missing.',
    validation: 'Input is invalid (prompt, image, or parameters).',
    timeout: 'Generation timed out. Retry with a shorter prompt.',
    vertex_internal: 'Vertex returned an internal error. Retry should usually work.',
    unknown: 'Unexpected error. Retry and check backend logs.',
};

const formatCardDate = (value = '') => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString();
};

const toCompactText = (value = '', maxChars = 180) => {
    const normalized = String(value || '').replace(/\s+/g, ' ').trim();
    if (!normalized) return '';
    if (normalized.length <= maxChars) return normalized;
    return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}...`;
};

const formatTimelineElapsedSeconds = ({ step = null, stepIndex = 0, timelineStartMs = 0 } = {}) => {
    if (!step || typeof step !== 'object') return '0s';
    const stepMs = Number(step?.timestampMs || 0);
    const startMs = Number(timelineStartMs || 0);
    if (Number.isFinite(stepMs) && stepMs > 0 && Number.isFinite(startMs) && startMs > 0) {
        const deltaSeconds = Math.max(0, Math.round((stepMs - startMs) / 1000));
        return `${deltaSeconds}s`;
    }
    const labelMatch = String(step?.label || '').match(/\((\d+)s\)\s*$/i);
    if (labelMatch?.[1]) return `${labelMatch[1]}s`;
    return `${Math.max(0, Number(stepIndex) || 0)}s`;
};

const Canvas = ({
    messages = [],
    onQuickReply,
    isGenerating,
    isHistoryLoading = false,
    onRateVideo,
    onVideoAction,
    onCreateVariant,
    onRegenerateShot,
    onSelectCollectionImage,
    onUploadCollectionReference,
}) => {
    const scrollRef = useRef(null);
    const hasInitialScrollRef = useRef(false);

    // Ensure first paint lands at the latest message; later updates can animate.
    useEffect(() => {
        if (isHistoryLoading || !scrollRef.current || messages.length === 0) return;
        const behavior = hasInitialScrollRef.current ? 'smooth' : 'auto';
        const scrollToBottom = () => {
            scrollRef.current.scrollTo({
                top: scrollRef.current.scrollHeight,
                behavior
            });
            hasInitialScrollRef.current = true;
        };
        requestAnimationFrame(() => requestAnimationFrame(scrollToBottom));
    }, [messages.length, isHistoryLoading]);

    if (isHistoryLoading) {
        return (
            <div className="h-full w-full bg-brand-dark overflow-y-auto pt-32 md:pt-36 pb-40 px-4 md:px-20 lg:px-40">
                <div className="max-w-4xl mx-auto space-y-8 animate-pulse">
                    {[1, 2, 3].map((idx) => (
                        <div key={`history-skeleton-${idx}`} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                            <div className="h-3 w-32 rounded bg-white/10 mb-4" />
                            <div className="h-4 w-2/3 rounded bg-white/10 mb-2" />
                            <div className="h-4 w-1/2 rounded bg-white/10 mb-4" />
                            <div className="h-44 w-full rounded-xl bg-white/10" />
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    if (messages.length === 0) {
        return (
            <div className="h-full w-full bg-brand-dark flex flex-col items-center justify-center text-brand-text">
                <div className="text-center p-8 opacity-50">
                    <div className="w-24 h-24 bg-gradient-to-tr from-blue-600/20 to-purple-600/20 rounded-full flex items-center justify-center mx-auto mb-6 blur-md animate-pulse"></div>
                    <p className="text-3xl font-light text-gray-400 mb-2">Start your story</p>
                    <p className="text-gray-500 font-medium">Type a prompt below to generate your first video</p>
                </div>
            </div>
        );
    }

    return (
        <div
            ref={scrollRef}
            className="h-full w-full bg-brand-dark overflow-y-auto overflow-x-hidden pt-32 md:pt-36 pb-[23rem] md:pb-[24rem] px-4 md:px-20 lg:px-40 scroll-smooth"
        >
            <div className="max-w-4xl mx-auto space-y-12 pb-20">
                {messages.map((msg, index) => {
                    // 1. AGENT PLAN (Text)
                    if (msg.type === 'agent_plan') {
                        const parsed = parseAgentPlanSections(msg.text);
                        const buildProcessItems = Array.isArray(msg?.buildProcess) && msg.buildProcess.length > 0
                            ? msg.buildProcess.map((item) => String(item || '').trim()).filter(Boolean)
                            : parsed.buildProcessItems;
                        const collectionItems = Array.isArray(msg?.collectionItems) && msg.collectionItems.length > 0
                            ? msg.collectionItems
                                .map((item) => item && typeof item === 'object' ? item : null)
                                .filter(Boolean)
                            : parsed.collectionItems.map((item, idx) => ({
                                rank: idx + 1,
                                title: item,
                                domain: '',
                                reason: '',
                                style_tags: [],
                                url: '',
                            }));
                        const grounding = msg?.grounding && typeof msg.grounding === 'object' ? msg.grounding : null;
                        const groundingSources = Array.isArray(grounding?.sources)
                            ? grounding.sources.filter((item) => typeof item === 'string' && item.trim())
                            : [];
                        const competitorSources = Array.isArray(grounding?.competitorSources)
                            ? grounding.competitorSources.filter((item) => typeof item === 'string' && item.trim())
                            : [];
                        const adLibrarySources = Array.isArray(grounding?.adLibrarySources)
                            ? grounding.adLibrarySources.filter((item) => typeof item === 'string' && item.trim())
                            : [];
                        const adCards = Array.isArray(grounding?.adCards)
                            ? grounding.adCards.filter((item) => item && typeof item === 'object')
                            : [];
                        const competitorSourceSet = new Set(competitorSources);
                        const adLibrarySourceSet = new Set(adLibrarySources);
                        const primarySources = groundingSources.filter(
                            (source) => !competitorSourceSet.has(source) && !adLibrarySourceSet.has(source)
                        );
                        const blockedSources = Array.isArray(grounding?.blockedSources)
                            ? grounding.blockedSources.filter((item) => typeof item === 'string' && item.trim())
                            : [];
                        const sourceDetails = Array.isArray(grounding?.sourceDetails) ? grounding.sourceDetails : [];
                        const sourceDetailMap = new Map(
                            sourceDetails
                                .filter((item) => item && typeof item.url === 'string')
                                .map((item) => [item.url, item])
                        );
                        const groundedUsed = Boolean(grounding?.used);
                        const uniqueDomains = Number.isFinite(Number(grounding?.uniqueDomains))
                            ? Math.max(0, Number(grounding.uniqueDomains))
                            : 0;
                        const minimumDomainsMet = Boolean(grounding?.minimumDomainsMet);
                        const compactPlan = toCompactText(parsed.plan, 190);
                        const compactBuildProcessItems = buildProcessItems
                            .slice(0, 2)
                            .map((item) => toCompactText(item, 96))
                            .filter(Boolean);
                        const prioritizedCollectionItems = [...collectionItems].sort((a, b) => {
                            const aHasPreview = Boolean(String(a?.previewImageUrl || a?.imageUrl || a?.previewUrl || '').trim());
                            const bHasPreview = Boolean(String(b?.previewImageUrl || b?.imageUrl || b?.previewUrl || '').trim());
                            if (aHasPreview === bHasPreview) return 0;
                            return aHasPreview ? -1 : 1;
                        });
                        const compactCollectionItems = prioritizedCollectionItems.slice(0, 4);
                        const compactQuestionLead = toCompactText(parsed.questionLead, 150);
                        const compactQuestionItems = parsed.questionItems
                            .slice(0, 2)
                            .map((item) => toCompactText(item, 96))
                            .filter(Boolean);
                        const researchText = String(parsed.research || '').trim();
                        const compactResearch = toCompactText(parsed.research, 150);
                        const researchHasMore = Boolean(
                            researchText &&
                            compactResearch &&
                            researchText.length > compactResearch.length
                        );
                        const hasGroundingDetails =
                            Boolean(grounding?.used) ||
                            groundingSources.length > 0 ||
                            competitorSources.length > 0 ||
                            adLibrarySources.length > 0 ||
                            adCards.length > 0 ||
                            blockedSources.length > 0;
                        const hiddenBuildProcessCount = Math.max(0, buildProcessItems.length - compactBuildProcessItems.length);
                        const hiddenQuestionCount = Math.max(0, parsed.questionItems.length - compactQuestionItems.length);
                        const hiddenCollectionCount = Math.max(0, collectionItems.length - compactCollectionItems.length);
                        const isDundasWorkflow = String(msg?.workflowProfile || '').trim().toLowerCase() === 'dundas_life';
                        return (
                            <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out flex w-full justify-start">
                                <div className="max-w-3xl bg-gray-900/80 border border-gray-700/50 backdrop-blur-md rounded-2xl p-6 shadow-xl">
                                    <div className="flex items-center gap-3 mb-3">
                                        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-xs shadow-lg">
                                            🤖
                                        </div>
                                        <div className="flex flex-col">
                                            <span className="font-bold text-gray-200 text-sm">Creative Partner</span>
                                            <span className="text-[10px] text-gray-500">{msg.timestamp}</span>
                                        </div>
                                    </div>
                                    <div className="space-y-5">
                                        {msg.thinkingLine && (
                                            <div className="text-[11px] uppercase tracking-wider text-cyan-300/90 font-semibold">
                                                {msg.thinkingLine}
                                            </div>
                                        )}
                                        {(msg.useCase || msg.intentFamily || isDundasWorkflow) && (
                                            <div className="flex flex-wrap items-center gap-2">
                                                {msg.useCase && (
                                                    <span className="rounded-full border border-cyan-300/30 bg-cyan-500/10 px-2.5 py-1 text-[10px] uppercase tracking-wide text-cyan-100">
                                                        {String(msg.useCase).replace(/_/g, ' ')}
                                                    </span>
                                                )}
                                                {msg.intentFamily && (
                                                    <span className="rounded-full border border-indigo-300/30 bg-indigo-500/10 px-2.5 py-1 text-[10px] uppercase tracking-wide text-indigo-100">
                                                        {String(msg.intentFamily)}
                                                    </span>
                                                )}
                                                {isDundasWorkflow && (
                                                    <span className="rounded-full border border-amber-300/35 bg-amber-500/10 px-2.5 py-1 text-[10px] uppercase tracking-wide text-amber-100">
                                                        Dundas Life Workflow
                                                    </span>
                                                )}
                                                <span
                                                    className={`rounded-full border px-2.5 py-1 text-[10px] uppercase tracking-wide ${
                                                        groundedUsed
                                                            ? 'border-emerald-300/35 bg-emerald-500/10 text-emerald-100'
                                                            : 'border-gray-500/35 bg-gray-600/10 text-gray-300'
                                                    }`}
                                                    title={groundedUsed ? 'Grounded search passed quality gate' : 'Grounded search missing quality/domain gate'}
                                                >
                                                    Grounded: {groundedUsed ? 'Yes' : 'No'}
                                                </span>
                                            </div>
                                        )}
                                        <div className="rounded-xl border border-emerald-400/20 bg-emerald-950/25 p-4">
                                            <p className="text-[11px] uppercase tracking-wider text-emerald-300/90 font-semibold mb-1.5">Plan</p>
                                            <p className="text-gray-100 text-base leading-7 font-medium">
                                                {compactPlan}
                                            </p>
                                        </div>
                                        {compactBuildProcessItems.length > 0 && (
                                            <div className="rounded-xl border border-amber-400/20 bg-amber-950/20 p-4">
                                                <p className="text-[11px] uppercase tracking-wider text-amber-200/90 font-semibold mb-2">Build Process</p>
                                                <ol className="list-decimal pl-5 space-y-1.5">
                                                    {compactBuildProcessItems.map((item, idx) => (
                                                        <li key={`${msg.id}-bp-${idx}`} className="text-amber-100 text-sm leading-6">
                                                            {item}
                                                        </li>
                                                    ))}
                                                </ol>
                                                {hiddenBuildProcessCount > 0 && (
                                                    <p className="mt-2 text-[11px] text-amber-200/80">+{hiddenBuildProcessCount} more step(s)</p>
                                                )}
                                            </div>
                                        )}
                                        {compactCollectionItems.length > 0 && (
                                            <div className="rounded-xl border border-fuchsia-400/20 bg-fuchsia-950/20 p-4">
                                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                                    <p className="text-[11px] uppercase tracking-wider text-fuchsia-200/90 font-semibold">Collection</p>
                                                    {typeof onUploadCollectionReference === 'function' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onUploadCollectionReference({ message: msg })}
                                                            disabled={isGenerating}
                                                            className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                                                                isGenerating
                                                                    ? 'cursor-not-allowed border-gray-700 bg-gray-800/60 text-gray-500'
                                                                    : 'border-cyan-300/45 bg-cyan-900/30 text-cyan-100 hover:bg-cyan-800/40'
                                                            }`}
                                                        >
                                                            Upload reference + generate
                                                        </button>
                                                    )}
                                                </div>
                                                <div className="grid grid-cols-2 gap-3">
                                                    {compactCollectionItems.map((item, idx) => (
                                                        <div key={`${msg.id}-collection-${idx}`} className="rounded-lg border border-fuchsia-300/20 bg-black/20 p-2.5">
                                                            <p className="text-fuchsia-100 text-sm font-medium">
                                                                {toCompactText(item?.title || `Reference ${idx + 1}`, 90)}
                                                            </p>
                                                            {(item?.domain || item?.reason) && (
                                                                <p className="text-fuchsia-100/80 text-xs mt-1">
                                                                    {toCompactText([item?.domain, item?.reason].filter(Boolean).join(' - '), 120)}
                                                                </p>
                                                            )}
                                                            {Array.isArray(item?.style_tags) && item.style_tags.length > 0 && (
                                                                <div className="mt-1 flex flex-wrap gap-1">
                                                                    {item.style_tags.map((tag) => (
                                                                        <span key={`${msg.id}-collection-${idx}-${tag}`} className="rounded-full border border-fuchsia-300/35 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] text-fuchsia-100">
                                                                            {tag}
                                                                        </span>
                                                                    ))}
                                                                </div>
                                                            )}
                                                            {(() => {
                                                                const previewImageUrl = String(
                                                                    item?.previewImageUrl ||
                                                                    item?.imageUrl ||
                                                                    item?.previewUrl ||
                                                                    ''
                                                                ).trim();
                                                                const canSelectImage =
                                                                    typeof onSelectCollectionImage === 'function' &&
                                                                    Boolean(String(item?.imageGcsUri || '').trim() || previewImageUrl);
                                                                const canGenerateSimilar = canSelectImage;
                                                                return (
                                                                    <>
                                                                        {previewImageUrl && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => canSelectImage && onSelectCollectionImage({ item, message: msg })}
                                                                                className={`mt-2 block w-full overflow-hidden rounded-md border border-fuchsia-300/20 ${
                                                                                    canSelectImage ? 'hover:border-fuchsia-300/45 transition-colors' : ''
                                                                                }`}
                                                                                title={canSelectImage ? 'Use this image as first frame' : 'Preview image'}
                                                                            >
                                                                                <img
                                                                                    src={previewImageUrl}
                                                                                    alt={item?.title || `Reference ${idx + 1}`}
                                                                                    className="aspect-square w-full bg-black/30 object-contain"
                                                                                />
                                                                            </button>
                                                                        )}
                                                                        <div className="mt-2 flex flex-wrap items-center gap-2">
                                                                            {canSelectImage && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => onSelectCollectionImage({ item, message: msg })}
                                                                                    className="rounded-full border border-emerald-300/40 bg-emerald-900/25 px-2.5 py-1 text-[11px] text-emerald-100 hover:bg-emerald-800/35"
                                                                                >
                                                                                    Use as first frame
                                                                                </button>
                                                                            )}
                                                                            {canGenerateSimilar && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => onSelectCollectionImage({ item, message: msg, action: 'generate_similar' })}
                                                                                    className="rounded-full border border-cyan-300/40 bg-cyan-900/25 px-2.5 py-1 text-[11px] text-cyan-100 hover:bg-cyan-800/35"
                                                                                >
                                                                                    Generate similar (Nano Banana)
                                                                                </button>
                                                                            )}
                                                                            {canGenerateSimilar && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => onSelectCollectionImage({ item, message: msg, action: 'generate_similar_custom_prompt' })}
                                                                                    className="rounded-full border border-indigo-300/40 bg-indigo-900/25 px-2.5 py-1 text-[11px] text-indigo-100 hover:bg-indigo-800/35"
                                                                                >
                                                                                    Adjust prompt + regenerate
                                                                                </button>
                                                                            )}
                                                                            {item?.url && (
                                                                                <a
                                                                                    href={item.url}
                                                                                    target="_blank"
                                                                                    rel="noreferrer"
                                                                                    className="inline-block text-xs text-fuchsia-200 underline decoration-fuchsia-400/60 hover:text-fuchsia-100 break-all"
                                                                                >
                                                                                    Source
                                                                                </a>
                                                                            )}
                                                                        </div>
                                                                    </>
                                                                );
                                                            })()}
                                                        </div>
                                                    ))}
                                                </div>
                                                {hiddenCollectionCount > 0 && (
                                                    <p className="mt-2 text-[11px] text-fuchsia-200/80">+{hiddenCollectionCount} more reference(s)</p>
                                                )}
                                            </div>
                                        )}
                                        {(compactQuestionLead || compactQuestionItems.length > 0) && (
                                            <div className="rounded-xl border border-sky-400/20 bg-sky-950/25 p-4">
                                                <p className="text-[11px] uppercase tracking-wider text-sky-300/90 font-semibold mb-2">Questions</p>
                                                {compactQuestionLead && (
                                                    <p className="text-sky-100 text-sm leading-6 mb-2">
                                                        {compactQuestionLead}
                                                    </p>
                                                )}
                                                <ul className="list-disc pl-5 space-y-1.5">
                                                    {compactQuestionItems.map((item, idx) => (
                                                        <li key={`${msg.id}-q-${idx}`} className="text-gray-100 text-sm leading-6">
                                                            {item}
                                                        </li>
                                                    ))}
                                                </ul>
                                                {hiddenQuestionCount > 0 && (
                                                    <p className="mt-2 text-[11px] text-sky-200/80">+{hiddenQuestionCount} more question(s)</p>
                                                )}
                                            </div>
                                        )}
                                        {compactResearch && (
                                            <div className="rounded-xl border border-violet-400/20 bg-violet-950/25 p-4">
                                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                                    <p className="text-[11px] uppercase tracking-wider text-violet-300/90 font-semibold">Research</p>
                                                    {researchHasMore && (
                                                        <span className="rounded-full border border-violet-300/35 bg-violet-500/10 px-2 py-0.5 text-[10px] text-violet-100">
                                                            Expand below
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-violet-100 text-sm leading-6">{compactResearch}</p>
                                                {researchHasMore && (
                                                    <details className="mt-2 rounded-md border border-violet-300/25 bg-black/20 p-2">
                                                        <summary className="cursor-pointer list-none text-[11px] font-medium text-violet-200">
                                                            Show full research ▼
                                                        </summary>
                                                        <p className="mt-2 text-violet-100 text-sm leading-6">
                                                            {researchText}
                                                        </p>
                                                    </details>
                                                )}
                                            </div>
                                        )}
                                        {hasGroundingDetails && (
                                            <details className="rounded-xl border border-cyan-400/20 bg-cyan-950/20 p-4">
                                                <summary className="cursor-pointer list-none text-[11px] uppercase tracking-wider text-cyan-300/90 font-semibold">
                                                    Grounding Details (Optional)
                                                </summary>
                                                <div className="mt-2">
                                                {grounding?.query && (
                                                    <p className="text-cyan-100/90 text-xs mb-2">
                                                        Query: {grounding.query}
                                                    </p>
                                                )}
                                                {grounding?.competitorQuery && (
                                                    <p className="text-cyan-100/90 text-xs mb-2">
                                                        Competitor Query: {grounding.competitorQuery}
                                                    </p>
                                                )}
                                                {grounding?.adLibraryQuery && (
                                                    <p className="text-cyan-100/90 text-xs mb-2">
                                                        Ad Library Query: {grounding.adLibraryQuery}
                                                    </p>
                                                )}
                                                <div className="flex flex-wrap gap-1.5 mb-2">
                                                    <span className={`rounded-full border px-2 py-0.5 text-[10px] ${minimumDomainsMet ? 'border-emerald-300/35 bg-emerald-500/10 text-emerald-100' : 'border-amber-300/35 bg-amber-500/10 text-amber-100'}`}>
                                                        trusted domains: {uniqueDomains}
                                                    </span>
                                                </div>
                                                <ul className="list-disc pl-5 space-y-1.5">
                                                    {primarySources.map((source, sourceIndex) => (
                                                        <li key={`${msg.id}-src-${sourceIndex}`} className="text-cyan-100 text-xs leading-5 break-all">
                                                            <span className="mr-2 inline-block rounded border border-cyan-300/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-100">
                                                                {(() => {
                                                                    const detail = sourceDetailMap.get(source);
                                                                    if (!detail) return 'unknown';
                                                                    return `${detail.trust || 'unknown'}`;
                                                                })()}
                                                            </span>
                                                            <a
                                                                href={source}
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                className="underline decoration-cyan-400/60 hover:text-cyan-200"
                                                            >
                                                                {source}
                                                            </a>
                                                        </li>
                                                    ))}
                                                </ul>
                                                {competitorSources.length > 0 && (
                                                    <div className="mt-3 rounded-lg border border-sky-300/25 bg-sky-950/25 p-2.5">
                                                        <p className="text-[10px] uppercase tracking-wide text-sky-100 mb-1">Competitor Sources</p>
                                                        <ul className="list-disc pl-4 space-y-1">
                                                            {competitorSources.map((source, sourceIndex) => (
                                                                <li key={`${msg.id}-competitor-src-${sourceIndex}`} className="text-[11px] text-sky-100 break-all">
                                                                    <a
                                                                        href={source}
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="underline decoration-sky-400/60 hover:text-sky-200"
                                                                    >
                                                                        {source}
                                                                    </a>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    </div>
                                                )}
                                                {adLibrarySources.length > 0 && (
                                                    <div className="mt-3 rounded-lg border border-emerald-300/25 bg-emerald-950/25 p-2.5">
                                                        <p className="text-[10px] uppercase tracking-wide text-emerald-100 mb-1">Ad Library Matches (Google / Meta)</p>
                                                        <ul className="list-disc pl-4 space-y-1">
                                                            {adLibrarySources.map((source, sourceIndex) => (
                                                                <li key={`${msg.id}-ad-library-src-${sourceIndex}`} className="text-[11px] text-emerald-100 break-all">
                                                                    <a
                                                                        href={source}
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="underline decoration-emerald-400/60 hover:text-emerald-200"
                                                                    >
                                                                        {source}
                                                                    </a>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    </div>
                                                )}
                                                {adCards.length > 0 && (
                                                    <div className="mt-3 rounded-lg border border-emerald-300/25 bg-emerald-950/20 p-3">
                                                        <p className="text-[10px] uppercase tracking-wide text-emerald-100 mb-2">Ad Creative Cards</p>
                                                        <div className="space-y-2">
                                                            {adCards.map((card, cardIndex) => (
                                                                <div key={`${msg.id}-ad-card-${card.id || cardIndex}`} className="rounded-md border border-emerald-300/20 bg-black/20 p-2.5">
                                                                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                                                        <span className="rounded-full border border-emerald-300/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] uppercase text-emerald-100">
                                                                            {card.platform || 'unknown'}
                                                                        </span>
                                                                        {card.format && (
                                                                            <span className="rounded-full border border-cyan-300/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-100">
                                                                                {card.format}
                                                                            </span>
                                                                        )}
                                                                        {(card.firstShownAt || card.lastShownAt) && (
                                                                            <span className="text-[10px] text-emerald-100/80">
                                                                                {`${formatCardDate(card.firstShownAt) || 'N/A'} - ${formatCardDate(card.lastShownAt) || 'Now'}`}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    {card.advertiser && (
                                                                        <p className="text-[12px] font-semibold text-emerald-50">{card.advertiser}</p>
                                                                    )}
                                                                    {card.headline && (
                                                                        <p className="text-[12px] text-emerald-100 mt-1">{card.headline}</p>
                                                                    )}
                                                                    {card.body && (
                                                                        <p className="text-[11px] text-emerald-100/85 mt-1">{card.body}</p>
                                                                    )}
                                                                    {card.cta && (
                                                                        <p className="text-[11px] text-emerald-200 mt-1">CTA: {card.cta}</p>
                                                                    )}
                                                                    <div className="mt-1.5 flex flex-wrap gap-2">
                                                                        {card.detailsUrl && (
                                                                            <a
                                                                                href={card.detailsUrl}
                                                                                target="_blank"
                                                                                rel="noreferrer"
                                                                                className="text-[11px] underline decoration-emerald-300/60 text-emerald-100 hover:text-emerald-50 break-all"
                                                                            >
                                                                                Ad details
                                                                            </a>
                                                                        )}
                                                                        {card.landingPageUrl && (
                                                                            <a
                                                                                href={card.landingPageUrl}
                                                                                target="_blank"
                                                                                rel="noreferrer"
                                                                                className="text-[11px] underline decoration-cyan-300/60 text-cyan-100 hover:text-cyan-50 break-all"
                                                                            >
                                                                                Landing page
                                                                            </a>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                                {blockedSources.length > 0 && (
                                                    <div className="mt-3 rounded-lg border border-amber-300/25 bg-amber-950/25 p-2.5">
                                                        <p className="text-[10px] uppercase tracking-wide text-amber-200 mb-1">Blocked Low-Trust Sources</p>
                                                        <ul className="list-disc pl-4 space-y-1">
                                                            {blockedSources.map((source, sourceIndex) => (
                                                                <li key={`${msg.id}-blocked-src-${sourceIndex}`} className="text-[11px] text-amber-100 break-all">
                                                                    {source}
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    </div>
                                                )}
                                                </div>
                                            </details>
                                        )}
                                        {Array.isArray(msg.missingFields) && msg.missingFields.length > 0 && (
                                            <div className="rounded-xl border border-amber-300/20 bg-amber-950/20 p-4">
                                                <p className="text-[11px] uppercase tracking-wider text-amber-200/90 font-semibold mb-2">Missing Info</p>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {msg.missingFields.map((field) => (
                                                        <span key={`${msg.id}-${field}`} className="rounded-full border border-amber-300/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-100">
                                                            {String(field).replace(/_/g, ' ')}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    }

                    if (msg.type === 'agent_answer') {
                        const actionChips = Array.isArray(msg.quickReplies)
                            ? msg.quickReplies
                                .map((chip) => String(chip || '').trim())
                                .filter(Boolean)
                                .slice(0, 4)
                            : [];
                        return (
                            <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out flex w-full justify-start">
                                <div className="max-w-3xl bg-cyan-950/40 border border-cyan-500/30 backdrop-blur-md rounded-2xl p-5 shadow-xl">
                                    <div className="flex items-center gap-2 mb-2">
                                        <span className="text-[11px] uppercase tracking-wider text-cyan-200 font-semibold">Assistant Answer</span>
                                        <span className="text-[10px] text-gray-500">{msg.timestamp}</span>
                                    </div>
                                    {msg.thinkingLine && (
                                        <div className="text-[11px] uppercase tracking-wider text-cyan-300/90 font-semibold mb-2">
                                            {msg.thinkingLine}
                                        </div>
                                    )}
                                    <p className="text-cyan-100 text-sm leading-6 whitespace-pre-wrap">
                                        {toCompactText(msg.text, 280)}
                                    </p>
                                    {actionChips.length > 0 && (
                                        <div className="mt-3 flex flex-wrap gap-2">
                                            {actionChips.map((chip) => (
                                                <button
                                                    key={`${msg.id}-quick-${chip}`}
                                                    type="button"
                                                    onClick={() => typeof onQuickReply === 'function' && onQuickReply(chip)}
                                                    disabled={isGenerating || typeof onQuickReply !== 'function'}
                                                    className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${
                                                        isGenerating
                                                            ? 'cursor-not-allowed border-gray-700 bg-gray-800/60 text-gray-400'
                                                            : 'border-cyan-300/45 bg-cyan-900/35 text-cyan-100 hover:bg-cyan-800/45'
                                                    }`}
                                                >
                                                    {chip}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    }

                    if (msg.type === 'refined_prompt') {
                        const promptBlocks = parsePromptBlocks(msg.text || '');
                        const promptPreview = toCompactText(msg.text || '', 320);
                        return (
                            <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out flex w-full justify-start">
                                <div className="max-w-3xl bg-indigo-950/40 border border-indigo-500/30 backdrop-blur-md rounded-2xl p-5 shadow-xl">
                                    <div className="flex items-center gap-2 mb-2">
                                        <span className="text-[11px] uppercase tracking-wider text-indigo-200 font-semibold">Refined Prompt (Exact)</span>
                                        <span className="text-[10px] text-gray-500">{msg.timestamp}</span>
                                    </div>
                                    <p className="text-indigo-100 text-sm leading-6">{promptPreview}</p>
                                    {promptBlocks.length > 1 && (
                                        <details className="mt-3">
                                            <summary className="cursor-pointer text-[11px] uppercase tracking-wide text-indigo-200/90">
                                                Show full prompt
                                            </summary>
                                            <div className="mt-3 space-y-3">
                                                {promptBlocks.map((block, idx) => (
                                                    <div key={`${msg.id}-block-${idx}`} className="border-l border-indigo-400/35 pl-3">
                                                        {block.heading && (
                                                            <p className="text-indigo-200 text-xs uppercase tracking-wider font-semibold mb-1">
                                                                {block.heading}
                                                            </p>
                                                        )}
                                                        <p className="text-indigo-100 text-sm leading-6 whitespace-pre-wrap">
                                                            {block.body}
                                                        </p>
                                                    </div>
                                                ))}
                                            </div>
                                        </details>
                                    )}
                                </div>
                            </div>
                        );
                    }

                    // 2. USER REPLY (Text)
                    if (msg.type === 'user_reply') {
                        return (
                            <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out flex w-full justify-end">
                                <div className="max-w-2xl bg-indigo-600/20 border border-indigo-500/30 backdrop-blur-md rounded-2xl p-5 shadow-lg">
                                    <div className="flex items-center gap-2 mb-2 justify-end">
                                        <span className="text-[10px] text-gray-400">{msg.timestamp}</span>
                                        <span className="font-bold text-indigo-200 text-sm">You</span>
                                    </div>
                                    <p className="text-white text-base font-medium text-right leading-relaxed">
                                        {toCompactText(msg.prompt, 180)}
                                    </p>
                                </div>
                            </div>
                        );
                    }

                    // 3. VIDEO / GENERATION (Existing Layout)
                    const isIntentPlanningPhase = Boolean(
                        msg.isGenerating &&
                        !msg.refinedPrompt &&
                        !msg.videoUrl &&
                        !msg.imageUrl &&
                        !msg.error &&
                        msg.prompt !== 'Generating final video...'
                    );
                    const showMediaFrame = Boolean(
                        !isIntentPlanningPhase &&
                        (msg.isGenerating || msg.imageUrl || msg.videoUrl || msg.error)
                    );
                    const headerPrompt = msg.prompt === 'Generating final video...' ? 'Final video generation' : msg.prompt;
                    const generationTimeline = Array.isArray(msg.generationTimeline) ? msg.generationTimeline : [];
                    const latestGenerationStep = generationTimeline[generationTimeline.length - 1] || null;
                    const previousGenerationStep = generationTimeline[generationTimeline.length - 2] || null;
                    const timelineStartMs = Number(generationTimeline[0]?.timestampMs || 0);
                    const latestGenerationStepIndex = Math.max(0, generationTimeline.length - 1);
                    const previousGenerationStepIndex = Math.max(0, generationTimeline.length - 2);
                    const timelineBreathingClass = msg.isGenerating ? 'generation-timeline-breathe' : '';
                    const variantPeers = msg.variantGroupKey
                        ? messages.filter((candidate) =>
                            candidate.type === 'video' &&
                            candidate.videoUrl &&
                            candidate.variantGroupKey === msg.variantGroupKey
                        )
                        : [];
                    const isLatestVariantInGroup = variantPeers.length > 1 && variantPeers[variantPeers.length - 1]?.id === msg.id;
                    const comparisonPair = isLatestVariantInGroup ? variantPeers.slice(-2) : [];
                    const aspectClass = msg.ratio === '9:16'
                        ? 'aspect-[9/16]'
                        : msg.ratio === '1:1'
                            ? 'aspect-square'
                            : 'aspect-video';
                    const mediaWidthClass = msg.ratio === '9:16'
                        ? 'max-w-[280px] sm:max-w-[320px] md:max-w-[360px]'
                        : msg.ratio === '1:1'
                            ? 'max-w-[420px] md:max-w-[520px]'
                            : 'max-w-3xl';
                    return (
                        <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out">
                            <div className={`mx-auto w-full ${mediaWidthClass}`}>
                                {/* Prompt Header */}
                                <div className="flex items-start gap-3 mb-4">
                                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center flex-shrink-0 shadow-lg text-sm">
                                        ✨
                                    </div>
                                    <div className="flex-1">
                                        <div className="flex items-center gap-2 mb-0.5">
                                            <span className="font-bold text-gray-300 text-sm">You</span>
                                            <span className="text-[10px] text-gray-500">{msg.timestamp}</span>
                                            {msg.isPinned && <span className="text-[10px] text-yellow-300">Pinned</span>}
                                        </div>
                                        <p className="text-white text-lg font-medium leading-relaxed">
                                            {toCompactText(msg.displayName || headerPrompt, 120)}
                                        </p>
                                    </div>
                                </div>

                                {generationTimeline.length > 0 && (
                                    <div className={`mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 ${timelineBreathingClass}`}>
                                        <p className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-2">Generation Timeline</p>
                                        <div className="relative h-10 overflow-hidden">
                                            {previousGenerationStep && (
                                                <div className="absolute inset-x-0 -top-2 flex items-center justify-between gap-4 text-xs opacity-45">
                                                    <span className="text-gray-300">
                                                        {toCompactText(previousGenerationStep.label, 82)}
                                                    </span>
                                                    <span className="text-gray-500">
                                                        {formatTimelineElapsedSeconds({
                                                            step: previousGenerationStep,
                                                            stepIndex: previousGenerationStepIndex,
                                                            timelineStartMs,
                                                        })}
                                                    </span>
                                                </div>
                                            )}
                                            {latestGenerationStep && (
                                                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-4 text-xs">
                                                    <span className={`${latestGenerationStep.state === 'error' ? 'text-red-300' : latestGenerationStep.state === 'success' ? 'text-emerald-300' : 'text-gray-200'}`}>
                                                        {toCompactText(latestGenerationStep.label, 98)}
                                                    </span>
                                                    <span className="text-gray-500">
                                                        {formatTimelineElapsedSeconds({
                                                            step: latestGenerationStep,
                                                            stepIndex: latestGenerationStepIndex,
                                                            timelineStartMs,
                                                        })}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {Array.isArray(msg.shots) && msg.shots.length > 0 && (
                                    <div className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                                        <div className="flex items-center justify-between mb-2">
                                            <p className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold">Batch Queue</p>
                                            <p className="text-[11px] text-gray-400">
                                                {msg.batchProgress?.completed || 0}/{msg.batchProgress?.total || msg.shots.length} complete
                                            </p>
                                        </div>
                                        <div className="space-y-2">
                                            {msg.shots.map((shot) => (
                                                <div key={`${msg.id}-shot-${shot.index}`} className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
                                                    <div className="flex items-center justify-between gap-3">
                                                        <p className="text-xs text-gray-200">Shot {shot.index} • {shot.durationSeconds}s • {shot.status}</p>
                                                        <button
                                                            onClick={() => onRegenerateShot && onRegenerateShot({ messageId: msg.id, shotIndex: shot.index })}
                                                            className="rounded-full border border-indigo-300/40 px-2.5 py-1 text-[10px] text-indigo-200 hover:bg-indigo-900/30"
                                                        >
                                                            Regenerate Shot
                                                        </button>
                                                    </div>
                                                    {shot.error && <p className="mt-1 text-[11px] text-red-300">{shot.error}</p>}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* Video / Loading State Container */}
                                {showMediaFrame && (
                                    <div className={`relative w-full ${aspectClass} bg-black rounded-xl overflow-hidden shadow-2xl border border-gray-800/50 group-hover:border-indigo-500/30 transition-all duration-500`}>
                                        {/* Background Glow */}
                                        <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 to-purple-600 opacity-0 blur-xl group-hover:opacity-10 transition-opacity duration-1000"></div>

                                        {msg.isGenerating ? (
                                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-brand-panel/40 backdrop-blur-sm z-10">
                                                <div className="relative w-12 h-12 mb-3">
                                                    <div className="absolute inset-0 rounded-full border-2 border-white/5 border-t-indigo-500 animate-spin"></div>
                                                    <div className="absolute inset-2 rounded-full border-2 border-white/5 border-b-purple-500 animate-spin-slow"></div>
                                                </div>
                                                <div className="flex flex-col items-center gap-1">
                                                    <span className="text-[10px] font-medium tracking-widest uppercase opacity-40">Synthesizing</span>
                                                    <span className="text-[11px] text-gray-200">{msg.statusText || 'Working on your video...'}</span>
                                                </div>
                                                {msg.refinedPrompt && (
                                                    <div className="mt-3 mx-5 p-3 rounded-lg border border-white/10 bg-black/35 max-w-2xl">
                                                        <p className="text-[10px] uppercase tracking-wide text-gray-300 mb-1">Generating From Refined Prompt</p>
                                                        <p className="text-[11px] text-gray-200 leading-5 max-h-24 overflow-hidden">
                                                            {msg.refinedPrompt}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        ) : msg.imageUrl ? (
                                            <div className="relative w-full h-full group/image">
                                                <img
                                                    src={msg.imageUrl}
                                                    alt={msg.prompt}
                                                    className="w-full h-full object-contain relative z-10 bg-black"
                                                />
                                            </div>
                                        ) : msg.videoUrl ? (
                                            <div className="relative w-full h-full group/video">
                                                <video
                                                    src={msg.videoUrl}
                                                    controls
                                                    autoPlay={index === messages.length - 1} // Only autoplay if it's the last message
                                                    className="w-full h-full object-contain relative z-10 bg-black"
                                                />
                                                {/* Download Button */}
                                                <button
                                                    onClick={async () => {
                                                        try {
                                                            const response = await fetch(msg.videoUrl);
                                                            const blob = await response.blob();
                                                            const url = window.URL.createObjectURL(blob);
                                                            const a = document.createElement('a');
                                                            a.href = url;
                                                            a.download = `video-${msg.id}.mp4`;
                                                            document.body.appendChild(a);
                                                            a.click();
                                                            document.body.removeChild(a);
                                                            window.URL.revokeObjectURL(url);
                                                        } catch (error) {
                                                            console.error('Download failed:', error);
                                                        }
                                                    }}
                                                    className="absolute top-4 right-4 z-30 bg-black/80 hover:bg-indigo-600 text-white p-2.5 rounded-lg backdrop-blur-md border border-white/10 hover:border-indigo-400 transition-all duration-300 opacity-0 group-hover/video:opacity-100 shadow-lg hover:shadow-indigo-500/50"
                                                    title="Download video"
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
                                                    </svg>
                                                </button>
                                            </div>
                                        ) : msg.error ? (
                                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-950/20 text-center p-6">
                                                <div className="w-10 h-10 bg-red-500/20 rounded-full flex items-center justify-center text-red-500 mb-3 text-lg">⚠️</div>
                                                <p className="text-red-400 text-sm font-medium">{msg.error}</p>
                                            </div>
                                        ) : null}
                                    </div>
                                )}

                                {msg.videoUrl && (
                                    <div className="mt-3 w-full flex flex-wrap items-center justify-center gap-2">
                                        <button onClick={() => onCreateVariant && onCreateVariant({ messageId: msg.id })} className="rounded-full border border-indigo-300/40 bg-indigo-900/30 px-3 py-1 text-xs text-indigo-100 hover:bg-indigo-800/40">Variant</button>
                                        <button onClick={() => onVideoAction && onVideoAction({ action: 'save_template', messageId: msg.id })} className="rounded-full border border-emerald-300/40 bg-emerald-900/20 px-3 py-1 text-xs text-emerald-100 hover:bg-emerald-800/30">Save Template</button>
                                        <button onClick={() => onVideoAction && onVideoAction({ action: 'rename', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">Rename</button>
                                        <button onClick={() => onVideoAction && onVideoAction({ action: 'move_to_end', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">Move to Chat End</button>
                                        <button onClick={() => onVideoAction && onVideoAction({ action: 'toggle_pin', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">{msg.isPinned ? 'Unpin' : 'Pin'}</button>
                                        <button onClick={() => onVideoAction && onVideoAction({ action: 'delete', messageId: msg.id })} className="rounded-full border border-red-300/40 bg-red-900/20 px-3 py-1 text-xs text-red-100 hover:bg-red-800/30">Delete</button>
                                    </div>
                                )}

                                {msg.error && (
                                    <div className="mt-3 w-full rounded-xl border border-red-400/25 bg-red-950/25 p-4">
                                        <p className="text-[10px] uppercase tracking-wider text-red-200 font-semibold mb-1">Diagnostics</p>
                                        <p className="text-sm text-red-100 mb-1">{msg.error}</p>
                                        <p className="text-xs text-red-200/90">
                                            Category: {(msg.errorDetails?.category || 'unknown').toUpperCase()}
                                            {msg.errorDetails?.statusCode ? ` • HTTP ${msg.errorDetails.statusCode}` : ''}
                                            {msg.errorDetails?.retryable ? ' • Retryable' : ' • Needs fix'}
                                        </p>
                                        <p className="text-xs text-red-100/80 mt-2">
                                            {errorCategoryHelp[msg.errorDetails?.category || 'unknown']}
                                        </p>
                                    </div>
                                )}

                                {comparisonPair.length === 2 && (
                                    <div className="mt-4 w-full rounded-xl border border-indigo-400/25 bg-indigo-950/25 p-4">
                                        <p className="text-[10px] uppercase tracking-wider text-indigo-200 font-semibold mb-3">Variant Comparison</p>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            {comparisonPair.map((variant, variantIndex) => (
                                                <div key={`${variant.id}-compare`} className="rounded-lg border border-white/10 bg-black/30 p-2">
                                                    <p className="text-[10px] text-gray-400 mb-2">{variantIndex === 0 ? 'Previous' : 'Latest'}</p>
                                                    <video src={variant.videoUrl} controls className="w-full rounded-md bg-black" />
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {msg.videoUrl && msg.requestId && onRateVideo && (
                                    <div className="mt-3 w-full flex items-center justify-center gap-2">
                                        <span className="text-[11px] text-gray-400">Rate this video:</span>
                                        {[1, 2, 3, 4, 5].map((star) => {
                                            const active = Number(msg.rating || 0) >= star;
                                            return (
                                                <button
                                                    key={`${msg.id}-star-${star}`}
                                                    onClick={() => onRateVideo({ requestId: msg.requestId, rating: star })}
                                                    className={`text-lg leading-none transition-colors ${active ? 'text-yellow-400' : 'text-gray-500 hover:text-yellow-300'}`}
                                                    aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                                                >
                                                    ★
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default Canvas;
