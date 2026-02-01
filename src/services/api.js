// Generate a video via the backend so we can call Veo securely.
export const generateVideo = async ({
    prompt,
    model,
    ratio,
    durationSeconds,
    resolution,
    promptEnhancement,
    watermark,
    getToken,
}) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = getToken ? await getToken() : null;

    try {
        const response = await fetch(`${apiBase}/api/generate`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
                prompt,
                model,
                ratio,
                durationSeconds,
                resolution,
                promptEnhancement,
                watermark,
            }),
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText || 'Failed to generate video');
        }

        const videoBlob = await response.blob();
        const videoUrl = URL.createObjectURL(videoBlob);

        return {
            videoUrl,
            title: 'Generated Video',
            description: '',
        };
    } catch (error) {
        console.error('Error generating video:', error);
        throw error;
    }
};
