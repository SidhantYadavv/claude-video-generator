import React, { useState, useEffect } from 'react';
import Canvas from './Canvas';
import BottomBar from './BottomBar';
import { generateVideo } from '../services/api';
import { useLocation, useSearchParams } from 'react-router-dom';
import { UserButton } from '@clerk/clerk-react';

function Studio() {
    const [chats, setChats] = useState([
        { id: 'default', title: 'New Story', messages: [] }
    ]);
    const [currentChatId, setCurrentChatId] = useState('default');
    const [isGenerating, setIsGenerating] = useState(false);
    const [isChatDropdownOpen, setIsChatDropdownOpen] = useState(false);

    // Current active chat data
    const currentChat = chats.find(c => c.id === currentChatId) || chats[0];

    // Hoisted Settings State
    const [prompt, setPrompt] = useState('');
    const [model, setModel] = useState('Veo 3.1');
    const [ratio, setRatio] = useState('16:9');
    const [duration, setDuration] = useState('8s');
    const [resolution, setResolution] = useState('720p');
    const [watermark, setWatermark] = useState(true);

    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();

    const createNewChat = () => {
        const newId = Date.now().toString();
        const newChat = { id: newId, title: 'New Story', messages: [] };
        setChats(prev => [newChat, ...prev]);
        setCurrentChatId(newId);
        setIsChatDropdownOpen(false);
    };

    const switchChat = (id) => {
        setCurrentChatId(id);
        setIsChatDropdownOpen(false);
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
                // Autogenerate title if it's the first message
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

    // Effect to handle prompt from Location State (legacy) or Query Params (new flow)
    useEffect(() => {
        // 1. Check Query Params first (redirect flow)
        const paramPrompt = searchParams.get('prompt');
        if (paramPrompt) {
            // Deduplication: Check if we just added this prompt
            const alreadyExists = currentChat.messages.some(m => m.prompt === paramPrompt);
            if (!alreadyExists) {
                onGenerate(paramPrompt);
            }

            // Clear the param cleanly using React Router
            setSearchParams({}, { replace: true });
            return;
        }

        // 2. Fallback to location state (direct nav)
        if (location.state?.prompt) {
            const initialPrompt = location.state.prompt;
            const alreadyExists = currentChat.messages.some(m => m.prompt === initialPrompt);
            if (!alreadyExists) {
                onGenerate(initialPrompt);
            }
            // Clear state without reloading
            window.history.replaceState({}, document.title);
        }
    }, [location.state, searchParams, currentChat.messages]);

    return (
        <div className="relative w-full h-screen bg-brand-dark text-white font-sans overflow-hidden flex flex-col">
            {/* Top Bar / Navigation */}
            <div className="absolute top-0 left-0 w-full p-4 z-[60] flex justify-between items-center pointer-events-none">
                <div className="pointer-events-auto relative">
                    <button
                        onClick={() => setIsChatDropdownOpen(!isChatDropdownOpen)}
                        className="flex items-center gap-2 font-bold text-xl tracking-tight bg-black/40 backdrop-blur-xl px-4 py-2 rounded-xl border border-white/10 hover:border-white/20 transition-all shadow-2xl group"
                    >
                        <span className="bg-gradient-to-br from-indigo-400 to-purple-500 bg-clip-text text-transparent">
                            {currentChat.title.toUpperCase()}
                        </span>
                        <span className={`text-xs transition-transform duration-300 ${isChatDropdownOpen ? 'rotate-180' : ''}`}>▼</span>
                    </button>

                    {/* Chat Board Dropdown */}
                    {isChatDropdownOpen && (
                        <div className="absolute top-full left-0 mt-2 w-72 bg-gray-900/90 backdrop-blur-2xl border border-white/10 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] overflow-hidden animate-in fade-in slide-in-from-top-4 duration-200">
                            <div className="p-2 border-b border-white/5">
                                <button
                                    onClick={createNewChat}
                                    className="w-full flex items-center justify-between gap-2 p-3 rounded-xl hover:bg-white/10 transition-colors group/new"
                                >
                                    <span className="font-semibold text-sm">Create New Chat</span>
                                    <span className="w-6 h-6 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center group-hover/new:bg-indigo-500 group-hover/new:text-white transition-all">+</span>
                                </button>
                            </div>
                            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
                                <p className="px-3 py-1 text-[10px] font-bold text-gray-500 uppercase tracking-widest">Recent Chats</p>
                                {chats.map(chat => (
                                    <button
                                        key={chat.id}
                                        onClick={() => switchChat(chat.id)}
                                        className={`w-full text-left p-3 rounded-xl transition-all flex items-center justify-between group ${chat.id === currentChatId ? 'bg-indigo-500/20 border border-indigo-500/30' : 'hover:bg-white/5 border border-transparent'}`}
                                    >
                                        <div className="flex flex-col gap-0.5">
                                            <span className={`text-sm font-medium ${chat.id === currentChatId ? 'text-indigo-400' : 'text-gray-300'}`}>
                                                {chat.title}
                                            </span>
                                            <span className="text-[10px] text-gray-500">
                                                {chat.messages.length} video{chat.messages.length !== 1 ? 's' : ''}
                                            </span>
                                        </div>
                                        {chat.id === currentChatId && (
                                            <div className="w-1.5 h-1.5 rounded-full bg-indigo-500 shadow-[0_0_10px_rgba(99,102,241,0.5)]"></div>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                <div className="pointer-events-auto flex gap-2 items-center">
                    <button className="bg-gray-800/80 backdrop-blur-md text-white px-4 py-1.5 rounded-full text-sm font-semibold hover:bg-gray-700 transition-colors">
                        History
                    </button>
                    <button className="bg-white text-black px-4 py-1.5 rounded-full text-sm font-semibold hover:bg-gray-200 transition-colors">
                        Share
                    </button>
                    <div className="ml-2">
                        <UserButton afterSignOutUrl="/" />
                    </div>
                </div>
            </div>

            {/* Main Canvas Area */}
            <div className="flex-1 w-full h-full relative overflow-hidden">
                <Canvas messages={currentChat.messages} fullScreen={true} />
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

            {/* Backdrop for closing dropdown */}
            {isChatDropdownOpen && (
                <div
                    className="fixed inset-0 z-50 pointer-events-auto"
                    onClick={() => setIsChatDropdownOpen(false)}
                ></div>
            )}
        </div>
    );
}

export default Studio;
