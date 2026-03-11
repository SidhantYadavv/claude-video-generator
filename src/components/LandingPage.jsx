import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import VideoBackground from './VideoBackground';

const suggestedPrompts = [
    'Product launch video for a new AI planner app',
    'Short ad for a downtown rental listing',
    'Fast social promo for a coffee shop opening',
    'Brand teaser video for a premium furniture studio',
];

const LandingPage = () => {
    const navigate = useNavigate();
    const [prompt, setPrompt] = useState('');
    const rotatingPlaceholder = useMemo(
        () => suggestedPrompts[Math.floor(Math.random() * suggestedPrompts.length)],
        []
    );

    const submitPrompt = () => {
        const trimmed = prompt.trim();
        if (!trimmed) return;
        navigate(`/create?prompt=${encodeURIComponent(trimmed)}`);
    };

    const handleKeyDown = (event) => {
        if (event.key === 'Enter') submitPrompt();
    };

    return (
        <div className="relative h-screen w-full snap-y snap-mandatory overflow-y-auto overflow-x-hidden text-white">
            <VideoBackground />
            <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-[#040816]/40 via-[#040816]/60 to-[#040816]/80" />
            <div className="pointer-events-none absolute -top-24 left-1/4 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
            <div className="pointer-events-none absolute top-1/4 right-10 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />

            {/* Hero Section */}
            <div className="relative z-10 mx-auto flex h-screen min-h-screen max-w-6xl snap-start flex-col px-5 pb-10 pt-6 md:px-8">
                <nav className="flex items-center justify-between px-4 py-3">
                    <button onClick={() => navigate('/')} className="flex items-center gap-2">
                        <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500" />
                        <div className="text-left">
                            <p className="text-sm font-semibold tracking-wide text-cyan-100">Clawd Video</p>
                            <p className="text-[11px] text-slate-300">AI Video Generator</p>
                        </div>
                    </button>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => navigate('/sign-in')}
                            className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-black transition hover:bg-slate-200"
                        >
                            Sign In
                        </button>
                    </div>
                </nav>

                <main className="mx-auto flex w-full max-w-4xl flex-1 items-center justify-center text-center">
                    <section className="w-full p-6 md:p-8">
                        <p className="text-xs uppercase tracking-[0.28em] text-cyan-300/90">Create in seconds</p>
                        <h1 className="mt-3 text-4xl font-semibold leading-tight md:text-6xl">
                            Turn one prompt into a
                            <span className="bg-gradient-to-r from-cyan-300 via-indigo-200 to-sky-200 bg-clip-text text-transparent"> polished video</span>
                        </h1>
                        <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-slate-300 md:text-lg">
                            Describe what you want. We handle prompt refinement, scene direction, and final generation.
                        </p>

                        <div className="mt-7 rounded-2xl border border-white/10 bg-black/30 p-2">
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                <input
                                    type="text"
                                    value={prompt}
                                    onChange={(event) => setPrompt(event.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder={rotatingPlaceholder}
                                    className="w-full bg-transparent px-4 py-3 text-base text-white placeholder:text-slate-400 outline-none"
                                />
                                <button
                                    onClick={submitPrompt}
                                    className="rounded-xl bg-gradient-to-r from-cyan-400 to-indigo-500 px-5 py-3 text-sm font-semibold text-black transition hover:brightness-110"
                                >
                                    Generate
                                </button>
                            </div>
                        </div>

                        <p className="mt-5 text-xs text-slate-400">Tip: press Enter to start quickly.</p>
                    </section>
                </main>

                {/* Modern Content Grid */}
                <div className="relative z-10 mx-auto w-full max-w-6xl px-5 md:px-8">
                    <div className="flex flex-col">

                        {/* Intro Feature */}
                        <section className="flex h-screen snap-center flex-col items-center justify-center gap-10 md:flex-row md:even:flex-row-reverse">
                            <div className="flex-1 space-y-5 text-center md:text-left">
                                <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                                    Create at the speed of thought.
                                </h2>
                                <p className="text-lg text-slate-400">
                                    Turn any idea into a dynamic visual experience in seconds. Focus on your vision while our AI handles the complexity.
                                </p>
                            </div>
                            <div className="flex-1 p-4 w-full">
                                <div className="aspect-video w-full rounded-4xl border border-white/10 bg-black/40 p-2 shadow-2xl backdrop-blur-xl group">
                                    <div className="h-full w-full rounded-3xl bg-gradient-to-br from-indigo-900/40 via-purple-900/20 to-cyan-900/40 flex flex-col items-center justify-center relative overflow-hidden shadow-inner">
                                        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:40px_40px] opacity-30"></div>

                                        {/* Floating Video Subject representation */}
                                        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-32 h-32 bg-cyan-400/20 rounded-full blur-2xl group-hover:scale-150 transition-transform duration-700"></div>

                                        {/* Floating Prompt Input Mockup */}
                                        <div className="relative z-10 w-3/4 max-w-sm rounded-2xl bg-white/10 border border-white/20 p-3 shadow-2xl backdrop-blur-md transform translate-y-4 group-hover:-translate-y-2 transition-transform duration-500">
                                            <div className="flex items-center gap-3">
                                                <div className="w-6 h-6 rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500 flex items-center justify-center">
                                                    <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
                                                </div>
                                                <div className="flex-1">
                                                    <div className="h-2 w-3/4 bg-white/30 rounded-full mb-1.5"></div>
                                                    <div className="h-2 w-1/2 bg-white/10 rounded-full"></div>
                                                </div>
                                                <div className="w-6 h-6 rounded-lg bg-white/10 border border-white/10 flex items-center justify-center">
                                                    <svg className="w-3 h-3 text-white/70 animate-bounce" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </section>

                        {/* Feature 2: Questionnaire */}
                        <section className="flex h-screen snap-center flex-col items-center justify-center gap-10 md:flex-row md:even:flex-row-reverse">
                            <div className="flex-1 space-y-5 text-center md:text-left">
                                <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                                    Not sure where to start?
                                </h2>
                                <p className="text-lg text-slate-400">
                                    Answer a few quick questions. Our AI analyzes your goals and guides you step-by-step to the perfect video.
                                </p>
                            </div>
                            <div className="flex-1 p-4 w-full relative">
                                <div className="absolute -left-4 top-10 h-48 w-48 rounded-full bg-indigo-500/20 blur-3xl"></div>
                                <div className="h-72 w-full rounded-4xl border border-white/10 bg-black/40 p-8 shadow-2xl backdrop-blur-xl flex flex-col justify-between">
                                    <div className="space-y-4">
                                        <div className="h-5 w-1/3 rounded-full bg-white/20"></div>
                                        <div className="h-4 w-1/2 rounded-full bg-white/10"></div>
                                    </div>
                                    <div className="space-y-3">
                                        <div className="h-12 w-full rounded-2xl bg-white/5 border border-white/10 flex items-center px-5 transition hover:bg-white/10"><span className="text-sm text-white/70">For social media</span></div>
                                        <div className="h-12 w-full rounded-2xl bg-indigo-500/20 border border-indigo-500/50 flex items-center px-5 transition shadow-[0_0_20px_rgba(99,102,241,0.1)]"><span className="text-sm text-indigo-200">For marketing & storytelling</span></div>
                                    </div>
                                </div>
                            </div>
                        </section>

                        {/* Feature 3: Image to Video */}
                        <section className="flex h-screen snap-center flex-col items-center justify-center gap-10 md:flex-row md:even:flex-row-reverse">
                            <div className="flex-1 space-y-5 text-center md:text-left">
                                <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                                    Breathe life into your photos.
                                </h2>
                                <p className="text-lg text-slate-400">
                                    Upload an image and let advanced generation technology expand it with stunning motion and cinematic effects.
                                </p>
                            </div>
                            <div className="flex-1 p-4 w-full flex gap-4">
                                <div className="h-64 flex-1 rounded-4xl bg-gradient-to-t from-[#0b1529] to-slate-800 border border-white/10 overflow-hidden relative group shadow-2xl">
                                    <div className="absolute inset-0 flex items-center justify-center opacity-30">
                                        <svg className="w-12 h-12 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                                    </div>
                                    <div className="absolute inset-x-0 bottom-0 p-4 bg-black/60 backdrop-blur-md translate-y-full group-hover:translate-y-0 transition-transform duration-300">
                                        <p className="text-xs font-medium text-white/90">Source Image</p>
                                    </div>
                                </div>
                                <div className="h-64 flex-1 rounded-4xl bg-gradient-to-bl from-cyan-900/50 to-indigo-950/50 border border-white/10 flex items-center justify-center relative shadow-[0_0_40px_rgba(34,211,238,0.1)] overflow-hidden">
                                    <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/5 to-transparent -translate-x-full animate-[shimmer_2s_infinite]"></div>
                                    <div className="w-10 h-10 rounded-full border-t-2 border-r-2 border-cyan-400 animate-spin"></div>
                                </div>
                            </div>
                        </section>

                        {/* Feature 4: Control */}
                        <section className="flex h-screen snap-center flex-col items-center justify-center gap-10 md:flex-row md:even:flex-row-reverse">
                            <div className="flex-1 space-y-5 text-center md:text-left">
                                <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                                    Imagine it. Control it.
                                </h2>
                                <p className="text-lg text-slate-400">
                                    Stay in control of length, resolution, and style. Our intuitive tools give you layout flexibility while the AI handles the heavy lifting.
                                </p>
                            </div>
                            <div className="flex-1 p-4 w-full">
                                <div className="w-full rounded-4xl border border-white/10 bg-[#0b1529]/60 p-8 shadow-2xl backdrop-blur-xl">
                                    <div className="flex justify-between items-center mb-8">
                                        <span className="text-base font-medium text-white/90">Generation Settings</span>
                                        <div className="w-10 h-5 rounded-full bg-gradient-to-r from-cyan-500 to-indigo-500 flex justify-end p-0.5 shadow-inner"><div className="w-4 h-4 rounded-full bg-white shadow-sm"></div></div>
                                    </div>
                                    <div className="space-y-6">
                                        <div>
                                            <div className="flex justify-between text-sm text-slate-400 mb-3"><span>Resolution</span><span className="text-cyan-300 font-mono">4K UHD</span></div>
                                            <div className="h-2 w-full bg-black/40 rounded-full overflow-hidden border border-white/5"><div className="w-3/4 h-full bg-gradient-to-r from-indigo-500 to-cyan-400 rounded-full relative"><div className="absolute right-0 top-0 bottom-0 w-4 bg-white/30 blur-sm"></div></div></div>
                                        </div>
                                        <div>
                                            <div className="flex justify-between text-sm text-slate-400 mb-3"><span>Duration</span><span className="text-cyan-300 font-mono">16s</span></div>
                                            <div className="h-2 w-full bg-black/40 rounded-full overflow-hidden border border-white/5"><div className="w-1/2 h-full bg-gradient-to-r from-indigo-500 to-cyan-400 rounded-full relative"><div className="absolute right-0 top-0 bottom-0 w-4 bg-white/30 blur-sm"></div></div></div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </section>

                    </div>
                </div>

                <div className="relative z-10 mx-auto flex h-[30vh] w-full max-w-4xl snap-end flex-col justify-end pb-8 text-center text-sm text-slate-400">
                    <div>
                        <button onClick={() => navigate('/terms', { state: { fromLandingPage: true } })} className="transition hover:text-white">Terms</button>
                        <span className="mx-2">•</span>
                        <button onClick={() => navigate('/privacy', { state: { fromLandingPage: true } })} className="transition hover:text-white">Privacy</button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LandingPage;
