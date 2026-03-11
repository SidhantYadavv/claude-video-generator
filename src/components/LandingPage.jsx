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

                {/* Additional Information Sections Below Hero Container */}
                <div className="relative z-10 mx-auto flex w-full max-w-4xl flex-col px-4 text-center">

                    {/* Intro */}
                    <section className="flex h-screen snap-center flex-col items-center justify-center">
                        <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Intro</h2>
                        <div className="mt-4 h-1 w-12 rounded bg-gradient-to-r from-cyan-400 to-indigo-500"></div>
                        <p className="mt-6 text-base leading-relaxed text-slate-300 md:text-lg">
                            Creating compelling video content shouldn’t require complex tools or hours of editing.
                            Our AI is designed to simplify the entire creative process, turning your ideas into
                            dynamic visual experiences in seconds. Whether you’re exploring a new concept,
                            telling a story, or bringing a moment to life, the platform adapts to your vision
                            and helps transform it into something engaging and shareable. With intelligent
                            guidance and powerful creative flexibility, you can focus on the idea while
                            the AI handles the complexity.
                        </p>
                    </section>

                    {/* Not sure what you're looking for? */}
                    <section className="flex h-screen snap-center flex-col items-center justify-center">
                        <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
                            Not sure where to start? We’ve got you covered.
                        </h2>
                        <div className="mt-4 h-1 w-12 rounded bg-gradient-to-r from-cyan-400 to-indigo-500"></div>
                        <p className="mt-6 text-base leading-relaxed text-slate-300 md:text-lg">
                            Our AI begins by asking a few quick questions to understand what you’re trying to create.
                            Whether you’re making content for social media, marketing, storytelling, or personal projects,
                            the system analyzes your goals and guides you step-by-step toward generating the perfect video.
                            Instead of navigating complicated tools, you simply describe what you want—and our AI handles the rest.
                        </p>
                    </section>

                    {/* What matters to you, brought to life */}
                    <section className="flex h-screen snap-center flex-col items-center justify-center">
                        <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
                            Turn what matters to you into a powerful video.
                        </h2>
                        <div className="mt-4 h-1 w-12 rounded bg-gradient-to-r from-cyan-400 to-indigo-500"></div>
                        <p className="mt-6 text-base leading-relaxed text-slate-300 md:text-lg">
                            Start with something simple: upload a photo or a video that inspires your idea.
                            From there, our AI transforms your input into a fully generated video experience.
                            Using advanced generation technology, it expands your content with motion, effects,
                            and storytelling elements to bring your vision to life in ways that would normally take
                            hours of editing.
                        </p>
                    </section>

                    {/* Don't just dream it, control it */}
                    <section className="flex h-screen snap-center flex-col items-center justify-center">
                        <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
                            Don’t just imagine it—create it your way.
                        </h2>
                        <div className="mt-4 h-1 w-12 rounded bg-gradient-to-r from-cyan-400 to-indigo-500"></div>
                        <p className="mt-6 text-base leading-relaxed text-slate-300 md:text-lg">
                            With our highly customizable interface, you stay in control of every detail. Adjust the video
                            length, resolution, style, and purpose to match exactly what you need—whether it’s a quick
                            social clip, a polished marketing video, or a longer cinematic piece. Our tools give you the
                            flexibility to shape the final result while the AI handles the heavy lifting behind the scenes.
                        </p>
                    </section>
                </div>

                <div className="relative z-10 mx-auto flex w-full max-w-4xl snap-end flex-col justify-end pb-6 pt-12 text-center text-sm text-slate-400">
                    <div>
                        <button onClick={() => navigate('/terms')} className="transition hover:text-white">Terms</button>
                        <span className="mx-2">•</span>
                        <button onClick={() => navigate('/privacy')} className="transition hover:text-white">Privacy</button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LandingPage;
