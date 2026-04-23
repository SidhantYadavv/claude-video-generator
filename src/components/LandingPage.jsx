// Sync Release: 2026-04-23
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

    // Section animation state
    const [section1Active, setSection1Active] = useState(false);
    const [section2Active, setSection2Active] = useState(false);
    const [section2Index, setSection2Index] = useState(0);
    const [section3Active, setSection3Active] = useState(false);
    const [section4Active, setSection4Active] = useState(false);

    // Refs
    const promptTextRef = useRef(null);
    const scrollVideoRef = useRef(null);
    const promptInputContainerRef = useRef(null);
    const mainCardRef = useRef(null);
    const section3ExpandRef = useRef(null);
    const videoRef = useRef(null);
    const section4ExpandRef = useRef(null);
    const imagineVideoRef = useRef(null);
    const resolutionSliderRef = useRef(null);
    const resolutionValueRef = useRef(null);
    const speedSliderRef = useRef(null);
    const speedValueRef = useRef(null);
    const [videoProgress, setVideoProgress] = useState(0);

    const questionnaireOptions = [
        'Social Media',
        'Marketing & Storytelling',
        'Personal Vlog',
        'Educational Content',
    ];

    const selectedOption = questionnaireOptions[section2Index];

    const questionnaireVideos = {
        'Social Media': '/video-1774372326650.mp4',
        'Marketing & Storytelling': '/video-1774372798925.mp4',
        'Personal Vlog': '/video-1774405738209.mp4',
        'Educational Content': '/video-1774406121067.mp4',
    };

    const getResolutionLabel = (val) => {
        if (val < 33) return '480p';
        if (val < 66) return '1080p';
        return '4K';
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

    // --- Section 1: Typing + Video reveal animation ---
    useEffect(() => {
        if (!section1Active) {
            // Reset
            if (promptTextRef.current) promptTextRef.current.innerText = '';
            if (scrollVideoRef.current) {
                scrollVideoRef.current.style.opacity = '0';
                scrollVideoRef.current.style.transform = 'scale(0.95)';
                scrollVideoRef.current.pause();
            }
            if (promptInputContainerRef.current) promptInputContainerRef.current.style.transform = 'translateY(16px) scale(1)';
            if (mainCardRef.current) mainCardRef.current.style.transform = 'scale(1)';
            return;
        }
        // Typing animation
        const targetPrompt = 'kitten shooting laser eyes.';
        let charIndex = 0;
        const typingInterval = setInterval(() => {
            if (!promptTextRef.current) { clearInterval(typingInterval); return; }
            charIndex++;
            promptTextRef.current.innerText = targetPrompt.slice(0, charIndex);
            if (charIndex >= targetPrompt.length) clearInterval(typingInterval);
        }, 60);

        // Video reveal after typing
        const videoTimer = setTimeout(() => {
            if (scrollVideoRef.current) {
                scrollVideoRef.current.style.opacity = '1';
                scrollVideoRef.current.style.transform = 'scale(1)';
                scrollVideoRef.current.play().catch(() => { });
            }
            if (promptInputContainerRef.current) promptInputContainerRef.current.style.transform = 'translateY(120px) scale(0.9)';
            if (mainCardRef.current) mainCardRef.current.style.transform = 'scale(1.08)';
        }, targetPrompt.length * 60 + 300);

        return () => {
            clearInterval(typingInterval);
            clearTimeout(videoTimer);
        };
    }, [section1Active]);

    // --- Section 3: Expanding box animation ---
    useEffect(() => {
        if (!section3ExpandRef.current) return;
        if (!section3Active) {
            section3ExpandRef.current.style.width = '160px';
            section3ExpandRef.current.style.height = '160px';
            if (videoRef.current) {
                videoRef.current.style.opacity = '0.7';
                videoRef.current.style.mixBlendMode = 'overlay';
                videoRef.current.style.transform = 'scale(1) translateX(0)';
                videoRef.current.pause();
            }
            return;
        }
        // Animate to expanded
        section3ExpandRef.current.style.transition = 'all 1.2s cubic-bezier(0.22, 1, 0.36, 1)';
        section3ExpandRef.current.style.width = '90%';
        section3ExpandRef.current.style.height = '80%';
        if (videoRef.current) {
            videoRef.current.style.opacity = '1';
            videoRef.current.style.mixBlendMode = 'normal';
            videoRef.current.style.transform = 'scale(1.1) translateX(16px)';
            videoRef.current.play().catch(() => { });
        }
    }, [section3Active]);

    // --- Section 4: Expand video player animation ---
    useEffect(() => {
        if (!section4ExpandRef.current) return;
        if (!section4Active) {
            section4ExpandRef.current.style.width = '160px';
            section4ExpandRef.current.style.height = '160px';
            section4ExpandRef.current.style.aspectRatio = '1 / 1';
            section4ExpandRef.current.style.borderRadius = '1.5rem';
            section4ExpandRef.current.style.filter = 'blur(20px) grayscale(100%)';
            section4ExpandRef.current.style.setProperty('--ui-opacity', 0);
            if (resolutionSliderRef.current) resolutionSliderRef.current.style.width = '0%';
            if (speedSliderRef.current) speedSliderRef.current.style.width = '0%';
            if (resolutionValueRef.current) resolutionValueRef.current.innerText = '480p';
            if (speedValueRef.current) speedValueRef.current.innerText = '0.5x';
            if (imagineVideoRef.current) {
                imagineVideoRef.current.style.opacity = '0';
                imagineVideoRef.current.pause();
            }
            return;
        }
        // Animate expansion
        const el = section4ExpandRef.current;
        el.style.transition = 'all 1.4s cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.width = '95%';
        el.style.height = 'auto';
        el.style.aspectRatio = `${16 / 9}`;
        el.style.borderRadius = '0rem';
        el.style.filter = 'blur(0px) grayscale(0%) saturate(150%)';

        if (imagineVideoRef.current) {
            imagineVideoRef.current.style.opacity = '1';
            imagineVideoRef.current.style.transform = 'scale(1.1)';
            imagineVideoRef.current.play().catch(() => { });
        }

        // Animate sliders
        let progress = 0;
        const sliderInterval = setInterval(() => {
            progress = Math.min(progress + 0.015, 1);
            if (resolutionSliderRef.current) resolutionSliderRef.current.style.width = `${progress * 100}%`;
            if (speedSliderRef.current) speedSliderRef.current.style.width = `${progress * 100}%`;
            const speed = (0.5 + progress * 1.5).toFixed(1);
            if (speedValueRef.current) speedValueRef.current.innerText = `${speed}x`;
            if (resolutionValueRef.current) resolutionValueRef.current.innerText = getResolutionLabel(progress * 100);
            if (imagineVideoRef.current) imagineVideoRef.current.playbackRate = parseFloat(speed);
            if (progress >= 1) {
                clearInterval(sliderInterval);
                el.style.setProperty('--ui-opacity', 1);
            }
        }, 20);

        return () => clearInterval(sliderInterval);
    }, [section4Active]);

    // --- Section 2: Auto-cycle questionnaire options every 1.2s ---
    useEffect(() => {
        if (!section2Active) {
            setSection2Index(0);
            return;
        }
        const interval = setInterval(() => {
            setSection2Index(prev => (prev + 1) % questionnaireOptions.length);
        }, 1200);
        return () => clearInterval(interval);
    }, [section2Active]);

    // --- IntersectionObserver: fire on enter ---
    useEffect(() => {
        const makeObserver = (onEnter, onLeave, threshold = 0.5) => {
            return new IntersectionObserver(
                (entries) => {
                    entries.forEach(entry => {
                        if (entry.isIntersecting) onEnter();
                        else onLeave();
                    });
                },
                { threshold }
            );
        };

        const s1El = document.getElementById('lp-section-1');
        const s2El = document.getElementById('lp-section-2');
        const s3El = document.getElementById('lp-section-3');
        const s4El = document.getElementById('lp-section-4');

        const obs1 = s1El && makeObserver(() => setSection1Active(true), () => setSection1Active(false));
        const obs2 = s2El && makeObserver(() => setSection2Active(true), () => setSection2Active(false));
        const obs3 = s3El && makeObserver(() => setSection3Active(true), () => setSection3Active(false));
        const obs4 = s4El && makeObserver(() => setSection4Active(true), () => setSection4Active(false));

        if (obs1 && s1El) obs1.observe(s1El);
        if (obs2 && s2El) obs2.observe(s2El);
        if (obs3 && s3El) obs3.observe(s3El);
        if (obs4 && s4El) obs4.observe(s4El);

        return () => {
            obs1?.disconnect();
            obs2?.disconnect();
            obs3?.disconnect();
            obs4?.disconnect();
        };
    }, []);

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
            </div>

            {/* Modern Content Grid */}
            <div className="relative z-10 mx-auto w-full max-w-6xl px-5 md:px-8">
                <div className="flex flex-col">

                    {/* Section 1: Cinematic Layout — 100vh snap */}
                    <section id="lp-section-1" className="relative h-screen w-full snap-start">
                        <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center overflow-hidden px-5 md:px-8">
                            <div className="relative z-20 flex flex-col items-center text-center gap-3 mb-6">
                                <h2 className="text-4xl font-bold tracking-tight md:text-5xl max-w-3xl leading-tight text-white drop-shadow-xl">
                                    Create at the{" "}
                                    <span className="bg-gradient-to-r from-cyan-300 to-indigo-300 bg-clip-text text-transparent filter drop-shadow-lg">speed of thought.</span>
                                </h2>
                                <p className="text-base md:text-lg text-slate-300 max-w-xl font-medium drop-shadow-sm">
                                    Our AI agents turn your ideas into dynamic visual experiences in seconds. Describe what you want, and the agents generate rich, on‑brand visuals with style, motion, and detail.
                                </p>
                            </div>

                            <div className="relative z-10 w-full max-w-2xl">
                                <div ref={mainCardRef} className="w-full aspect-video rounded-2xl border border-white/10 bg-gradient-to-br from-indigo-900/40 via-purple-900/20 to-cyan-900/40 flex flex-col items-center justify-center relative overflow-hidden shadow-xl backdrop-blur-xl group" style={{ transition: 'transform 0.7s ease-out' }}>
                                    <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.04)_1px,transparent_1px)] bg-[size:40px_40px] opacity-30"></div>
                                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-64 h-64 bg-cyan-400/10 rounded-full blur-3xl group-hover:scale-150 transition-transform duration-700"></div>

                                    <div ref={promptInputContainerRef} className="relative z-20 w-3/4 max-w-lg rounded-2xl bg-white/10 border border-white/20 p-4 shadow-2xl backdrop-blur-md" style={{ transition: 'transform 0.7s ease-out' }}>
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

                                    <div className="absolute top-4 left-5 text-[10px] font-mono text-white/30 uppercase tracking-widest">Live Preview</div>
                                    <div className="absolute top-4 right-5 flex items-center gap-1.5">
                                        <div className="w-2 h-2 rounded-full bg-red-500/60"></div>
                                        <div className="w-2 h-2 rounded-full bg-yellow-400/60"></div>
                                        <div className="w-2 h-2 rounded-full bg-cyan-400/60"></div>
                                    </div>

                                    <video
                                        ref={scrollVideoRef}
                                        src="/video-1773689230835.mp4"
                                        muted
                                        loop
                                        playsInline
                                        className="absolute inset-0 w-full h-full object-cover rounded-2xl pointer-events-none z-10"
                                        style={{ opacity: 0, transform: 'scale(0.95)', transition: 'opacity 0.7s ease, transform 0.7s ease' }}
                                    />
                                </div>
                                <div className="absolute -bottom-12 left-1/2 -translate-x-1/2 w-3/4 h-24 bg-indigo-500/20 blur-3xl rounded-full pointer-events-none"></div>
                            </div>
                        </div>
                    </section>

                    {/* Section 2: Questionnaire — 100vh snap */}
                    <section id="lp-section-2" className="relative h-screen w-full snap-start">
                        <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center gap-5 px-5 md:px-8">
                            <div className="w-full text-center mb-2">
                                <h2 className="text-3xl md:text-4xl font-bold tracking-tight text-white drop-shadow-xl">Discover your creative path.</h2>
                                <p className="text-base text-slate-300 mt-3 max-w-2xl mx-auto font-medium drop-shadow-sm">Not sure where to start? Our agents guide you. They interpret your intent, suggest directions, and surface options—so you can explore concepts fast without staring at a blank canvas.</p>
                            </div>

                            <div className="w-full grid grid-cols-2 gap-3 max-w-3xl">
                                {questionnaireOptions.map((option) => (
                                    <div
                                        key={option}
                                        className={`relative rounded-xl border overflow-hidden transition-all duration-500 ${selectedOption === option
                                            ? 'border-indigo-500/50 shadow-[0_0_20px_rgba(99,102,241,0.2)] scale-[1.02]'
                                            : 'border-white/10 opacity-50 scale-[0.99]'
                                            }`}
                                    >
                                        <div className="aspect-video w-full relative bg-slate-900">
                                            {questionnaireVideos[option] && (
                                                <video
                                                    key={option}
                                                    src={questionnaireVideos[option]}
                                                    muted loop playsInline autoPlay
                                                    className="absolute inset-0 w-full h-full object-cover"
                                                    onCanPlay={(e) => { e.target.style.opacity = '1'; }}
                                                    onError={(e) => { e.target.style.display = 'none'; }}
                                                />
                                            )}
                                            {selectedOption === option && (
                                                <div className="absolute top-2 right-2 flex items-center gap-1 bg-black/60 backdrop-blur-sm rounded-full px-2 py-1">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></div>
                                                    <span className="text-[9px] uppercase tracking-widest text-cyan-300 font-bold">Active</span>
                                                </div>
                                            )}
                                        </div>
                                        <div className={`px-3 py-2 text-xs font-medium tracking-wide transition-colors ${selectedOption === option ? 'text-indigo-200 bg-indigo-500/10' : 'text-white/40 bg-black/20'}`}>
                                            {option}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>

                    {/* Section 3: Image to Video — 100vh snap */}
                    <section id="lp-section-3" className="relative h-screen w-full snap-start">
                        <div className="sticky top-0 h-screen w-full overflow-hidden">
                            <div className="absolute inset-0 left-0 md:left-[38%] rounded-none md:rounded-l-[3rem] bg-gradient-to-br from-[#0b1529] to-slate-900 border-l border-white/5 overflow-hidden shadow-2xl group flex items-center justify-center">
                                <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:16px_16px]"></div>
                                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                    <div className="w-72 h-72 rounded-full bg-cyan-500/5 blur-3xl"></div>
                                </div>
                                <div
                                    ref={section3ExpandRef}
                                    className="relative bg-gradient-to-tr from-indigo-500/40 to-cyan-500/40 rounded-3xl border border-white/20 shadow-lg flex flex-col items-center justify-center overflow-hidden"
                                    style={{ width: '160px', height: '160px' }}
                                >
                                    <video
                                        ref={videoRef}
                                        src="/48a92250-ec9f-4052-b26f-f4feb50d129e.mp4"
                                        muted loop playsInline
                                        className="absolute inset-0 w-full h-full object-cover rounded-3xl"
                                        style={{ opacity: 0.7, mixBlendMode: 'overlay', transition: 'all 0.8s ease' }}
                                    />
                                    <div className="absolute inset-0 transition-opacity duration-[800ms] pointer-events-none">
                                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent"></div>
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
                                <div className="absolute top-5 left-5 text-[10px] font-mono text-white/20 uppercase tracking-widest">Image → Video</div>
                            </div>

                            <div className="absolute bottom-16 left-0 md:left-0 w-full md:w-[42%] px-8 md:px-12 flex flex-col gap-4 z-10">
                                <h2 className="text-3xl md:text-4xl font-bold tracking-tight leading-snug text-white drop-shadow-xl">
                                    Animate and enhance<br />your images.
                                </h2>
                                <p className="text-base text-slate-300 max-w-sm font-medium drop-shadow-sm">
                                    Upload a photo and let our AI agents breathe life into it. They add motion, depth, and cinematic effects, transforming static images into immersive, scroll‑stopping visuals.
                                </p>
                            </div>
                        </div>
                    </section>

                    {/* Section 4: Control — 100vh snap */}
                    <section id="lp-section-4" className="relative h-screen w-full snap-start">
                        <div className="sticky top-0 flex h-screen w-full flex-col items-center justify-center gap-0 overflow-hidden px-5 md:px-8">
                            <div className="relative w-full max-w-4xl flex-1 flex items-center justify-center">
                                <div className="relative w-full rounded-[2.5rem] bg-[#0b1529]/60 border border-white/10 shadow-2xl backdrop-blur-xl overflow-hidden" style={{ minHeight: '360px', maxHeight: '65vh' }}>
                                    <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:16px_16px]"></div>

                                    <div
                                        ref={section4ExpandRef}
                                        className="absolute z-30 bg-slate-800 border border-white/20 shadow-2xl flex flex-col justify-end overflow-hidden"
                                        style={{ top: '42%', left: '50%', transform: 'translate(-50%, -50%)', width: '160px', height: '160px', aspectRatio: '1/1', borderRadius: '1.5rem', filter: 'blur(20px) grayscale(100%)', '--ui-opacity': 0 }}
                                    >
                                        <video
                                            ref={imagineVideoRef}
                                            src="/video-1774447591328.mp4"
                                            muted loop playsInline
                                            onTimeUpdate={(e) => setVideoProgress((e.target.currentTime / (e.target.duration || 1)) * 100)}
                                            className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
                                            style={{ opacity: 0, transition: 'opacity 0.5s ease, transform 0.5s ease' }}
                                        />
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
                                    </div>
                                </div>
                            </div>

                            <div className="w-full max-w-4xl flex flex-col sm:flex-row items-center gap-4 sm:gap-8 py-5 border-t border-white/5 mt-4">
                                <div className="flex-[1.2] text-left">
                                    <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-white drop-shadow-xl mb-2">Stay in control of every detail.</h2>
                                    <p className="text-sm md:text-base text-slate-300 max-w-sm font-medium drop-shadow-sm">You imagine it, our agents respond. Fine‑tune motion, framing, pacing, and style in real time—keeping you fully in control while the AI does the heavy lifting.</p>
                                </div>
                                <div className="flex-1 flex gap-6">
                                    <div className="flex-1 flex flex-col gap-1.5">
                                        <div className="flex justify-between text-[9px] font-mono text-cyan-300 uppercase tracking-widest font-medium">
                                            <span>Speed</span>
                                            <span ref={speedValueRef} className="text-white">0.5x</span>
                                        </div>
                                        <div className="w-full h-1 bg-black/50 rounded-full border border-white/5 overflow-hidden">
                                            <div ref={speedSliderRef} className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 rounded-full shadow-[0_0_8px_rgba(34,211,238,0.6)]" style={{ width: '0%' }}></div>
                                        </div>
                                    </div>
                                    <div className="flex-1 flex flex-col gap-1.5">
                                        <div className="flex justify-between text-[9px] font-mono text-cyan-300 uppercase tracking-widest font-medium">
                                            <span>Resolution</span>
                                            <span ref={resolutionValueRef} className="text-white">480p</span>
                                        </div>
                                        <div className="w-full h-1 bg-black/50 rounded-full border border-white/5 overflow-hidden">
                                            <div ref={resolutionSliderRef} className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 rounded-full shadow-[0_0_8px_rgba(34,211,238,0.6)]" style={{ width: '0%' }}></div>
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
