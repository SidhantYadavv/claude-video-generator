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
        <div className="relative min-h-screen w-full overflow-hidden text-white">
            <VideoBackground />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#040816]/65 via-[#040816]/82 to-[#040816]" />
            <div className="pointer-events-none absolute -top-24 left-1/4 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
            <div className="pointer-events-none absolute top-1/4 right-10 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />

            <div className="relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col px-5 pb-10 pt-6 md:px-8">
                <nav className="flex items-center justify-between rounded-2xl border border-white/10 bg-[#091122]/70 px-4 py-3 backdrop-blur-xl">
                    <button onClick={() => navigate('/')} className="flex items-center gap-2">
                        <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500" />
                        <div className="text-left">
                            <p className="text-sm font-semibold tracking-wide text-cyan-100">Modiva Studio</p>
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

                <main className="mx-auto flex w-full max-w-3xl flex-1 items-center">
                    <section className="w-full rounded-3xl border border-white/15 bg-[#0b1529]/72 p-6 shadow-2xl backdrop-blur-xl md:p-8">
                        <p className="text-xs uppercase tracking-[0.28em] text-cyan-300/90">Create in seconds</p>
                        <h1 className="mt-3 text-4xl font-semibold leading-tight md:text-6xl">
                            Turn one prompt into a
                            <span className="bg-gradient-to-r from-cyan-300 via-indigo-200 to-sky-200 bg-clip-text text-transparent"> polished video</span>
                        </h1>
                        <p className="mt-5 text-base leading-7 text-slate-300 md:text-lg">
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

                        <div className="mt-4 flex flex-wrap gap-2">
                            {suggestedPrompts.slice(0, 3).map((examplePrompt) => (
                                <button
                                    key={examplePrompt}
                                    onClick={() => setPrompt(examplePrompt)}
                                    className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/[0.12]"
                                >
                                    {examplePrompt}
                                </button>
                            ))}
                        </div>
                        <p className="mt-3 text-xs text-slate-400">Tip: press Enter to start quickly.</p>
                    </section>
                </main>

                <div className="mt-6 text-center text-sm text-slate-400">
                    <button onClick={() => navigate('/terms')} className="transition hover:text-white">Terms</button>
                    <span className="mx-2">•</span>
                    <button onClick={() => navigate('/privacy')} className="transition hover:text-white">Privacy</button>
                </div>
            </div>
        </div>
    );
};

export default LandingPage;
