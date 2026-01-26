import React from 'react';

const Canvas = ({ videoUrl, isGenerating, error, lastRequest }) => {
    const ratio = lastRequest?.ratio || '16:9';
    const aspectClass = ratio === '9:16' ? 'aspect-[9/16]' : 'aspect-video';

    return (
        <div className="w-[70%] h-full bg-brand-dark p-8 flex flex-col text-brand-text">
            <div className="mb-6 flex items-center space-x-2">
                <span className="text-xl">✨</span>
                <h2 className="text-lg font-semibold text-white">Explore Examples</h2>
            </div>

            <div className="flex-1 flex justify-center items-center">
                {/* Aspect Ratio Container */}
                <div className={`relative w-full max-w-4xl ${aspectClass} bg-black rounded-lg overflow-hidden shadow-2xl group`}>
                    {!videoUrl ? (
                        <>
                            {/* Placeholder Image */}
                            <img
                                src="https://images.unsplash.com/photo-1514320291840-2e0a9bf2a9ae?q=80&w=2070&auto=format&fit=crop"
                                alt="Example"
                                className="w-full h-full object-cover opacity-80"
                            />

                            {/* Play Button Overlay */}
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                <div className="w-16 h-16 bg-white/20 backdrop-blur-sm rounded-full flex items-center justify-center group-hover:bg-white/30 transition-all">
                                    <div className="w-0 h-0 border-t-[10px] border-t-transparent border-l-[20px] border-l-white border-b-[10px] border-b-transparent ml-1"></div>
                                </div>
                            </div>

                            {/* Prompt Overlay */}
                            <div className="absolute bottom-0 left-0 right-0 p-6 bg-gradient-to-t from-black/80 to-transparent">
                                <p className="text-white text-sm font-medium">
                                    <span className="font-bold">Prompt:</span> Top-down shot, the camera rotates halfway around the stage, slowly pushing in...
                                </p>
                            </div>
                        </>
                    ) : (
                        <>
                            <video
                                src={videoUrl}
                                controls
                                className="w-full h-full object-cover"
                            />
                            {lastRequest?.watermark && (
                                <div className="absolute top-3 right-3 bg-black/70 text-xs text-white px-2 py-1 rounded">
                                    Watermark
                                </div>
                            )}
                            <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/80 to-transparent">
                                <p className="text-white text-xs">
                                    <span className="font-semibold">Prompt:</span> {lastRequest?.prompt}
                                </p>
                            </div>
                        </>
                    )}

                    {isGenerating && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/70">
                            <div className="text-sm text-white">Generating video...</div>
                        </div>
                    )}
                </div>
            </div>

            {error && (
                <div className="mt-4 text-sm text-red-300 bg-red-950/40 border border-red-800 rounded-lg p-3">
                    {error}
                </div>
            )}
        </div>
    );
};

export default Canvas;
