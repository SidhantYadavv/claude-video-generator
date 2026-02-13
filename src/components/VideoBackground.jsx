import React, { useState, useEffect, useRef } from 'react';

const VideoBackground = () => {
    const [currentVideoIndex, setCurrentVideoIndex] = useState(0);

    // Placeholder URLs - User should replace these with actual asset URLs
    // Using a reliable sample video for now that fits the 'cinematic' vibe if possible, 
    // or just repeating a known working one for demonstration.
    // Since direct stock video URLs are hard to guarantee stability for without hosting,
    // I will use a mix of some known samples or stick to the user's request with a note.
    const videos = [
        "/flower.mp4",     // Flower blooming (clean, no text)
    ];

    const videoRefs = useRef([]);

    useEffect(() => {
        const interval = setInterval(() => {
            setCurrentVideoIndex((prev) => (prev + 1) % videos.length);
        }, 10000); // Switch every 10 seconds for cinematic pacing

        return () => clearInterval(interval);
    }, [videos.length]);

    return (
        <div className="absolute inset-0 z-0 overflow-hidden bg-black">
            {videos.map((src, index) => (
                <video
                    key={src}
                    ref={el => videoRefs.current[index] = el}
                    src={src}
                    autoPlay
                    muted
                    loop
                    playsInline
                    className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ease-in-out ${index === currentVideoIndex ? 'opacity-50' : 'opacity-0'
                        }`}
                />
            ))}
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
        </div>
    );
};

export default VideoBackground;
