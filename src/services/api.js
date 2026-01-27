
// Generate a video (mock for now, but uses API for text generation)
export const generateVideo = async (prompt) => {
    const apiKey = import.meta.env.VITE_GOOGLE_API_KEY;

    if (!apiKey) {
        throw new Error("API Key is missing given the environment");
    }

    try {
        // Use Gemini 1.5 Flash to generate a creative description/title for the video
        // This proves the API key is working and the prompt is being processed
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=${apiKey}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                contents: [{
                    parts: [{
                        text: `Create a short, creative title and a 1-sentence description for a video based on this prompt: "${prompt}". Return it as JSON with keys 'title' and 'description'.`
                    }]
                }]
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error?.message || 'Failed to generate content');
        }

        const data = await response.json();
        const text = data.candidates[0].content.parts[0].text;

        // Clean up the response to get just the JSON
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        let generatedText = { title: 'Generated Video', description: 'A video based on your prompt.' };

        if (jsonMatch) {
            try {
                generatedText = JSON.parse(jsonMatch[0]);
            } catch (e) {
                console.warn("Failed to parse JSON from API response", e);
            }
        }

        // Return a mock video object
        return {
            videoUrl: "https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4", // Placeholder video
            ...generatedText
        };

    } catch (error) {
        console.error("Error generating video:", error);
        throw error;
    }
};
