import React, { useState, useEffect } from 'react';
import Canvas from './Canvas';
import BottomBar from './BottomBar';
import { generateVideo } from '../services/api';
import { useLocation } from 'react-router-dom';

function Studio() {
    const [videoUrl, setVideoUrl] = useState(null);
    const [generatedText, setGeneratedText] = useState(null);
    const [isGenerating, setIsGenerating] = useState(false);

    // Hoisted State
    const [prompt, setPrompt] = useState('');
    const [model, setModel] = useState('Veo 3.1');
    const [ratio, setRatio] = useState('16:9');
    const [duration, setDuration] = useState('8s');
    const [resolution, setResolution] = useState('720p');
    const [watermark, setWatermark] = useState(true);

    const location = useLocation();

    const onGenerate = async (promptToUse) => {
        setIsGenerating(true);
        setVideoUrl(null); // Reset previous video
        setGeneratedText(null);
        try {
            // In a real app we'd pass all the settings (model, ratio, etc.) to the API here
            const result = await generateVideo(promptToUse);
            setVideoUrl(result.videoUrl);
            setGeneratedText({ title: result.title, description: result.description });
        } catch (error) {
            console.error("Failed to generate video:", error);
            alert("Failed to generate video. Please try again.");
        } finally {
            setIsGenerating(false);
        }
    };

    useEffect(() => {
        if (location.state?.prompt) {
            setPrompt(location.state.prompt);
            onGenerate(location.state.prompt);
            window.history.replaceState({}, document.title)
        }
    }, [location.state]);

    return (
        <div className="relative w-full h-screen bg-brand-dark text-white font-sans overflow-hidden flex flex-col">
            {/* Top Bar / Navigation (Optional - keeping generic for now) */}
            <div className="absolute top-0 left-0 w-full p-4 z-40 flex justify-between items-center pointer-events-none">
                <div className="pointer-events-auto">
                    <button className="flex items-center gap-1 font-bold text-xl tracking-tight">
                        NEW BOARD <span className="text-xs ml-1">▼</span>
                    </button>
                </div>
                <div className="pointer-events-auto">
                    <button className="bg-white text-black px-4 py-1.5 rounded-full text-sm font-semibold hover:bg-gray-200 transition-colors">
                        Share
                    </button>
                </div>
            </div>

            {/* Main Canvas Area */}
            <div className="flex-1 w-full h-full relative">
                <Canvas videoUrl={videoUrl} generatedText={generatedText} isGenerating={isGenerating} fullScreen={true} />
            </div>

            {/* Floating Bottom Bar */}
            <BottomBar
                prompt={prompt} setPrompt={setPrompt}
                model={model} setModel={setModel}
                ratio={ratio} setRatio={setRatio}
                duration={duration} setDuration={setDuration}
                resolution={resolution} setResolution={setResolution}
                watermark={watermark} setWatermark={setWatermark}
                isGenerating={isGenerating}
                onGenerate={onGenerate}
            />
        </div>
    );
}

export default Studio;
