export const generateVideo = async ({
    prompt,
    userResponse, // New param
    previousPlan, // New param
    conversationId,
    previewOnly,
    refinedPrompt,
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
                userResponse,
                previousPlan,
                conversationId,
                previewOnly,
                refinedPrompt,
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

        const contentType = response.headers.get('content-type');

        if (contentType && contentType.includes('application/json')) {
            const data = await response.json();
            console.log('[API] Received JSON response:', data);
            return data;
        }

        const videoBlob = await response.blob();
        const videoUrl = URL.createObjectURL(videoBlob);

        return {
            type: 'video',
            videoUrl,
            title: 'Generated Video',
            description: '',
        };
    } catch (error) {
        console.error('Error generating video:', error);
        throw error;
    }
};

export const fetchHistory = async ({ getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = getToken ? await getToken() : null;

    const response = await fetch(`${apiBase}/api/history`, {
        method: 'GET',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to load history');
    }

    return response.json();
};

export const bootstrapUser = async ({ getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = getToken ? await getToken() : null;

    const response = await fetch(`${apiBase}/api/bootstrap`, {
        method: 'POST',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to bootstrap user');
    }

    return response.json();
};
