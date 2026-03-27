// Sync Release: 2026-03-18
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
    const section2Ref = useRef(null);
    const promptTextRef = useRef(null);
    const scrollVideoRef = useRef(null);
    const promptInputContainerRef = useRef(null);
    const mainCardRef = useRef(null);

    // Add refs for Section 3 scrolling animation
    const section3Ref = useRef(null);
    const section3ExpandRef = useRef(null);

    // Add refs for Section 4 scrolling animation
    const section4Ref = useRef(null);
    const section4ExpandRef = useRef(null);
    const imagineVideoRef = useRef(null);
    const resolutionSliderRef = useRef(null);
    const resolutionValueRef = useRef(null);
    const speedSliderRef = useRef(null);
    const speedValueRef = useRef(null);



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
        // The first 40% of scroll is the "reading" phase - text, no typing
        // Typing starts at progress=0.4 and finishes by progress=0.8
        if (promptTextRef.current) {
            const targetPrompt = "kitten shooting laser eyes.";
            const typingProgress = Math.max(0, (progress - 0.4) / 0.4); // 0→1 between progress 0.4 and 0.8
            const charsToShow = Math.min(Math.floor(typingProgress * targetPrompt.length), targetPrompt.length);
            promptTextRef.current.innerText = targetPrompt.slice(0, charsToShow);
        }

        // Update video visibility — only shows at progress > 0.9
        if (scrollVideoRef.current) {
            if (progress > 0.9) {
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

        // Section 2 Logic (Questionnaire)
        if (section2Ref.current) {
            const s2Top = section2Ref.current.offsetTop;
            const s2Height = section2Ref.current.offsetHeight;
            const scrollableDist2 = s2Height - clientHeight;

            let progress2 = 0;
            if (scrollableDist2 > 0) {
                if (scrollY >= s2Top && scrollY <= s2Top + scrollableDist2) {
                    progress2 = (scrollY - s2Top) / scrollableDist2;
                } else if (scrollY > s2Top + scrollableDist2) {
                    progress2 = 1;
                }
            }

            // Map progress2 to questionnaireOptions
            const totalOptions = questionnaireOptions.length;
            const introThreshold = 0.2; // First 20% of scroll is intro

            if (progress2 < introThreshold) {
                if (selectedOption !== null) setSelectedOption(null);
            } else {
                // Map 0.2 - 1.0 to options 0 - 3
                const adjustedProgress = (progress2 - introThreshold) / (1 - introThreshold);
                const activeIndex = Math.min(Math.floor(adjustedProgress * totalOptions), totalOptions - 1);
                if (questionnaireOptions[activeIndex] !== selectedOption) {
                    setSelectedOption(questionnaireOptions[activeIndex]);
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

        // Section 4 Animation logic
        if (section4Ref.current) {
            const s4Top = section4Ref.current.offsetTop;
            const s4Height = section4Ref.current.offsetHeight;
            const scrollableDist4 = s4Height - clientHeight;

            let progress4 = 0;
            if (scrollableDist4 > 0) {
                if (scrollY >= s4Top && scrollY <= s4Top + scrollableDist4) {
                    progress4 = (scrollY - s4Top) / scrollableDist4;
                } else if (scrollY > s4Top + scrollableDist4) {
                    progress4 = 1;
                }
            }

            if (section4ExpandRef.current) {
                const newWidth = 40 + (progress4 * 55);

                const blurValue = Math.max(0, 20 * (1 - progress4 * 1.5));
                const grayscaleValue = Math.max(0, 100 * (1 - progress4 * 1.25));
                const saturateValue = progress4 > 0.8 ? 150 : 100;

                section4ExpandRef.current.style.width = `${progress4 > 0 ? newWidth : 40}%`;
                const currentRatio = 1 + (progress4 * (16 / 9 - 1));
                section4ExpandRef.current.style.aspectRatio = `${currentRatio}`;
                section4ExpandRef.current.style.height = progress4 > 0 ? 'auto' : '160px';

                section4ExpandRef.current.style.filter = `blur(${blurValue}px) grayscale(${grayscaleValue}%) saturate(${saturateValue}%)`;

                if (progress4 === 0) {
                    section4ExpandRef.current.style.width = '160px';
                    section4ExpandRef.current.style.height = '160px';
                    section4ExpandRef.current.style.aspectRatio = '1 / 1';
                    section4ExpandRef.current.style.borderRadius = '1.5rem';
                } else {
                    section4ExpandRef.current.style.borderRadius = `${1.5 * (1 - progress4)}rem`;
                }

                // Opacity of the custom video player UI
                const playerUIOpacity = progress4 > 0.8 ? (progress4 - 0.8) * 5 : 0; // fades in from 0.8 to 1.0
                section4ExpandRef.current.style.setProperty('--ui-opacity', playerUIOpacity);

                // Update sliders and playback rate
                if (resolutionSliderRef.current && resolutionValueRef.current) {
                    const resPercent = progress4 * 100;
                    resolutionSliderRef.current.style.width = `${resPercent}%`;
                    const resValue = progress4 < 0.33 ? '480p' : (progress4 < 0.66 ? '1080p' : '4K');
                    resolutionValueRef.current.innerText = resValue;
                }

                if (speedSliderRef.current && speedValueRef.current) {
                    const speed = (0.5 + (progress4 * 1.5)).toFixed(1);
                    const speedPercent = progress4 * 100;
                    speedSliderRef.current.style.width = `${speedPercent}%`;
                    speedValueRef.current.innerText = `${speed}x`;

                    if (imagineVideoRef.current) {
                        imagineVideoRef.current.playbackRate = parseFloat(speed);
                    }
                }
            }

            if (imagineVideoRef.current) {
                if (progress4 > 0.05) {
                    imagineVideoRef.current.style.opacity = '1';
                    imagineVideoRef.current.style.transform = `scale(${1 + (progress4 * 0.1)})`;
                    if (imagineVideoRef.current.paused) {
                        imagineVideoRef.current.play().catch(() => { });
                    }
                } else {
                    imagineVideoRef.current.style.opacity = '0';
                    if (!imagineVideoRef.current.paused) {
                        imagineVideoRef.current.pause();
                    }
                }
            }
        }
    };

    const [autoEnhance, setAutoEnhance] = useState(true);
    const [resolution, setResolution] = useState(75); // 0-100
    const [duration, setDuration] = useState(16); // 1-60 seconds
    const [selectedOption, setSelectedOption] = useState('Marketing & Storytelling');
    const [videoProgress, setVideoProgress] = useState(0);

    const questionnaireOptions = [
        'Social Media',
        'Marketing & Storytelling',
        'Personal Vlog',
        'Educational Content'
    ];

    const questionnaireVideos = {
        'Social Media': '/video-1774372326650.mp4',
        'Marketing & Storytelling': '/video-1774372798925.mp4',
        'Personal Vlog': '/video-1774405738209.mp4',
        'Educational Content': '/video-1774406121067.mp4',
    };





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

                    {/* Intro Feature — Full-Width Cinematic Layout */}
                    <section ref={section1Ref} className="relative h-[350vh] w-full snap-start">
                        <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center overflow-hidden px-5 md:px-8">
                            {/* Centered headline text — fades up as video takes over */}
                            <div className="relative z-20 flex flex-col items-center text-center gap-4 mb-8">
                                <p className="text-xs uppercase tracking-[0.28em] text-cyan-300/70">Step 1 — Imagine</p>
                                <h2 className="text-4xl font-semibold tracking-tight md:text-6xl max-w-3xl leading-tight">
                                    Create at the<br />
                                    <span className="bg-gradient-to-r from-cyan-300 to-indigo-300 bg-clip-text text-transparent">speed of thought.</span>
                                </h2>
                                <p className="text-base text-slate-400 max-w-xl mt-1">
                                    Turn any idea into a dynamic visual experience in seconds. Focus on your vision while our AI handles the complexity.
                                </p>
                            </div>

                            {/* Edge-to-edge widescreen video card */}
                            <div className="relative z-10 w-full max-w-5xl">
                                <div ref={mainCardRef} className="w-full aspect-video rounded-2xl border border-white/10 bg-gradient-to-br from-indigo-900/40 via-purple-900/20 to-cyan-900/40 flex flex-col items-center justify-center relative overflow-hidden shadow-2xl backdrop-blur-xl group transition-all duration-700 ease-out scale-95 hover:scale-100">
                                    <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.04)_1px,transparent_1px)] bg-[size:40px_40px] opacity-30"></div>

                                    {/* Ambient center glow */}
                                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-64 h-64 bg-cyan-400/10 rounded-full blur-3xl group-hover:scale-150 transition-transform duration-700"></div>

                                    {/* Prompt Input Mockup */}
                                    <div ref={promptInputContainerRef} className="relative z-20 w-3/4 max-w-lg rounded-2xl bg-white/10 border border-white/20 p-4 shadow-2xl backdrop-blur-md transform transition-all duration-700 ease-out">
                                        <div className="flex items-center gap-3">
                                            <div className="w-7 h-7 rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500 flex items-center justify-center flex-shrink-0">
                                                <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
                                            </div>
                                            <div className="flex-1 flex items-center h-6">
                                                <span ref={promptTextRef} className="text-sm font-medium text-white/90"></span>
                                                <span className="inline-block w-1.5 h-4 ml-0.5 bg-cyan-400 animate-pulse"></span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Corner labels */}
                                    <div className="absolute top-4 left-5 text-[10px] font-mono text-white/30 uppercase tracking-widest">Live Preview</div>
                                    <div className="absolute top-4 right-5 flex items-center gap-1.5">
                                        <div className="w-2 h-2 rounded-full bg-red-500/60"></div>
                                        <div className="w-2 h-2 rounded-full bg-yellow-400/60"></div>
                                        <div className="w-2 h-2 rounded-full bg-cyan-400/60"></div>
                                    </div>

                                    {/* Scroll-driven Video takeover */}
                                    <video
                                        ref={scrollVideoRef}
                                        src="/video-1773689230835.mp4"
                                        muted
                                        loop
                                        playsInline
                                        className="absolute inset-0 w-full h-full object-cover rounded-2xl opacity-0 scale-95 transition-all duration-700 pointer-events-none z-10"
                                    />
                                </div>
                                {/* Subtle bottom glow */}
                                <div className="absolute -bottom-12 left-1/2 -translate-x-1/2 w-3/4 h-24 bg-indigo-500/20 blur-3xl rounded-full pointer-events-none"></div>
                            </div>
                        </div>
                    </section>

                    {/* Feature 2: Questionnaire — Centered Stack Layout */}
                    <section ref={section2Ref} className="relative h-[400vh] w-full snap-start">
                        <div className="sticky top-0 flex h-screen w-full flex-col items-start justify-center gap-6 px-5 md:px-8">
                            {/* Top caption — small, centered, above cards */}
                            <div className="w-full text-center mb-2">
                                <p className="text-xs uppercase tracking-[0.28em] text-indigo-400/80 mb-2">Step 2 — Choose Your Path</p>
                                <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Not sure where to start?</h2>
                                <p className="text-sm text-slate-500 mt-2 max-w-lg mx-auto">Scroll through our use cases — AI will guide you.</p>
                            </div>

                            {/* Full-width accordion cards */}
                            <div className="w-full space-y-3">
                                {questionnaireOptions.map((option) => (
                                    <div
                                        key={option}
                                        className={`group relative w-full transition-all duration-700 ease-in-out overflow-hidden rounded-2xl border ${selectedOption === option
                                            ? 'h-72 bg-indigo-500/10 border-indigo-500/40 shadow-[0_0_40px_rgba(99,102,241,0.15)]'
                                            : selectedOption === null
                                                ? 'h-14 bg-white/5 border-white/10 opacity-90'
                                                : 'h-14 bg-white/[0.03] border-white/5 opacity-40 scale-[0.99]'
                                            }`}
                                    >
                                        <div className={`absolute top-0 left-0 right-0 h-14 flex items-center justify-between px-6 z-20 transition-all duration-500 ${selectedOption === option ? 'border-b border-white/5' : ''}`}>
                                            <span className={`text-sm font-medium tracking-wide transition-colors ${selectedOption === option ? 'text-indigo-200' : 'text-white/60'}`}>
                                                {option}
                                            </span>
                                            {selectedOption === option && (
                                                <div className="flex items-center gap-1.5">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></div>
                                                    <span className="text-[10px] uppercase tracking-[0.2em] text-cyan-400 font-bold">Active</span>
                                                </div>
                                            )}
                                        </div>

                                        {/* Video Preview Container */}
                                        <div className={`absolute bottom-4 left-6 right-6 top-16 rounded-xl border border-white/10 bg-slate-900/60 transition-all duration-700 ease-out overflow-hidden z-10 ${selectedOption === option ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-4 scale-95'}`}>
                                            <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 to-cyan-500/10"></div>
                                            {questionnaireVideos[option] && (
                                                <video
                                                    key={`${option}-${selectedOption}`}
                                                    src={questionnaireVideos[option]}
                                                    muted loop playsInline autoPlay
                                                    className="absolute inset-0 w-full h-full object-cover z-20 transition-opacity duration-700"
                                                    onCanPlay={(e) => { e.target.style.opacity = '1'; }}
                                                    onError={(e) => {
                                                        e.target.parentElement.querySelector('.video-loader').style.display = 'flex';
                                                        e.target.style.display = 'none';
                                                    }}
                                                />
                                            )}
                                            <div className="video-loader absolute inset-0 flex items-center justify-center z-10">
                                                <div className="flex flex-col items-center gap-3 p-8 text-center">
                                                    <div className="w-8 h-8 border-2 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin"></div>
                                                    <span className="block text-xs text-white/30 uppercase tracking-[0.2em] font-bold">
                                                        {questionnaireVideos[option] ? 'Loading...' : 'Preview Coming Soon'}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="absolute inset-0 border border-white/5 rounded-xl pointer-events-none"></div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>


                    {/* Feature 3: Image to Video — Asymmetric Editorial Layout */}
                    <section ref={section3Ref} className="relative h-[250vh] w-full snap-start">
                        <div className="sticky top-0 h-screen w-full overflow-hidden">
                            {/* Large visual panel — takes ~60% right */}
                            <div className="absolute inset-0 left-0 md:left-[38%] rounded-none md:rounded-l-[3rem] bg-gradient-to-br from-[#0b1529] to-slate-900 border-l border-white/5 overflow-hidden shadow-2xl group flex items-center justify-center">
                                <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:16px_16px]"></div>
                                {/* Ambient glow behind expanding block */}
                                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                    <div className="w-72 h-72 rounded-full bg-cyan-500/5 blur-3xl"></div>
                                </div>
                                {/* The expanding image-to-video block */}
                                <div
                                    ref={section3ExpandRef}
                                    className="relative w-40 h-40 bg-gradient-to-tr from-indigo-500/40 to-cyan-500/40 rounded-3xl border border-white/20 shadow-lg transition-all duration-[800ms] ease-out flex flex-col items-center justify-center overflow-hidden"
                                >
                                    <video
                                        ref={videoRef}
                                        src="/48a92250-ec9f-4052-b26f-f4feb50d129e.mp4"
                                        muted loop playsInline
                                        className="absolute inset-0 w-full h-full object-cover rounded-3xl transition-all duration-[800ms] ease-out mix-blend-overlay opacity-70"
                                    />
                                    <div className="absolute inset-0 transition-opacity duration-[800ms] pointer-events-none" style={{ opacity: videoRef.current && videoRef.current.style.opacity === '1' ? 1 : 0 }}>
                                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent"></div>
                                        <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-transparent to-cyan-400/20 translate-y-[-100%] group-hover:animate-[scan_2s_ease-in-out_infinite]">
                                            <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-cyan-400 shadow-[0_0_15px_rgba(34,211,238,1)]"></div>
                                        </div>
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
                                {/* Corner watermark */}
                                <div className="absolute top-5 left-5 text-[10px] font-mono text-white/20 uppercase tracking-widest">Image → Video</div>
                            </div>

                            {/* Small text block — pinned bottom-left */}
                            <div className="absolute bottom-16 left-0 md:left-0 w-full md:w-[38%] px-8 md:px-10 flex flex-col gap-3 z-10">
                                <p className="text-xs uppercase tracking-[0.28em] text-cyan-300/60">Step 3 — Animate</p>
                                <h2 className="text-2xl md:text-3xl font-semibold tracking-tight leading-snug">
                                    Breathe life<br />into your photos.
                                </h2>
                                <p className="text-sm text-slate-500 max-w-xs">
                                    Upload an image and let AI expand it with stunning motion and cinematic effects.
                                </p>
                            </div>
                        </div>
                    </section>

                    {/* Feature 4: Control — Video-First Full-Center Layout */}
                    <section ref={section4Ref} className="relative h-[250vh] w-full snap-start">
                        <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center gap-0 overflow-hidden px-5 md:px-8">

                            {/* Video player centered, takes most of vertical space */}
                            <div className="relative w-full max-w-4xl flex-1 flex items-center justify-center">
                                <div className="relative w-full rounded-[2.5rem] bg-[#0b1529]/60 border border-white/10 shadow-2xl backdrop-blur-xl overflow-hidden" style={{ minHeight: '360px', maxHeight: '65vh' }}>
                                    <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:16px_16px]"></div>

                                    {/* Expanding Video */}
                                    <div
                                        ref={section4ExpandRef}
                                        className="absolute z-30 w-40 h-40 bg-slate-800 rounded-3xl border border-white/20 shadow-2xl transition-all duration-300 ease-out flex flex-col justify-end overflow-hidden"
                                        style={{ top: '42%', left: '50%', transform: 'translate(-50%, -50%)', aspectRatio: '1/1', '--ui-opacity': 0 }}
                                    >
                                        <video
                                            ref={imagineVideoRef}
                                            src="/video-1774447591328.mp4"
                                            muted loop playsInline
                                            onTimeUpdate={(e) => setVideoProgress((e.target.currentTime / (e.target.duration || 1)) * 100)}
                                            className="absolute inset-0 w-full h-full object-cover rounded-none transition-all duration-300 ease-out opacity-0 pointer-events-none object-center"
                                        />
                                        {/* Video Player overlay */}
                                        <div className="relative z-40 w-full p-4 lg:p-6 bg-gradient-to-t from-black/90 via-black/40 to-transparent flex flex-col gap-3 transition-opacity duration-75" style={{ opacity: 'var(--ui-opacity)' }}>
                                            <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden cursor-pointer relative">
                                                <div className="absolute top-0 left-0 h-full bg-cyan-500 rounded-full transition-none" style={{ width: `${videoProgress}%` }}></div>
                                            </div>
                                            <div className="flex items-center gap-4 text-white">
                                                <button className="hover:text-cyan-400 transition ml-1" onClick={() => {
                                                    if (imagineVideoRef.current && imagineVideoRef.current.paused) imagineVideoRef.current.play();
                                                    else if (imagineVideoRef.current) imagineVideoRef.current.pause();
                                                }}>
                                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
                                                        <path fillRule="evenodd" d="M6.75 5.25a.75.75 0 01.75-.75H9a.75.75 0 01.75.75v13.5a.75.75 0 01-.75.75H7.5a.75.75 0 01-.75-.75V5.25zm7.5 0a.75.75 0 01.75-.75h1.5a.75.75 0 01.75.75v13.5a.75.75 0 01-.75.75h-1.5a.75.75 0 01-.75-.75V5.25z" clipRule="evenodd" />
                                                    </svg>
                                                </button>
                                                <div className="text-xs font-mono opacity-80 tracking-wider">LIVE CONTROL</div>
                                            </div>
                                        </div>
                                        <div className="absolute inset-x-0 bottom-0 top-0 bg-gradient-to-tr from-indigo-500/20 via-transparent to-cyan-500/20 opacity-0 group-hover:opacity-100 transition-opacity duration-1000 pointer-events-none mix-blend-overlay"></div>
                                    </div>
                                </div>
                            </div>

                            {/* Status bar below video — text + sliders in one row */}
                            <div className="w-full max-w-4xl flex flex-col sm:flex-row items-center gap-4 sm:gap-8 py-5 border-t border-white/5 mt-4">
                                {/* Text */}
                                <div className="flex-1 text-left">
                                    <p className="text-[10px] uppercase tracking-[0.25em] text-cyan-400/70 mb-1">Step 4 — Control</p>
                                    <h2 className="text-xl font-semibold tracking-tight">Imagine it. Control it.</h2>
                                </div>
                                {/* Sliders */}
                                <div className="flex-1 flex gap-6">
                                    {/* Speed Slider */}
                                    <div className="flex-1 flex flex-col gap-1.5">
                                        <div className="flex justify-between text-[9px] font-mono text-cyan-300 uppercase tracking-widest font-medium">
                                            <span>Speed</span>
                                            <span ref={speedValueRef} className="text-white">0.5x</span>
                                        </div>
                                        <div className="w-full h-1 bg-black/50 rounded-full border border-white/5 overflow-hidden">
                                            <div ref={speedSliderRef} className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 rounded-full w-0 transition-none shadow-[0_0_8px_rgba(34,211,238,0.6)]"></div>
                                        </div>
                                    </div>
                                    {/* Resolution Slider */}
                                    <div className="flex-1 flex flex-col gap-1.5">
                                        <div className="flex justify-between text-[9px] font-mono text-cyan-300 uppercase tracking-widest font-medium">
                                            <span>Resolution</span>
                                            <span ref={resolutionValueRef} className="text-white">480p</span>
                                        </div>
                                        <div className="w-full h-1 bg-black/50 rounded-full border border-white/5 overflow-hidden">
                                            <div ref={resolutionSliderRef} className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 rounded-full w-0 transition-none shadow-[0_0_8px_rgba(34,211,238,0.6)]"></div>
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
        </div >
    );
};

export default LandingPage;
