import React, { useEffect, useRef } from 'react';

const parsePlanAndQuestion = (text = '') => {
    const match = text.match(/\*\*Plan\*\*:\s*([\s\S]*?)\n+\s*\*\*Question\*\*:\s*([\s\S]*)/i);
    if (match) {
        return {
            plan: match[1].trim(),
            question: match[2].trim(),
        };
    }
    return {
        plan: text.trim(),
        question: '',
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
    unknown: 'Unexpected error. Retry and check backend logs.',
};

const Canvas = ({ messages = [], onQuickReply, isGenerating, isHistoryLoading = false, onRateVideo, onVideoAction, onCreateVariant }) => {
    const scrollRef = useRef(null);

    // Auto-scroll to bottom of messages
    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTo({
                top: scrollRef.current.scrollHeight,
                behavior: 'smooth'
            });
        }
    }, [messages]);

    if (isHistoryLoading) {
        return (
            <div className="h-full w-full bg-brand-dark overflow-y-auto pt-24 pb-40 px-4 md:px-20 lg:px-40">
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
            className="h-full w-full bg-brand-dark overflow-y-auto overflow-x-hidden pt-24 pb-[19rem] md:pb-[21rem] px-4 md:px-20 lg:px-40 scroll-smooth"
        >
            <div className="max-w-4xl mx-auto space-y-12 pb-20">
                {messages.map((msg, index) => {
                    // 1. AGENT PLAN (Text)
                    if (msg.type === 'agent_plan') {
                        const parsed = parsePlanAndQuestion(msg.text);
                        return (
                            <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out flex w-full justify-start">
                                <div className="max-w-2xl bg-gray-900/80 border border-gray-700/50 backdrop-blur-md rounded-2xl p-6 shadow-xl">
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
                                        <div>
                                            <p className="text-[11px] uppercase tracking-wider text-emerald-300/90 font-semibold mb-1.5">Plan</p>
                                            <p className="text-gray-200 text-lg leading-8 font-normal">
                                                {parsed.plan}
                                            </p>
                                        </div>
                                        {parsed.question && (
                                            <div>
                                                <p className="text-[11px] uppercase tracking-wider text-sky-300/90 font-semibold mb-1.5">Question</p>
                                                <p className="text-gray-100 text-lg leading-8 font-medium">
                                                    {parsed.question}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    }

                    if (msg.type === 'refined_prompt') {
                        const promptBlocks = parsePromptBlocks(msg.text || '');
                        return (
                            <div key={msg.id} className="group animate-in fade-in slide-in-from-bottom-8 duration-700 ease-out flex w-full justify-start">
                                <div className="max-w-3xl bg-indigo-950/40 border border-indigo-500/30 backdrop-blur-md rounded-2xl p-5 shadow-xl">
                                    <div className="flex items-center gap-2 mb-2">
                                        <span className="text-[11px] uppercase tracking-wider text-indigo-200 font-semibold">Refined Prompt (Exact)</span>
                                        <span className="text-[10px] text-gray-500">{msg.timestamp}</span>
                                    </div>
                                    <div className="space-y-4">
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
                                        {msg.prompt}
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
                    const promptUsed = (msg.refinedPrompt || msg.prompt || '').trim();
                    const hasAdjacentRefinedPrompt = Boolean(
                        messages[index - 1]?.type === 'refined_prompt' ||
                        messages[index + 1]?.type === 'refined_prompt'
                    );
                    const showPromptUsed = Boolean(showMediaFrame && promptUsed && !hasAdjacentRefinedPrompt);
                    const promptUsedBlocks = parsePromptBlocks(promptUsed);
                    const headerPrompt = msg.prompt === 'Generating final video...' ? 'Final video generation' : msg.prompt;
                    const generationTimeline = Array.isArray(msg.generationTimeline) ? msg.generationTimeline : [];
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
                                        {msg.displayName || headerPrompt}
                                    </p>
                                </div>
                            </div>

                            {showPromptUsed && (
                                <div className="mb-3 mx-auto max-w-3xl p-4 rounded-xl border border-indigo-400/25 bg-gradient-to-br from-indigo-950/40 to-slate-950/40">
                                    <div className="flex items-center justify-between mb-2">
                                        <p className="text-[10px] uppercase tracking-wider text-indigo-200/90 font-semibold">Prompt Used</p>
                                        <span className="text-[10px] text-indigo-200/60">Exact input to generation</span>
                                    </div>
                                    <div className="space-y-3 max-h-56 overflow-auto pr-1">
                                        {promptUsedBlocks.map((block, idx) => (
                                            <div key={`${msg.id}-prompt-used-${idx}`} className="rounded-lg border border-indigo-300/15 bg-black/20 p-2.5">
                                                {block.heading && (
                                                    <p className="text-[10px] uppercase tracking-wide text-indigo-200 font-semibold mb-1">
                                                        {block.heading}
                                                    </p>
                                                )}
                                                <p className="text-indigo-100 text-xs leading-5 whitespace-pre-wrap">
                                                    {block.body}
                                                </p>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {isIntentPlanningPhase && (
                                <div className="mx-11 mt-1 max-w-2xl rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                                    <p className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
                                        Processing
                                    </p>
                                    <p className="text-sm text-gray-200">
                                        {msg.statusText || 'Understanding your request...'}
                                    </p>
                                </div>
                            )}

                            {generationTimeline.length > 0 && (
                                <div className="mx-11 mt-2 max-w-2xl rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                                    <p className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-2">Generation Timeline</p>
                                    <div className="space-y-1.5">
                                        {generationTimeline.map((step) => (
                                            <div key={step.id} className="flex items-center justify-between gap-4 text-xs">
                                                <span className={`${step.state === 'error' ? 'text-red-300' : step.state === 'success' ? 'text-emerald-300' : 'text-gray-200'}`}>
                                                    {step.label}
                                                </span>
                                                <span className="text-gray-500">{step.timestamp}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Video / Loading State Container */}
                            {showMediaFrame && (
                                <div className={`relative w-full ${mediaWidthClass} ${aspectClass} bg-black rounded-xl overflow-hidden shadow-2xl border border-gray-800/50 group-hover:border-indigo-500/30 transition-all duration-500 mx-auto`}>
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
                                            {msg.generatedText && (
                                                <div className="absolute bottom-4 left-4 right-4 p-3 z-20 pointer-events-none bg-black/40 backdrop-blur-md rounded-lg opacity-0 group-hover/image:opacity-100 transition-opacity duration-500 border border-white/5">
                                                    <p className="text-white text-xs font-medium leading-snug">
                                                        {msg.generatedText.description}
                                                    </p>
                                                </div>
                                            )}
                                            <div className="absolute top-4 right-4 z-20 bg-black/60 text-white text-[10px] px-2 py-1 rounded backdrop-blur-md border border-white/10">
                                                AI Generated Image
                                            </div>
                                        </div>
                                    ) : msg.videoUrl ? (
                                        <div className="relative w-full h-full group/video">
                                            <video
                                                src={msg.videoUrl}
                                                controls
                                                autoPlay={index === messages.length - 1} // Only autoplay if it's the last message
                                                className="w-full h-full object-contain relative z-10 bg-black"
                                            />
<<<<<<< HEAD
=======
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
                                            {msg.generatedText && (
                                                <div className="absolute bottom-4 left-4 right-4 p-3 z-20 pointer-events-none bg-black/40 backdrop-blur-md rounded-lg opacity-0 group-hover/video:opacity-100 transition-opacity duration-500 border border-white/5">
                                                    <p className="text-white text-xs font-medium leading-snug">
                                                        {msg.generatedText.description}
                                                    </p>
                                                </div>
                                            )}
>>>>>>> 73d5bd22a0456fbcc8ec91866098f9f94afe4458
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
                                <div className="mt-3 mx-auto max-w-3xl flex flex-wrap items-center justify-end gap-2">
                                    <button onClick={() => onCreateVariant && onCreateVariant({ messageId: msg.id })} className="rounded-full border border-indigo-300/40 bg-indigo-900/30 px-3 py-1 text-xs text-indigo-100 hover:bg-indigo-800/40">Variant</button>
                                    <button onClick={() => onVideoAction && onVideoAction({ action: 'save_template', messageId: msg.id })} className="rounded-full border border-emerald-300/40 bg-emerald-900/20 px-3 py-1 text-xs text-emerald-100 hover:bg-emerald-800/30">Save Template</button>
                                    <button onClick={() => onVideoAction && onVideoAction({ action: 'duplicate', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">Duplicate</button>
                                    <button onClick={() => onVideoAction && onVideoAction({ action: 'rename', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">Rename</button>
                                    <button onClick={() => onVideoAction && onVideoAction({ action: 'move_to_end', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">Move to Chat End</button>
                                    <button onClick={() => onVideoAction && onVideoAction({ action: 'toggle_pin', messageId: msg.id })} className="rounded-full border border-white/20 px-3 py-1 text-xs text-gray-100 hover:bg-white/10">{msg.isPinned ? 'Unpin' : 'Pin'}</button>
                                    <button onClick={() => onVideoAction && onVideoAction({ action: 'delete', messageId: msg.id })} className="rounded-full border border-red-300/40 bg-red-900/20 px-3 py-1 text-xs text-red-100 hover:bg-red-800/30">Delete</button>
                                </div>
                            )}

                            {msg.error && (
                                <div className="mt-3 mx-auto max-w-3xl rounded-xl border border-red-400/25 bg-red-950/25 p-4">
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
                                <div className="mt-4 mx-auto max-w-3xl rounded-xl border border-indigo-400/25 bg-indigo-950/25 p-4">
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
                                <div className="mt-3 mx-auto max-w-3xl flex items-center justify-end gap-2">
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
                    );
                })}
            </div>
        </div>
    );
};

export default Canvas;
