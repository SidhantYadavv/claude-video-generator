import React, { useState } from 'react';
import { DndContext, DragOverlay, closestCorners, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable';
import ClipLibrary from './ClipLibrary';
import TimelineEditor from './TimelineEditor';

const CanvasLayout = ({ messages, timeline, setTimeline }) => {
    const [activeId, setActiveId] = useState(null);
    const [activeItem, setActiveItem] = useState(null);

    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 8,
            },
        })
    );

    const handleDragStart = (event) => {
        const { active } = event;
        setActiveId(active.id);

        if (active.id.toString().startsWith('library-')) {
            const originalId = active.data.current.originalId;
            const item = messages.find(m => m.id === originalId);
            setActiveItem({ ...item, type: 'library' });
        } else {
            const item = timeline.find(c => c.uniqueId === active.id);
            setActiveItem({ ...item, type: 'timeline' });
        }
    };

    const handleDragEnd = (event) => {
        const { active, over } = event;
        setActiveId(null);
        setActiveItem(null);

        if (!over) return;

        // dragging from library to timeline
        if (active.id.toString().startsWith('library-')) {
            // Logic to add to timeline
            // If dropped anywhere in timeline area (we assume the SortableContext or TimelineEditor container is the target area)
            // Even if over is null? No, over must be valid.
            // If dropping over a sortable item, or the container.

            const originalId = active.data.current.originalId;
            const message = messages.find(m => m.id === originalId);

            if (message) {
                const newClip = {
                    uniqueId: `${message.id}-${Date.now()}`,
                    originalId: message.id,
                    videoUrl: message.videoUrl,
                    imageUrl: message.imageUrl,
                    title: message.generatedText?.title || message.prompt,
                    duration: 4 // default 4s
                };

                // If dropped over a specific item, insert there?
                // For simplicity, just add to end if dropped in container, or logic for index.
                // We'll just push to end for now to ensure it works, or handle index if we have over.id

                setTimeline(prev => [...prev, newClip]);
            }
        }
        // dragging within timeline
        else {
            if (active.id !== over.id) {
                setTimeline((items) => {
                    const oldIndex = items.findIndex((item) => item.uniqueId === active.id);
                    const newIndex = items.findIndex((item) => item.uniqueId === over.id);
                    return arrayMove(items, oldIndex, newIndex);
                });
            }
        }
    };

    return (
        <DndContext
            sensors={sensors}
            collisionDetection={closestCorners}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
        >
            <div className="flex w-full h-full bg-black overflow-hidden relative">
                {/* Timeline and Canvas Area (Left/Center) */}
                <div className="flex-1 overflow-hidden bg-gray-900 border-r border-white/5">
                    <SortableContext items={timeline.map(c => c.uniqueId)} strategy={horizontalListSortingStrategy}>
                        <TimelineEditor timeline={timeline} setTimeline={setTimeline} />
                    </SortableContext>
                </div>

                {/* Clip Library (Right Sidebar) */}
                <ClipLibrary messages={messages} />

                <DragOverlay>
                    {activeItem ? (
                        <div className="w-48 h-28 bg-gray-800 rounded-lg overflow-hidden border border-indigo-500 shadow-2xl opacity-90 cursor-grabbing">
                            <img src={activeItem.imageUrl} className="w-full h-full object-cover" alt="drag preview" />
                        </div>
                    ) : null}
                </DragOverlay>
            </div>
        </DndContext>
    );
};

export default CanvasLayout;
