import React from 'react';
import { useDraggable } from '@dnd-kit/core';

const DraggableClip = ({ message }) => {
    const { attributes, listeners, setNodeRef, transform } = useDraggable({
        id: `library-${message.id}`,
        data: {
            type: 'clip',
            videoUrl: message.videoUrl,
            imageUrl: message.imageUrl,
            title: message.generatedText?.title || message.prompt,
            originalId: message.id
        }
    });

    const style = transform ? {
        transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
    } : undefined;

    return (
        <div ref={setNodeRef} style={style} {...listeners} {...attributes} className="cursor-grab touch-none mb-3">
            <div className="bg-gray-800 rounded-lg overflow-hidden border border-gray-700 hover:border-indigo-500 transition-all group relative">
                <div className="aspect-video bg-black relative">
                    {message.imageUrl ? (
                        <img src={message.imageUrl} alt="Clip thumbnail" className="w-full h-full object-cover" />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center text-gray-500 text-xs">No Preview</div>
                    )}
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-8 h-8 text-white">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                    </div>
                </div>
                <div className="p-2">
                    <p className="text-xs text-white font-medium truncate">{message.generatedText?.title || message.prompt}</p>
                    <p className="text-[10px] text-gray-400">00:04</p>
                </div>
            </div>
        </div>
    );
};

const ClipLibrary = ({ messages }) => {
    const videos = messages.filter(m => m.videoUrl && !m.isGenerating);

    return (
        <div className="w-72 h-full bg-gray-900 border-l border-white/5 flex flex-col z-10">
            <div className="p-4 border-b border-white/5">
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">Clip Library</h2>
                <p className="text-xs text-gray-500 mt-1">Drag clips to timeline</p>
            </div>

            <div className="flex-1 overflow-y-auto p-4 scrollbar-hide">
                {videos.length === 0 ? (
                    <div className="text-center mt-10 opacity-50">
                        <p className="text-sm text-gray-400">No videos yet.</p>
                        <p className="text-xs text-gray-600 mt-1">Generate videos in Chat mode first.</p>
                    </div>
                ) : (
                    videos.map(msg => (
                        <DraggableClip key={msg.id} message={msg} />
                    ))
                )}
            </div>
        </div>
    );
};

export default ClipLibrary;
