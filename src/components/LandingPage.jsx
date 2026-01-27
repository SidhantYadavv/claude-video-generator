import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';

const LandingPage = () => {
    const [prompt, setPrompt] = useState('');
    const navigate = useNavigate();

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && prompt.trim()) {
            navigate('/create', { state: { prompt } });
        }
    };

    return (
        <div className="relative min-h-screen w-full bg-black text-white font-sans overflow-hidden">
            {/* Background - Simulating a cinematic video background with an image/gradient for now */}
            <div className="absolute inset-0 z-0">
                <img
                    src="https://cdn.lumaalabs.com/assets/dream_machine/dream_machine_hero.jpg" // Fallback or use a nice dark placeholder if this fails
                    alt="Background"
                    className="w-full h-full object-cover opacity-60"
                    onError={(e) => { e.target.style.display = 'none'; e.target.parentElement.style.backgroundColor = '#1a1a1a' }}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
            </div>

            {/* Navbar */}
            <nav className="relative z-10 flex items-center justify-between px-8 py-6 max-w-7xl mx-auto">
                <div className="flex items-center gap-2">
                    {/* Logo Placeholder */}
                    <div className="text-xl font-bold tracking-tight">Luma AI Clone</div>
                </div>
                <div className="hidden md:flex items-center gap-6 text-sm font-medium text-gray-300">
                    <a href="#" className="hover:text-white transition-colors">DREAM MACHINE</a>
                    <a href="#" className="hover:text-white transition-colors">API</a>
                    <a href="#" className="hover:text-white transition-colors">ENTERPRISE</a>
                    <a href="#" className="hover:text-white transition-colors">NEWS</a>
                    <a href="#" className="hover:text-white transition-colors">RESEARCH</a>
                </div>
                <div>
                    <button className="bg-white text-black px-5 py-2 rounded-full font-semibold text-sm hover:bg-gray-200 transition-colors">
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
                            onClick={() => prompt.trim() && navigate('/create', { state: { prompt } })}
                            className="bg-white text-black p-3 rounded-full hover:bg-gray-200 transition-transform hover:scale-105 active:scale-95 ml-2"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-5 h-5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LandingPage;
