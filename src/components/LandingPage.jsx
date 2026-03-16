import React, { useMemo, useState, useRef, useEffect } from 'react';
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
    const videoRef = useRef(null);

    // Scroll animation refs
    const mainScrollRef = useRef(null);
    const section1Ref = useRef(null);
    const promptTextRef = useRef(null);
    const scrollVideoRef = useRef(null);
    const promptInputContainerRef = useRef(null);
    const mainCardRef = useRef(null);

    // Add refs for Section 3 scrolling animation
    const section3Ref = useRef(null);
    const section3ExpandRef = useRef(null);

    const handleMainScroll = (e) => {
        if (!section1Ref.current) return;
        const scrollY = e.target.scrollTop;
        const sectionTop = section1Ref.current.offsetTop;
        const sectionHeight = section1Ref.current.offsetHeight;
        const clientHeight = e.target.clientHeight;

        const scrollableDistance = sectionHeight - clientHeight;
        if (scrollableDistance <= 0) return;

        let progress = 0;
        if (scrollY >= sectionTop && scrollY <= sectionTop + scrollableDistance) {
            progress = (scrollY - sectionTop) / scrollableDistance;
        } else if (scrollY > sectionTop + scrollableDistance) {
            progress = 1;
        }

        // Update prompt text (typing effect)
        if (promptTextRef.current) {
            const targetPrompt = "kitten shooting laser eyes.";
            const charsToShow = Math.min(Math.floor((progress / 0.7) * targetPrompt.length), targetPrompt.length);
            promptTextRef.current.innerText = targetPrompt.slice(0, charsToShow);
        }

        // Update video visibility
        if (scrollVideoRef.current) {
            if (progress > 0.8) {
                scrollVideoRef.current.style.opacity = '1';
                scrollVideoRef.current.style.transform = 'scale(1)';
                if (scrollVideoRef.current.paused) {
                    scrollVideoRef.current.play().catch(() => { });
                }

                if (promptInputContainerRef.current) {
                    promptInputContainerRef.current.style.transform = 'translateY(120px) scale(0.9)';
                }
                if (mainCardRef.current) {
                    mainCardRef.current.style.transform = 'scale(1.08)';
                }
            } else {
                scrollVideoRef.current.style.opacity = '0';
                scrollVideoRef.current.style.transform = 'scale(0.95)';
                if (!scrollVideoRef.current.paused) {
                    scrollVideoRef.current.pause();
                }

                if (promptInputContainerRef.current) {
                    promptInputContainerRef.current.style.transform = 'translateY(16px) scale(1)';
                }
                if (mainCardRef.current) {
                    mainCardRef.current.style.transform = 'scale(1)';
                }
            }
        }

        // Section 3 Animation logic
        if (section3Ref.current) {
            const s3Top = section3Ref.current.offsetTop;
            const s3Height = section3Ref.current.offsetHeight;
            const scrollableDist3 = s3Height - clientHeight;

            let progress3 = 0;
            if (scrollableDist3 > 0) {
                if (scrollY >= s3Top && scrollY <= s3Top + scrollableDist3) {
                    progress3 = (scrollY - s3Top) / scrollableDist3;
                } else if (scrollY > s3Top + scrollableDist3) {
                    progress3 = 1;
                }
            }

            if (section3ExpandRef.current) {
                // Expanding the inner box logic
                const newWidth = 40 + (progress3 * 50); // goes from 40% to 90%
                const newHeight = 40 + (progress3 * 40); // goes from 40% to 80%
                section3ExpandRef.current.style.width = `${progress3 > 0 ? newWidth : 40}%`; // Fallback to 40% min if not scrolling yet
                section3ExpandRef.current.style.height = `${progress3 > 0 ? newHeight : 40}%`;

                // Max sizes as pixels if progress hasn't started
                if (progress3 === 0) {
                    section3ExpandRef.current.style.width = '160px'; // w-40
                    section3ExpandRef.current.style.height = '160px'; // h-40
                }
            }

            if (videoRef.current) {
                if (progress3 > 0.1) {
                    videoRef.current.style.opacity = '1';
                    videoRef.current.style.mixBlendMode = 'normal';
                    videoRef.current.style.transform = 'scale(1.1) translateX(16px)';
                    if (videoRef.current.paused) {
                        videoRef.current.play().catch(() => { });
                    }
                } else {
                    videoRef.current.style.opacity = '0.7';
                    videoRef.current.style.mixBlendMode = 'overlay';
                    videoRef.current.style.transform = 'scale(1) translateX(0)';
                    if (!videoRef.current.paused) {
                        videoRef.current.pause();
                    }
                }
            }
        }
    };

    const [autoEnhance, setAutoEnhance] = useState(true);
    const [resolution, setResolution] = useState(75); // 0-100
    const [duration, setDuration] = useState(16); // 1-60 seconds
    const [selectedOption, setSelectedOption] = useState('Marketing & Storytelling');

    const questionnaireOptions = [
        'Social Media',
        'Marketing & Storytelling',
        'Personal Vlog',
        'Educational Content'
    ];

    const getResolutionLabel = (val) => {
        if (val < 25) return '720p HD';
        if (val < 50) return '1080p FHD';
        if (val < 80) return '4K UHD';
        return '8K RAW';
    };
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
        <div
                ref={mainScrollRef}
                onScroll={handleMainScroll}
                className="relative h-screen w-full snap-y snap-mandatory overflow-y-auto overflow-x-hidden text-white"
            >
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
                </div>

                {/* Modern Content Grid */}
                <div className="relative z-10 mx-auto w-full max-w-6xl px-5 md:px-8">
                    <div className="flex flex-col">

                        {/* Intro Feature */}
                        <section ref={section1Ref} className="relative h-[250vh] w-full snap-start">
                            <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center gap-10 md:flex-row md:even:flex-row-reverse px-5 md:px-8">
                                <div className="flex-1 space-y-5 text-center md:text-left">
                                    <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                                        Create at the speed of thought.
                                    </h2>
                                    <p className="text-lg text-slate-400">
                                        Turn any idea into a dynamic visual experience in seconds. Focus on your vision while our AI handles the complexity.
                                    </p>
                                </div>
                                <div className="flex-1 p-4 w-full relative z-0 mt-20 md:mt-0">
                                    <div ref={mainCardRef} className="aspect-video w-full rounded-[2.5rem] border border-white/10 bg-gradient-to-br from-indigo-900/40 via-purple-900/20 to-cyan-900/40 flex flex-col items-center justify-center relative overflow-hidden shadow-2xl backdrop-blur-xl group transition-transform duration-700 ease-out [mask-image:-webkit-radial-gradient(white,black)] scale-[0.85] md:scale-90">
                                        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:40px_40px] opacity-30"></div>

                                        {/* Floating Video Subject representation */}
                                        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-32 h-32 bg-cyan-400/20 rounded-full blur-2xl group-hover:scale-150 transition-transform duration-700"></div>

                                        {/* Floating Prompt Input Mockup */}
                                        <div ref={promptInputContainerRef} className="relative z-20 w-3/4 max-w-sm rounded-2xl bg-white/10 border border-white/20 p-3 shadow-2xl backdrop-blur-md transform translate-y-4 transition-all duration-700 ease-out">
                                            <div className="flex items-center gap-3">
                                                <div className="w-6 h-6 rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500 flex items-center justify-center">
                                                    <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
                                                </div>
                                                <div className="flex-1 flex items-center h-6">
                                                    <span ref={promptTextRef} className="text-sm font-medium text-white/90"></span>
                                                    <span className="inline-block w-1.5 h-4 ml-0.5 bg-cyan-400 animate-pulse"></span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Scroll-driven Video Player */}
                                        <video
                                            ref={scrollVideoRef}
                                            src="/video-1773689230835.mp4"
                                            muted
                                            loop
                                            playsInline
                                            className="absolute inset-0 w-full h-full object-cover rounded-[2.5rem] opacity-0 scale-95 transition-all duration-700 pointer-events-none z-10"
                                        />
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
                                <div className="h-72 w-full rounded-[2.5rem] border border-white/10 bg-black/40 p-8 shadow-2xl backdrop-blur-xl flex flex-col justify-center overflow-hidden">
                                    <div className="space-y-3 w-full">
                                        {questionnaireOptions.map((option) => (
                                            <div
                                                key={option}
                                                onClick={() => setSelectedOption(option)}
                                                className={`h-12 w-full rounded-2xl flex items-center px-5 cursor-pointer transition-all duration-300 ${selectedOption === option
                                                    ? 'bg-indigo-500/20 border border-indigo-500/50 shadow-[0_0_20px_rgba(99,102,241,0.1)]'
                                                    : 'bg-white/5 border border-white/10 hover:bg-white/10'
                                                    }`}
                                            >
                                                <span className={`text-sm ${selectedOption === option ? 'text-indigo-200' : 'text-white/70'}`}>
                                                    For {option.toLowerCase()}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </section>

                        {/* Feature 3: Image to Video */}
                        <section ref={section3Ref} className="relative h-[250vh] w-full snap-start">
                            <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center gap-10 md:flex-row md:even:flex-row-reverse px-5 md:px-8">
                                <div className="flex-1 space-y-5 text-center md:text-left">
                                    <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                                        Breathe life into your photos.
                                    </h2>
                                    <p className="text-lg text-slate-400">
                                        Upload an image and let advanced generation technology expand it with stunning motion and cinematic effects.
                                    </p>
                                </div>
                                <div className="flex-[1.3] lg:flex-[1.5] p-4 w-full h-[400px] lg:h-[500px] flex gap-4 relative">
                                    {/* Base container with smooth rounded corners */}
                                    <div className="absolute inset-4 rounded-[2.5rem] bg-gradient-to-br from-[#0b1529] to-slate-900 border border-white/10 overflow-hidden shadow-2xl group flex items-center justify-center">

                                        {/* Abstract Grid Background */}
                                        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:16px_16px]"></div>

                                        {/* The "Image" that transforms into "Video" */}
                                        <div
                                            ref={section3ExpandRef}
                                            className="relative w-40 h-40 bg-gradient-to-tr from-indigo-500/40 to-cyan-500/40 rounded-3xl border border-white/20 shadow-lg transition-all duration-[800ms] ease-out flex flex-col items-center justify-center overflow-hidden"
                                        >
                                            <video
                                                ref={videoRef}
                                                src="/48a92250-ec9f-4052-b26f-f4feb50d129e.mp4"
                                                muted
                                                loop
                                                playsInline
                                                className="absolute inset-0 w-full h-full object-cover rounded-3xl transition-all duration-[800ms] ease-out mix-blend-overlay opacity-70"
                                            />

                                            {/* "Video" scanning effect and content */}
                                            <div className="absolute inset-0 transition-opacity duration-[800ms] pointer-events-none" style={{ opacity: videoRef.current && videoRef.current.style.opacity === '1' ? 1 : 0 }}>
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent"></div>

                                                {/* Scanning Line Animation */}
                                                <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-transparent to-cyan-400/20 translate-y-[-100%] group-hover:animate-[scan_2s_ease-in-out_infinite]">
                                                    <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-cyan-400 shadow-[0_0_15px_rgba(34,211,238,1)]"></div>
                                                </div>

                                                {/* Mock Video Elements */}
                                                <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between">
                                                    <div className="flex gap-2">
                                                        <div className="w-8 h-8 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/10">
                                                            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>
                                                        </div>
                                                    </div>
                                                    <div className="h-1.5 w-1/3 bg-white/20 rounded-full overflow-hidden">
                                                        <div className="h-full bg-cyan-400 w-full animate-pulse"></div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                    </div>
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
                                <div className="w-full rounded-[2.5rem] border border-white/10 bg-[#0b1529]/60 p-8 shadow-2xl backdrop-blur-xl overflow-hidden">
                                    <div className="flex justify-between items-center mb-8">
                                        <span className="text-base font-medium text-white/90">Auto-Enhance</span>
                                        <div
                                            onClick={() => setAutoEnhance(!autoEnhance)}
                                            className={`w-10 h-5 rounded-full flex p-0.5 shadow-inner cursor-pointer transition-all duration-300 ${autoEnhance ? 'bg-gradient-to-r from-cyan-500 to-indigo-500 justify-end' : 'bg-white/20 justify-start'}`}
                                        >
                                            <div className="w-4 h-4 rounded-full bg-white shadow-sm"></div>
                                        </div>
                                    </div>
                                    <div className="space-y-6">
                                        <div>
                                            <div className="flex justify-between text-sm text-slate-400 mb-3"><span>Resolution</span><span className="text-cyan-300 font-mono">{getResolutionLabel(resolution)}</span></div>
                                            <div className="relative h-2 w-full bg-black/40 rounded-full border border-white/5">
                                                {/* Visual Track */}
                                                <div
                                                    className="absolute left-0 top-0 h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 pointer-events-none transition-all duration-150"
                                                    style={{ width: `${resolution}%` }}
                                                >
                                                    <div className="absolute right-0 top-0 bottom-0 w-4 bg-white/30 blur-sm"></div>
                                                </div>
                                                {/* Invisible Native Input */}
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="100"
                                                    value={resolution}
                                                    onChange={(e) => setResolution(e.target.value)}
                                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                                />
                                            </div>
                                        </div>
                                        <div>
                                            <div className="flex justify-between text-sm text-slate-400 mb-3"><span>Duration</span><span className="text-cyan-300 font-mono">{duration}s</span></div>
                                            <div className="relative h-2 w-full bg-black/40 rounded-full border border-white/5">
                                                {/* Visual Track */}
                                                <div
                                                    className="absolute left-0 top-0 h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 pointer-events-none transition-all duration-150"
                                                    style={{ width: `${(duration / 60) * 100}%` }}
                                                >
                                                    <div className="absolute right-0 top-0 bottom-0 w-4 bg-white/30 blur-sm"></div>
                                                </div>
                                                {/* Invisible Native Input */}
                                                <input
                                                    type="range"
                                                    min="1"
                                                    max="60"
                                                    value={duration}
                                                    onChange={(e) => setDuration(e.target.value)}
                                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                                />
                                            </div>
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
    );
};

export default LandingPage;
