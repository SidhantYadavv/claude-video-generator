const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getAuthTokenWithRetry = async (getToken, { attempts = 5, delayMs = 250 } = {}) => {
    if (!getToken) return null;
    for (let i = 0; i < attempts; i += 1) {
        const token = await getToken();
        if (token) return token;
        if (i < attempts - 1) {
            await sleep(delayMs);
        }
    }
    return null;
};

const parseApiError = async (response, fallback = 'Request failed') => {
    const contentType = response.headers.get('content-type') || '';
    let parsedBody = null;
    if (contentType.includes('application/json')) {
        parsedBody = await response.json();
    } else {
        const rawText = await response.text();
        parsedBody = { error: rawText };
    }
    const error = new Error(parsedBody?.error || fallback);
    error.statusCode = response.status;
    error.category = parsedBody?.category || null;
    error.retryable = Boolean(parsedBody?.retryable);
    error.usage = parsedBody?.usage || null;
    return error;
};

export const generateVideo = async ({
    prompt,
    userResponse, // New param
    previousPlan, // New param
    intentHint,
    conversationId,
    previewOnly,
    refinedPrompt,
    model,
    ratio,
    durationSeconds,
    resolution,
    promptEnhancement,
    watermark,
    skillIds,
    customSkillPrompt,
    referenceImageUri,
    referenceImageMimeType,
    getToken,
}) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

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
                intentHint,
                conversationId,
                previewOnly,
                refinedPrompt,
                model,
                ratio,
                durationSeconds,
                resolution,
                promptEnhancement,
                watermark,
                skillIds,
                customSkillPrompt,
                referenceImageUri,
                referenceImageMimeType,
            }),
        });

        if (!response.ok) {
            throw await parseApiError(response, 'Failed to generate video');
        }

        const contentType = response.headers.get('content-type');

        if (contentType && contentType.includes('application/json')) {
            return response.json();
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

export const fetchSkills = async ({ getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

    const response = await fetch(`${apiBase}/api/skills`, {
        method: 'GET',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to load skills');
    }

    return response.json();
};

export const createShare = async ({ chat, getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

    const response = await fetch(`${apiBase}/api/share`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ chat }),
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to create share link');
    }

    return response.json();
};

export const fetchSharedChat = async (shareId) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const response = await fetch(`${apiBase}/api/share/${encodeURIComponent(shareId)}`, {
        method: 'GET',
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to load shared chat');
    }

    return response.json();
};

export const uploadReferenceImage = async ({ dataUrl, fileName, mimeType, getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }
    const response = await fetch(`${apiBase}/api/upload-reference-image`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ dataUrl, fileName, mimeType }),
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to upload image');
    }
    return response.json();
};

export const rateVideo = async ({ requestId, rating, getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }
    const response = await fetch(`${apiBase}/api/rate-video`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ requestId, rating }),
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to submit rating');
    }
    return response.json();
};

export const fetchHistory = async ({ getToken, offset = 0, limit = 6, messageLimit = 18 }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

    const response = await fetch(
        `${apiBase}/api/history?offset=${encodeURIComponent(offset)}&limit=${encodeURIComponent(limit)}&messageLimit=${encodeURIComponent(messageLimit)}`,
        {
            method: 'GET',
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        },
    );

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to load history');
    }

    return response.json();
};

export const bootstrapUser = async ({ getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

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

export const fetchSubscriptionStatus = async ({ getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

    const response = await fetch(`${apiBase}/api/subscription-status`, {
        method: 'GET',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to load subscription status');
    }

    return response.json();
};

export const fetchPlans = async ({ getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }
    const response = await fetch(`${apiBase}/api/plans`, {
        method: 'GET',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });
    if (!response.ok) {
        throw await parseApiError(response, 'Failed to load plans');
    }
    return response.json();
};

export const createCheckoutSession = async ({ planCode, successUrl, cancelUrl, getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }
    const response = await fetch(`${apiBase}/api/billing/checkout-session`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ planCode, successUrl, cancelUrl }),
    });
    if (!response.ok) {
        throw await parseApiError(response, 'Failed to create checkout session');
    }
    return response.json();
};

export const createPortalSession = async ({ returnUrl, getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }
    const response = await fetch(`${apiBase}/api/billing/portal-session`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ returnUrl }),
    });
    if (!response.ok) {
        throw await parseApiError(response, 'Failed to create portal session');
    }
    return response.json();
};

export const stitchVideos = async ({ videoUris, transition = 'cut', getToken }) => {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const token = await getAuthTokenWithRetry(getToken);
    if (!token) {
        throw new Error('Unauthorized: missing auth token. Please sign in again.');
    }

    const response = await fetch(`${apiBase}/api/stitch`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ videoUris, transition }),
    });

    if (!response.ok) {
        throw await parseApiError(response, 'Failed to stitch videos');
    }
    return response.json();
};
