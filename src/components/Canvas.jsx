import React from 'react';

const Canvas = ({ videoUrl, generatedText, isGenerating, fullScreen }) => {
    return (
        <div className={`h-full bg-brand-dark flex flex-col items-center justify-center text-brand-text ${fullScreen ? 'w-full p-0' : 'w-[70%] p-8'}`}>
            {!fullScreen && (
                <div className="mb-6 flex items-center space-x-2 w-full max-w-4xl">
                    <span className="text-xl">✨</span>
                    <h2 className="text-lg font-semibold text-white">Explore Examples</h2>
                </div>
            )}

            <div className="flex-1 flex justify-center items-center w-full">
                {/* Aspect Ratio Container */}
                <div className="relative w-full max-w-5xl aspect-video bg-black rounded-lg overflow-hidden shadow-2xl group transition-all duration-500">
                    {/* Background Glow Effect */}
                    <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 to-purple-600 opacity-20 blur-xl group-hover:opacity-40 transition-opacity duration-1000"></div>

                    {isGenerating ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10">
                            <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-white"></div>
                        </div>
                    ) : videoUrl ? (
                        <video
                            src={videoUrl}
                            controls
                            autoPlay
                            className="w-full h-full object-cover relative z-10"
                        />
                    ) : (
                        <div className="relative w-full h-full bg-black flex items-center justify-center">
                            {/* Placeholder Text / Initial State */}
                            <div className="text-center p-8 opacity-50">
                                <p className="text-2xl font-light text-gray-500">Your vision starts here</p>
                            </div>
                        </div>
                    )}

                    {/* Prompt Overlay - Hide if empty logic handled by parent mostly, but we can show it here if we have generated text */}
                    {generatedText && (
                        <div className="absolute top-8 left-8 p-0 z-20 max-w-md pointer-events-none">
                            <p className="text-gray-400 text-xs mb-1 font-bold tracking-widest uppercase">Describe</p>
                            <p className="text-white text-2xl font-medium leading-relaxed drop-shadow-md">
                                {generatedText.description}
                            </p>
                            <p className="text-white/60 text-lg mt-2">Decoding your mysterious request...</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default Canvas;
