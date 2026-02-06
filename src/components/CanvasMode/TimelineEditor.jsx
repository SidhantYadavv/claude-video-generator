import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const SortableClip = ({ clip, index, onUpdateTrim, onRemove }) => {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
    } = useSortable({ id: clip.uniqueId });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    return (
        <div ref={setNodeRef} style={style} className="relative group w-48 h-28 flex-shrink-0 bg-gray-800 rounded-lg overflow-hidden border border-gray-700 hover:border-indigo-500 transition-all select-none">
            {/* Drag Handle Overlay */}
            <div {...listeners} {...attributes} className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />

            {/* Delete Button */}
            <button
                onClick={() => onRemove(clip.uniqueId)}
                className="absolute top-1 right-1 z-20 bg-red-500/80 p-1 rounded-full opacity-0 group-hover:opacity-100 hover:bg-red-600 transition-all"
            >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-3 h-3 text-white">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
            </button>

            {/* Thumbnail */}
            <img src={clip.imageUrl} alt="clip" className="w-full h-full object-cover opacity-60 group-hover:opacity-100 transition-opacity" />

            {/* Content Info */}
            <div className="absolute bottom-0 left-0 right-0 bg-black/60 p-1 backdrop-blur-sm z-10 pointer-events-none">
                <p className="text-[10px] text-white truncate px-1">{clip.title}</p>
            </div>

            {/* Trim Handles (Visual Only for now) */}
            <div className="absolute bottom-0 left-0 w-1 h-full bg-indigo-500/50 cursor-ew-resize z-20 opacity-0 group-hover:opacity-100"></div>
            <div className="absolute bottom-0 right-0 w-1 h-full bg-indigo-500/50 cursor-ew-resize z-20 opacity-0 group-hover:opacity-100"></div>
        </div>
    );
};

const TimelineEditor = ({ timeline, setTimeline }) => {

    const handleRemove = (uniqueId) => {
        setTimeline(prev => prev.filter(c => c.uniqueId !== uniqueId));
    };

    return (
        <div className="flex-1 flex flex-col h-full relative">
            {/* Preview Area (Top) */}
            <div className="flex-1 bg-black/50 flex items-center justify-center p-10 relative overflow-hidden">
                <div className="text-center">
                    <div className="w-[640px] h-[360px] bg-black border border-white/10 rounded-xl shadow-2xl flex items-center justify-center relative overflow-hidden ring-1 ring-white/5">
                        {timeline.length > 0 ? (
                            <video
                                src={timeline[0].videoUrl}
                                controls
                                className="w-full h-full object-contain"
                                autoPlay={false}
                            />
                        ) : (
                            <div className="text-gray-500 flex flex-col items-center">
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor" className="w-16 h-16 mb-4 opacity-50">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 01-1.125-1.125M3.375 19.5h1.5C5.496 19.5 6 18.996 6 18.375m-3.75 12V3m0 16.5h.375c.621 0 1.125-.504 1.125-1.125V18.375m9-12h-9m1.5 8.625a1.125 1.125 0 011.125-1.125h1.5a1.125 1.125 0 011.125 1.125v4.5m0-4.5h.375c.621 0 1.125.504 1.125 1.125v4.5m12-16.5v16.5m0 0l-3.375-3.375m3.375 3.375L21 16.125" />
                                </svg>
                                <p>Drag clips here to start creating</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Timeline Tracks (Bottom) */}
            <div className="h-64 bg-gray-900 border-t border-white/10 flex flex-col">
                <div className="h-8 bg-gray-800 border-b border-white/5 flex items-center px-4 justify-between">
                    <span className="text-xs font-bold text-gray-400">TIMELINE</span>
                    <div className="flex gap-2">
                        <button className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1 rounded transition-colors">Export Video</button>
                    </div>
                </div>

                <div className="flex-1 p-4 overflow-x-auto overflow-y-hidden custom-scrollbar">
                    <div className="flex items-center h-full gap-2 min-w-full">
                        {/* This area will be wrapped by SortableContext in parent, but the items are rendered here */}
                        {timeline.length === 0 && (
                            <div className="w-full h-32 border-2 border-dashed border-gray-700 rounded-xl flex items-center justify-center text-gray-500 text-sm">
                                Drop clips here
                            </div>
                        )}
                        {timeline.map((clip, index) => (
                            <SortableClip
                                key={clip.uniqueId}
                                clip={clip}
                                index={index}
                                onRemove={handleRemove}
                            />
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default TimelineEditor;
