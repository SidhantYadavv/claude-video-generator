import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import VideoBackground from './VideoBackground';

const LandingPage = () => {
    const [prompt, setPrompt] = useState('');
    const navigate = useNavigate();


    const [currentImageIndex, setCurrentImageIndex] = useState(0);
    const backgroundImages = [
        "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?q=80&w=3483&auto=format&fit=crop", // Snowy mountain range 1
        "https://images.unsplash.com/photo-1544198365-f5d60b6d8190?q=80&w=3540&auto=format&fit=crop", // Majestic peaks
        "https://images.unsplash.com/photo-1483921020237-2ff51e8e4b22?q=80&w=3540&auto=format&fit=crop"  // Snow covered landscape
    ];

    React.useEffect(() => {
        const interval = setInterval(() => {
            setCurrentImageIndex((prev) => (prev + 1) % backgroundImages.length);
        }, 5000); // Change every 5 seconds
        return () => clearInterval(interval);
    }, []);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && prompt.trim()) {
            // Use query params to persist prompt through login redirect
            navigate(`/create?prompt=${encodeURIComponent(prompt)}`);
        }
    };

    const handleGenerate = () => {
        if (prompt.trim()) {
            navigate(`/create?prompt=${encodeURIComponent(prompt)}`);
        }
    };

    return (
        <div className="relative min-h-screen w-full bg-black text-white font-sans overflow-hidden">
            {/* Background Video Slideshow */}
            <VideoBackground />

            {/* Navbar */}
            <nav className="relative z-10 flex items-center justify-between px-6 py-4 max-w-7xl mx-auto">
                <div className="flex items-center gap-2">
                    <div className="text-xl font-bold tracking-tight">Modiva</div>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => navigate('/pricing')}
                        className="bg-white/10 text-white px-4 py-2 rounded-full font-semibold text-sm hover:bg-white/20 transition-colors border border-white/20"
                    >
                        PRICING
                    </button>
                    <button
                        onClick={() => navigate('/sign-in')}
                        className="bg-white text-black px-5 py-2 rounded-full font-semibold text-sm hover:bg-gray-200 transition-colors"
                    >
                        SIGN IN
                    </button>
                </div>
            </nav>

            {/* Main Content */}
            <div className="relative z-10 flex flex-col items-center justify-center h-[80vh] px-4 text-center">
                <h1 className="text-5xl md:text-7xl font-medium tracking-tight mb-2">
                    Make it with
                </h1>
                <h1 className="text-5xl md:text-7xl font-medium tracking-tight mb-6">
                    Dream Machine
                </h1>
                <p className="text-lg md:text-xl text-gray-300 max-w-2xl mb-12">
                    Production-ready images and videos <br /> with precision, speed, and control
                </p>

                {/* Input Box */}
                <div className="w-full max-w-3xl relative">
                    <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-3xl p-1.5 flex items-center">
                        <input
                            type="text"
                            className="w-full bg-transparent text-white placeholder-gray-400 px-6 py-4 outline-none text-lg"
                            placeholder="What idea are you exploring..."
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            onKeyDown={handleKeyDown}
                            autoFocus
                        />
                        <button
                            onClick={handleGenerate}
                            className="bg-white text-black p-3 rounded-full hover:bg-gray-200 transition-transform hover:scale-105 active:scale-95 ml-2"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-5 h-5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
            <div className="relative z-10 pb-6 text-center text-xs text-gray-400">
                <button onClick={() => navigate('/terms')} className="hover:text-white transition-colors">Terms</button>
                <span className="mx-2">•</span>
                <button onClick={() => navigate('/privacy')} className="hover:text-white transition-colors">Privacy</button>
            </div>
        </div>
    );
};

export default LandingPage;
