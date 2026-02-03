
// Generate a video (mock for now, but uses API for text generation)
export const generateVideo = async (prompt) => {
    const apiKey = import.meta.env.VITE_GOOGLE_API_KEY;

    if (!apiKey) {
        throw new Error("API Key is missing given the environment");
    }

    try {
        let generatedImage = null;
        let generatedText = { title: 'Generated Content', description: 'Based on your prompt.' };

        // 1. Try to generate an IMAGE using the user's key with Imagen 4
        // This provides "REAL" generated content instead of just a mock video
        try {
            console.log("Attempting to generate image with Imagen 4 prompt:", prompt);
            const imageResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict?key=${apiKey}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    instances: [{
                        prompt: prompt
                    }],
                    parameters: {
                        sampleCount: 1,
                        aspectRatio: "16:9" // Prefer wide for video-like content
                    }
                })
            });

            console.log("Imagen API Response status:", imageResponse.status);

            if (imageResponse.ok) {
                const imageData = await imageResponse.json();
                console.log("Imagen API Data:", imageData);

                // Handle Imagen Response Format
                // Expecting: { predictions: [ { bytesBase64Encoded: "...", mimeType: "image/png" } ] }
                if (imageData.predictions?.[0]?.bytesBase64Encoded) {
                    const base64Data = imageData.predictions[0].bytesBase64Encoded;
                    const mimeType = imageData.predictions[0].mimeType || 'image/png';
                    generatedImage = `data:${mimeType};base64,${base64Data}`;
                    console.log("Image generated successfully via Imagen!");
                }
            } else {
                const errorText = await imageResponse.text();
                // If 404, fallback to mock. If 403, key restriction.
                console.error("Imagen generation failed with status:", imageResponse.status, errorText);
            }
        } catch (imgError) {
            console.warn("Imagen generation failed, falling back to mock video:", imgError);
        }

        // 2. Generate Text Metadata (Title/Desc) - use Flash 1.5 as it's reliable for text
        try {
            const textResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    contents: [{
                        parts: [{
                            text: `Create a short, creative title and a 1-sentence description for a video/image based on this prompt: "${prompt}". Return it as JSON with keys 'title' and 'description'.`
                        }]
                    }]
                })
            });

            if (textResponse.ok) {
                const data = await textResponse.json();
                const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
                if (text) {
                    const jsonMatch = text.match(/\{[\s\S]*\}/);
                    if (jsonMatch) {
                        generatedText = JSON.parse(jsonMatch[0]);
                    }
                }
            }
        } catch (textError) {
            console.warn("Text generation failed:", textError);
        }

        // 3. Return Result
        // If we generated an image, return it. Otherwise, return the mock video.
        if (generatedImage) {
            return {
                imageUrl: generatedImage,
                videoUrl: null, // No video if we have an image
                ...generatedText
            };
        }

        // Fallback: List of sample videos to improve the mock experience
        const sampleVideos = [
            "https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/SubaruOutbackOnStreetAndDirt.mp4",
            "https://storage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4"
        ];

        // Randomly select a video
        const randomVideo = sampleVideos[Math.floor(Math.random() * sampleVideos.length)];

        // Return a mock video object with dynamic selection
        return {
            videoUrl: randomVideo,
            imageUrl: null,
            ...generatedText
        };

    } catch (error) {
        console.error("Error generating content:", error);
        throw error;
    }
};
