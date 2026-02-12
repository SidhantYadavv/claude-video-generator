import React, { useState } from 'react';

const SidebarLeft = ({ chats, currentChatId, switchChat, createNewChat, onLoadMore, hasMore, isLoadingMore }) => {
    const [isHovered, setIsHovered] = useState(false);

    return (
        <div
            className={`h-full bg-black/60 backdrop-blur-xl border-r border-white/10 transition-all duration-300 ease-in-out flex flex-col z-20 ${isHovered ? 'w-64' : 'w-20'
                }`}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
        >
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
                                <span className="text-xs font-bold">{chat.title.charAt(0).toUpperCase()}</span>
                            )}
                        </div>

                        {/* Text Content */}
                        {isHovered && (
                            <div className="flex flex-col items-start overflow-hidden animate-in fade-in duration-200">
                                <span className={`text-sm font-medium truncate w-40 text-left ${chat.id === currentChatId ? 'text-indigo-400' : 'text-gray-300'
                                    }`}>
                                    {chat.title}
                                </span>
                                <span className="text-[10px] text-gray-500 truncate">
                                    {chat.messages.length} video{chat.messages.length !== 1 ? 's' : ''}
                                </span>
                            </div>
                        )}

                        {/* Active Dot for collapsed state */}
                        {!isHovered && chat.id === currentChatId && (
                            <div className="absolute right-1 top-1 w-2 h-2 rounded-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.8)]" />
                        )}
                    </button>
                ))}
                {hasMore && (
                    <button
                        onClick={onLoadMore}
                        disabled={isLoadingMore}
                        className={`w-full mt-2 px-3 py-2 rounded-lg text-xs border ${isLoadingMore ? 'border-gray-700 text-gray-500' : 'border-gray-600 text-gray-300 hover:bg-white/5'}`}
                    >
                        {isLoadingMore ? 'Loading...' : 'Load more'}
                    </button>
                )}
            </div>

            {/* User Profile / Footer (Optional) */}
            <div className="p-3 border-t border-white/5">
                {/* Can add user settings here */}
            </div>
        </div>
    );
};

export default SidebarLeft;
