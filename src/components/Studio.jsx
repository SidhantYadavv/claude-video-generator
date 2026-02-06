import React, { useState, useEffect } from 'react';
import Canvas from './Canvas';
import BottomBar from './BottomBar';
import SidebarLeft from './SidebarLeft';
import ModeSwitcher from './ModeSwitcher';
import CanvasLayout from './CanvasMode/CanvasLayout';
import { generateVideo } from '../services/api';
import { useLocation, useSearchParams } from 'react-router-dom';
import { UserButton } from '@clerk/clerk-react';

function Studio() {
    // Mode State
    const [mode, setMode] = useState('chat'); // 'chat' | 'canvas'

    // Data State
    const [chats, setChats] = useState([
        { id: 'default', title: 'New Story', messages: [] }
    ]);
    const [currentChatId, setCurrentChatId] = useState('default');
    const [timeline, setTimeline] = useState([]); // Timeline clips

    // UI State
    const [isGenerating, setIsGenerating] = useState(false);

    // Hoisted Settings State
    const [prompt, setPrompt] = useState('');
    const [model, setModel] = useState('Veo 3.1');
    const [ratio, setRatio] = useState('16:9');
    const [duration, setDuration] = useState('4s');
    const [resolution, setResolution] = useState('480p');
    const [watermark, setWatermark] = useState(true);

    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();

    // Derived State
    const currentChat = chats.find(c => c.id === currentChatId) || chats[0];

    const createNewChat = () => {
        const newId = Date.now().toString();
        const newChat = { id: newId, title: 'New Story', messages: [] };
        setChats(prev => [newChat, ...prev]);
        setCurrentChatId(newId);
    };

    const switchChat = (id) => {
        setCurrentChatId(id);
    };

    const onGenerate = async (promptToUse) => {
        if (!promptToUse.trim()) return;

        const newMessage = {
            id: Date.now(),
            prompt: promptToUse,
            isGenerating: true,
            videoUrl: null,
            imageUrl: null,
            generatedText: null,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };

        // Update current chat with new message
        setChats(prev => prev.map(chat => {
            if (chat.id === currentChatId) {
                const newTitle = chat.messages.length === 0
                    ? (promptToUse.length > 20 ? promptToUse.substring(0, 20) + '...' : promptToUse)
                    : chat.title;
                return { ...chat, title: newTitle, messages: [...chat.messages, newMessage] };
            }
            return chat;
        }));

        setIsGenerating(true);
        setPrompt('');

        try {
            const result = await generateVideo(promptToUse);
            setChats(prev => prev.map(chat => {
                if (chat.id === currentChatId) {
                    return {
                        ...chat,
                        messages: chat.messages.map(msg =>
                            msg.id === newMessage.id
                                ? { ...msg, isGenerating: false, videoUrl: result.videoUrl, imageUrl: result.imageUrl, generatedText: { title: result.title, description: result.description } }
                                : msg
                        )
                    };
                }
                return chat;
            }));
        } catch (error) {
            console.error("Failed to generate video:", error);
            setChats(prev => prev.map(chat => {
                if (chat.id === currentChatId) {
                    return {
                        ...chat,
                        messages: chat.messages.map(msg =>
                            msg.id === newMessage.id
                                ? { ...msg, isGenerating: false, error: "Failed to generate video. Please try again." }
                                : msg
                        )
                    };
                }
                return chat;
            }));
        } finally {
            setIsGenerating(false);
        }
    };

    // Effect to handle prompt from Location State or Query Params
    useEffect(() => {
        const paramPrompt = searchParams.get('prompt');
        if (paramPrompt) {
            const alreadyExists = currentChat.messages.some(m => m.prompt === paramPrompt);
            if (!alreadyExists) {
                onGenerate(paramPrompt);
            }
            setSearchParams({}, { replace: true });
            return;
        }

        if (location.state?.prompt) {
            const initialPrompt = location.state?.prompt;
            const alreadyExists = currentChat.messages.some(m => m.prompt === initialPrompt);
            if (!alreadyExists) {
                onGenerate(initialPrompt);
            }
            window.history.replaceState({}, document.title);
        }
    }, [location.state, searchParams, currentChat.messages]);

    return (
        <div className="relative w-full h-screen bg-brand-dark text-white font-sans overflow-hidden flex">
            {/* Left Sidebar (Always visible in Chat Mode, optional in Canvas?) 
                Let's keep it visible in Chat Mode, hidden in Canvas Mode to maximize space, 
                or maybe collapsed. User requested "in canvas mode on the right side...". 
                For now, only show SidebarLeft in Chat Mode.
            */}
            {mode === 'chat' && (
                <SidebarLeft
                    chats={chats}
                    currentChatId={currentChatId}
                    switchChat={switchChat}
                    createNewChat={createNewChat}
                />
            )}

            {/* Main Content Area */}
            <div className="flex-1 flex flex-col relative h-full overflow-hidden">

                {/* Top Navigation / Mode Switcher */}
                <div className="absolute top-4 left-0 right-0 z-50 flex justify-center pointer-events-none">
                    <div className="pointer-events-auto">
                        <ModeSwitcher mode={mode} setMode={setMode} />
                    </div>
                </div>

                {/* Top Right Controls (History/Share/User) - Absolute */}
                <div className="absolute top-4 right-4 z-50 flex gap-2 items-center pointer-events-auto">
                    {mode === 'chat' && (
                        <>
                            <button className="bg-gray-800/80 backdrop-blur-md text-white px-4 py-1.5 rounded-full text-sm font-semibold hover:bg-gray-700 transition-colors">
                                History
                            </button>
                            <button className="bg-white text-black px-4 py-1.5 rounded-full text-sm font-semibold hover:bg-gray-200 transition-colors">
                                Share
                            </button>
                        </>
                    )}
                    <div className="ml-2">
                        <UserButton afterSignOutUrl="/" />
                    </div>
                </div>

                {/* Content based on Mode */}
                {mode === 'chat' ? (
                    <>
                        <div className="flex-1 w-full h-full relative overflow-hidden">
                            <Canvas messages={currentChat.messages} fullScreen={true} />
                        </div>
                        {/* Bottom Bar Input */}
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
                    </>
                ) : (
                    <CanvasLayout
                        messages={currentChat.messages}
                        timeline={timeline}
                        setTimeline={setTimeline}
                    />
                )}
            </div>
        </div>
    );
}

export default Studio;
