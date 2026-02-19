import React, { useState } from 'react';
import { Link } from 'react-router-dom';

const summarizeLastMessage = (chat) => {
    const last = Array.isArray(chat?.messages) && chat.messages.length > 0
        ? chat.messages[chat.messages.length - 1]
        : null;
    if (!last) return 'No messages yet';
    if (last.type === 'agent_plan') return 'Clarification requested';
    if (last.type === 'refined_prompt') return 'Prompt refined';
    if (last.type === 'video') {
        if (last.error) return 'Generation failed';
        if (last.videoUrl) return 'Video ready';
        if (last.isGenerating) return 'Generating...';
    }
    if (last.type === 'user_reply') return last.prompt || 'Reply sent';
    return last.prompt || 'Updated';
};

const SidebarLeft = ({ chats, currentChatId, switchChat, createNewChat, onLoadMore, hasMore, isLoadingMore }) => {
    const [isHovered, setIsHovered] = useState(false);

    return (
        <div
            className={`h-full bg-black/60 backdrop-blur-xl border-r border-white/10 transition-all duration-300 ease-in-out flex flex-col z-20 ${isHovered ? 'w-64' : 'w-20'
                }`}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
        >
            {/* Branding Header */}
            <div className="p-4 border-b border-white/10 flex items-center h-16">
                <Link to="/" className={`flex items-center gap-3 no-underline group ${!isHovered ? 'justify-center w-full' : ''}`}>
                    <div className="w-8 h-8 rounded-lg bg-white flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                        <span className="text-black font-black text-xl tracking-tighter">M</span>
                    </div>
                    {isHovered && (
                        <span className="text-xl font-extrabold tracking-tighter text-white animate-in fade-in slide-in-from-left-2 duration-200">
                            Clawd Video
                        </span>
                    )}
                </Link>
            </div>

            {/* Header / New Chat */}
            <div className="p-4 border-b border-white/10">
                <button
                    onClick={createNewChat}
                    className={`flex items-center gap-3 p-2 rounded-xl hover:bg-white/10 transition-colors w-full ${!isHovered ? 'justify-center' : ''}`}
                >
                    <div className="w-8 h-8 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                    </div>
                    {isHovered && (
                        <span className="font-semibold text-sm whitespace-nowrap overflow-hidden text-clip animate-in fade-in duration-200">
                            New Story
                        </span>
                    )}
                </button>
            </div>

            {/* Chat List */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 space-y-1 scrollbar-hide">
                {chats.map(chat => (
                    <button
                        key={chat.id}
                        onClick={() => switchChat(chat.id)}
                        className={`flex items-center gap-3 p-2 rounded-xl w-full transition-all group relative ${chat.id === currentChatId
                            ? 'bg-indigo-500/20 border border-indigo-500/30'
                            : 'hover:bg-white/5 border border-transparent'
                            } ${!isHovered ? 'justify-center' : ''}`}
                    >
                        {/* Icon Indicator */}
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${chat.id === currentChatId ? 'bg-indigo-500 text-white' : 'bg-gray-800 text-gray-400 group-hover:bg-gray-700'
                            }`}>
                            {chat.id === currentChatId ? (
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3.75h9m-9 3.75h9m-9 3.75h9" />
                                </svg>
                            ) : (
                                <span className="text-xs font-bold">{String(chat.title || 'N').charAt(0).toUpperCase()}</span>
                            )}
                        </div>
                        {isHovered && (
                            <div className="flex-1 min-w-0 text-left animate-in fade-in slide-in-from-left-2 duration-200">
                                <p className={`text-sm font-semibold truncate ${chat.id === currentChatId ? 'text-white' : 'text-gray-300'
                                    }`}>
                                    {chat.title}
                                </p>
                                <p className="text-[11px] text-gray-400 truncate mt-0.5">
                                    {summarizeLastMessage(chat)}
                                </p>
                            </div>
                        )}
                    </button>
                ))}

                {hasMore && (
                    <button
                        onClick={onLoadMore}
                        disabled={isLoadingMore}
                        className={`mt-3 w-full rounded-xl border px-3 py-2 text-xs font-semibold transition ${isLoadingMore
                            ? 'border-slate-700 text-slate-500 font-medium'
                            : 'border-white/15 text-slate-200 hover:bg-white/10'
                            } ${!isHovered ? 'invisible' : ''}`}
                    >
                        {isLoadingMore ? 'Loading...' : 'Load More'}
                    </button>
                )}
            </div>
        </div>
    );
};

export default SidebarLeft;
