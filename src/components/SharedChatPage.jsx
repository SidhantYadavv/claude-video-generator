import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Canvas from './Canvas';
import { fetchSharedChat } from '../services/api';

const SharedChatPage = () => {
    const { shareId } = useParams();
    const [chat, setChat] = useState({ id: 'shared', title: 'Shared Story', messages: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        const load = async () => {
            if (!shareId) return;
            try {
                setLoading(true);
                const data = await fetchSharedChat(shareId);
                if (data?.chat) {
                    setChat(data.chat);
                }
            } catch (err) {
                console.error('Failed to load shared chat:', err);
                setError(err?.message || 'Failed to load shared chat');
            } finally {
                setLoading(false);
            }
        };
        load();
    }, [shareId]);

    if (error) {
        return (
            <div className="min-h-screen bg-brand-dark text-white flex flex-col items-center justify-center gap-4 p-6">
                <p className="text-red-400 text-lg">{error}</p>
                <Link to="/" className="px-4 py-2 rounded bg-white text-black text-sm font-semibold">Go to App</Link>
            </div>
        );
    }

    return (
        <div className="relative w-full h-screen bg-brand-dark text-white font-sans overflow-hidden flex">
            <div className="absolute top-4 left-4 z-40 rounded-full border border-white/15 bg-black/50 px-3 py-1 text-xs uppercase tracking-wide">
                Read-only share
            </div>
            <div className="absolute top-4 right-4 z-40">
                <Link to="/" className="px-4 py-2 rounded-full bg-white text-black text-sm font-semibold hover:bg-gray-200 transition-colors">
                    Open App
                </Link>
            </div>
            <div className="flex-1 h-full overflow-hidden">
                <Canvas messages={chat.messages || []} isGenerating={false} isHistoryLoading={loading} />
            </div>
        </div>
    );
};

export default SharedChatPage;
