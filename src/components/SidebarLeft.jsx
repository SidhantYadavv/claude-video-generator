import React from 'react';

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
    return (
        <aside className="h-full w-[88px] border-r border-white/10 bg-[#070d19]/90 p-3 backdrop-blur-xl md:w-[300px] md:p-4">
            <div className="flex h-full flex-col">
                <div className="mb-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="flex items-center gap-2">
                        <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500" />
                        <div className="hidden md:block">
                            <p className="text-sm font-semibold text-white">Studio</p>
                            <p className="text-[11px] text-slate-400">Conversation History</p>
                        </div>
                    </div>
                    <button
                        onClick={createNewChat}
                        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-300/30 bg-cyan-500/10 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-cyan-100 transition hover:bg-cyan-500/20 md:justify-start"
                    >
                        <span className="text-base leading-none">+</span>
                        <span className="hidden md:inline">New Story</span>
                    </button>
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                    {chats.map((chat) => {
                        const active = chat.id === currentChatId;
                        return (
                            <button
                                key={chat.id}
                                onClick={() => switchChat(chat.id)}
                                className={`group w-full rounded-xl border p-2 text-left transition ${active
                                    ? 'border-cyan-300/35 bg-cyan-500/10'
                                    : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.06]'
                                    }`}
                            >
                                <div className="flex items-center gap-2">
                                    <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${active ? 'bg-cyan-500/30 text-cyan-100' : 'bg-slate-800 text-slate-300'}`}>
                                        {String(chat.title || 'N').charAt(0).toUpperCase()}
                                    </div>
                                    <div className="hidden min-w-0 flex-1 md:block">
                                        <p className={`truncate text-sm font-medium ${active ? 'text-cyan-100' : 'text-slate-200'}`}>
                                            {chat.title}
                                        </p>
                                        <p className="truncate text-[11px] text-slate-400">
                                            {summarizeLastMessage(chat)}
                                        </p>
                                    </div>
                                </div>
                            </button>
                        );
                    })}
                </div>

                {hasMore && (
                    <button
                        onClick={onLoadMore}
                        disabled={isLoadingMore}
                        className={`mt-3 w-full rounded-xl border px-3 py-2 text-xs font-semibold transition ${isLoadingMore
                            ? 'border-slate-700 text-slate-500'
                            : 'border-white/15 text-slate-200 hover:bg-white/10'
                            }`}
                    >
                        {isLoadingMore ? 'Loading...' : 'Load More'}
                    </button>
                )}
            </div>
        </aside>
    );
};

export default SidebarLeft;
