import React, { useState, useEffect, useRef } from 'react';

const VideoBackground = () => {
    const [currentVideoIndex, setCurrentVideoIndex] = useState(0);

    // Placeholder URLs - User should replace these with actual asset URLs
    // Using a reliable sample video for now that fits the 'cinematic' vibe if possible, 
    // or just repeating a known working one for demonstration.
    // Since direct stock video URLs are hard to guarantee stability for without hosting,
    // I will use a mix of some known samples or stick to the user's request with a note.
    const videos = [
        "/background.mp4",
        "/video-1770907138135.mp4",
        "/video-1770907338524.mp4",
    ];

    const videoRef = useRef(null);

    // Play next video when current one ends, looping back to the start
    const handleVideoEnd = () => {
        setCurrentVideoIndex(prev => (prev + 1) % videos.length);
    };

    // Skip problematic videos to avoid blank screen
    const handleVideoError = (e) => {
        console.error("Video playback failed for:", videos[currentVideoIndex], e);
        // Automatically skip to next
        handleVideoEnd();
    };

    // Ensure video loads and plays when source changes
    useEffect(() => {
        if (videoRef.current) {
            videoRef.current.load();
            videoRef.current.play().catch(err => {
                console.log("Playback interaction required or interrupted:", err);
            });
        }
    }, [currentVideoIndex]);

    return (
        <div className="absolute inset-0 z-0 overflow-hidden bg-black">
            {videos[currentVideoIndex] && (
                <video
                    ref={videoRef}
                    src={videos[currentVideoIndex]}
                    autoPlay
                    muted
                    playsInline
                    onEnded={handleVideoEnd}
                    onError={handleVideoError}
                    className="absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ease-in-out opacity-50"
                />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
        </div>
    );
};

export default VideoBackground;
