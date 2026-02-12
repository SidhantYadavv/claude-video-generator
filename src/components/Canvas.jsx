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

const extractABChoices = (question = '') => {
    const normalized = question.replace(/\n/g, ' ').trim();
    const abMatch = normalized.match(/A\)\s*([\s\S]*?)\s*(?:,?\s*or\s*)?B\)\s*([\s\S]*?)(?:\?|$)/i);
    if (!abMatch) return [];
    return [`A) ${abMatch[1].trim()}`, `B) ${abMatch[2].trim()}`];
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

const Canvas = ({ messages = [], onQuickReply, isGenerating, isHistoryLoading = false }) => {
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
            className="h-full w-full bg-brand-dark overflow-y-auto overflow-x-hidden pt-24 pb-40 px-4 md:px-20 lg:px-40 scroll-smooth"
        >
            <div className="max-w-4xl mx-auto space-y-12 pb-20">
                {messages.map((msg, index) => {
                    // 1. AGENT PLAN (Text)
                    if (msg.type === 'agent_plan') {
                        const parsed = parsePlanAndQuestion(msg.text);
                        const abChoices = extractABChoices(parsed.question);
                        const chips = [...abChoices.slice(0, 2), 'Just generate'];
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
                                        {onQuickReply && (
                                            <div className="flex flex-wrap gap-2 pt-1">
                                                {chips.map((chip) => (
                                                    <button
                                                        key={`${msg.id}-${chip}`}
                                                        onClick={() => onQuickReply(chip)}
                                                        disabled={Boolean(isGenerating)}
                                                        className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${isGenerating ? 'bg-gray-800/60 border-gray-700 text-gray-500 cursor-not-allowed' : 'bg-gray-800 border-gray-600 text-gray-200 hover:bg-gray-700 hover:border-gray-500'}`}
                                                    >
                                                        {chip}
                                                    </button>
                                                ))}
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
                    const showMediaFrame = Boolean(msg.isGenerating || msg.imageUrl || msg.videoUrl || msg.error);
                    const promptUsed = (msg.refinedPrompt || msg.prompt || '').trim();
                    const promptUsedBlocks = parsePromptBlocks(promptUsed);
                    const headerPrompt = msg.prompt === 'Generating final video...' ? 'Final video generation' : msg.prompt;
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
                                    </div>
                                    <p className="text-white text-lg font-medium leading-relaxed">
                                        {headerPrompt}
                                    </p>
                                </div>
                            </div>

                            {showMediaFrame && promptUsed && (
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
                                            {msg.generatedText && (
                                                <div className="absolute bottom-4 left-4 right-4 p-3 z-20 pointer-events-none bg-black/40 backdrop-blur-md rounded-lg opacity-0 group-hover/video:opacity-100 transition-opacity duration-500 border border-white/5">
                                                    <p className="text-white text-xs font-medium leading-snug">
                                                        {msg.generatedText.description}
                                                    </p>
                                                </div>
                                            )}
                                        </div>
                                    ) : msg.error ? (
                                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-950/20 text-center p-6">
                                            <div className="w-10 h-10 bg-red-500/20 rounded-full flex items-center justify-center text-red-500 mb-3 text-lg">⚠️</div>
                                            <p className="text-red-400 text-sm font-medium">{msg.error}</p>
                                            <button className="mt-3 text-[10px] font-bold uppercase tracking-widest text-white/50 hover:text-white transition-colors">Retry</button>
                                        </div>
                                    ) : null}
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
