import React, { useState } from 'react';
import { SignedIn, SignedOut, SignInButton, UserButton } from '@clerk/clerk-react';

const Sidebar = ({ onGenerate, isGenerating }) => {
    const [prompt, setPrompt] = useState('');
    const [model, setModel] = useState('Veo 3.1');
    const [ratio, setRatio] = useState('16:9');
    const [durationSeconds, setDurationSeconds] = useState(4);
    const [resolution, setResolution] = useState('720p');
    const [promptEnhancement, setPromptEnhancement] = useState(false);
    const [watermark, setWatermark] = useState(true);

    const handleGenerate = () => {
        if (!prompt.trim()) {
            return;
        }
        onGenerate({
            prompt: prompt.trim(),
            model,
            ratio,
            durationSeconds,
            resolution,
            promptEnhancement,
            watermark,
        });
    };

    return (
        <div className="w-[30%] h-full bg-brand-panel border-r border-gray-800 p-6 flex flex-col overflow-y-auto text-brand-text">
            <div className="mb-6 flex items-center justify-between">
                <h1 className="text-xl font-bold text-white">Text to Video</h1>
                <div className="flex items-center">
                    <SignedOut>
                        <SignInButton mode="modal">
                            <button
                                type="button"
                                className="text-xs font-semibold text-white bg-brand-accent px-3 py-2 rounded-lg hover:bg-indigo-600 transition-colors"
                            >
                                Sign In
                            </button>
                        </SignInButton>
                    </SignedOut>
                    <SignedIn>
                        <UserButton
                            appearance={{
                                elements: {
                                    userButtonAvatarBox: 'w-8 h-8',
                                },
                            }}
                        />
                    </SignedIn>
                </div>
            </div>

            {/* Prompt Section */}
            <div className="mb-6">
                <div className="flex justify-between items-center mb-2">
                    <label className="text-sm font-semibold">Prompt</label>
                    <div className="flex items-center space-x-2">
                        <span className="text-xs text-gray-400">Prompt Enhancement</span>
                        <button
                            onClick={() => setPromptEnhancement(!promptEnhancement)}
                            className={`w-8 h-4 rounded-full relative transition-colors ${promptEnhancement ? 'bg-brand-accent' : 'bg-gray-600'}`}
                        >
                            <div className={`absolute top-0.5 left-0.5 w-3 h-3 bg-white rounded-full transition-transform ${promptEnhancement ? 'translate-x-4' : ''}`} />
                        </button>
                    </div>
                </div>
                <textarea
                    className="w-full h-32 bg-brand-dark border border-gray-700 rounded-lg p-3 text-sm focus:outline-none focus:border-brand-accent resize-none placeholder-gray-600"
                    placeholder="Describe the video you want to create, e.g., A cat playing in a sunny garden..."
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                />
            </div>

            {/* Settings Section */}
            <div className="mb-6 space-y-5">
                <h2 className="text-sm font-semibold mb-3">Settings</h2>

                {/* Model */}
                <div>
                    <label className="text-xs text-gray-400 block mb-1">Model</label>
                    <select
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        className="w-full bg-brand-dark border border-brand-accent rounded-lg p-2 text-sm text-white focus:outline-none"
                    >
                        <option>Veo 3.1</option>
                        <option>Sora v2</option>
                    </select>
                </div>

                {/* Ratio */}
                <div>
                    <label className="text-xs text-gray-400 block mb-2">Ratio</label>
                    <div className="flex space-x-4 text-sm">
                        {['Auto', '16:9', '9:16'].map((r) => (
                            <label key={r} className="flex items-center space-x-1 cursor-pointer">
                                <input
                                    type="radio"
                                    name="ratio"
                                    checked={ratio === r}
                                    onChange={() => setRatio(r)}
                                    className="accent-brand-accent"
                                />
                                <span>{r}</span>
                            </label>
                        ))}
                    </div>
                </div>

                {/* Duration */}
                <div>
                    <label className="text-xs text-gray-400 block mb-2">Duration</label>
                    <div className="flex items-center space-x-2">
                        <input
                            type="range"
                            min="4" max="8" step="2"
                            className="w-full accent-brand-accent h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
                            value={durationSeconds}
                            onChange={(e) => setDurationSeconds(Number(e.target.value))}
                        />
                        <span className="text-xs text-white">{durationSeconds}s</span>
                    </div>
                </div>

                {/* Resolution */}
                <div>
                    <label className="text-xs text-gray-400 block mb-2">Resolution</label>
                    <div className="flex space-x-4 text-sm">
                        {['720p', '1080p', '4K'].map((res) => (
                            <label key={res} className="flex items-center space-x-1 cursor-pointer">
                                <input
                                    type="radio"
                                    name="resolution"
                                    checked={resolution === res}
                                    onChange={() => setResolution(res)}
                                    className="accent-brand-accent"
                                />
                                <span>{res}</span>
                            </label>
                        ))}
                    </div>
                </div>

                {/* Watermark */}
                <div className="flex justify-between items-center mt-4">
                    <label className="text-sm text-gray-400">Watermark</label>
                    <button
                        onClick={() => setWatermark(!watermark)}
                        className={`w-8 h-4 rounded-full relative transition-colors ${watermark ? 'bg-brand-accent' : 'bg-gray-600'}`}
                    >
                        <div className={`absolute top-0.5 left-0.5 w-3 h-3 bg-white rounded-full transition-transform ${watermark ? 'translate-x-4' : ''}`} />
                    </button>
                </div>

            </div>

            {/* Footer */}
            <div className="mt-auto bg-brand-dark rounded-xl p-4 border border-gray-800">
                <div className="flex justify-between text-xs text-gray-400 mb-3">
                    <span>Credits: 12 &gt;</span>
                    <span>Cost: 12 ⚡</span>
                </div>
                <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isGenerating || !prompt.trim()}
                    className="w-full bg-brand-accent hover:bg-indigo-600 disabled:bg-gray-700 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-lg transition-colors flex justify-center items-center"
                >
                    <span className="mr-2">{isGenerating ? '⏳' : '▶'}</span>
                    {isGenerating ? 'Generating...' : 'Generate Video'}
                </button>
            </div>

        </div>
    );
};

export default Sidebar;
