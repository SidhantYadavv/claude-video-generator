
// Generate video using available Veo models
export const generateVideo = async (prompt) => {
    const apiKey = import.meta.env.VITE_GOOGLE_API_KEY;

    if (!apiKey) {
        throw new Error("API Key is missing from the environment");
    }

    try {
        let generatedVideo = null;
        let generatedText = { title: 'Generated Content', description: 'Based on your prompt.' };

        // 1. Try to generate VIDEO using available Veo models
        // Order: Veo 2.0 -> Veo 3.0 Fast -> Veo 3.0 -> Veo 3.1 Fast -> Veo 3.1
        const veoModels = [
            'veo-2.0-generate-001',           // Veo 2 (requires billing)
            'veo-3.0-fast-generate-001',      // Veo 3 Fast
            'veo-3.0-generate-001',           // Veo 3
            'veo-3.1-fast-generate-preview',  // Veo 3.1 Fast
            'veo-3.1-generate-preview'        // Veo 3.1
        ];

        let veoSuccess = false;

        for (const modelName of veoModels) {
            if (veoSuccess) break;

            try {
                console.log(`🎬 Attempting video generation with: ${modelName}`);
                console.log("Prompt:", prompt);

                // Start the long-running video generation operation
                const veoResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:predictLongRunning?key=${apiKey}`, {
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
                            aspectRatio: "16:9",
                            resolution: "480p",
                            duration: "4s"
                        }
                    })
                });

                console.log(`${modelName} Response status:`, veoResponse.status);

                if (!veoResponse.ok) {
                    const errorText = await veoResponse.text();
                    console.error(`${modelName} failed:`, {
                        status: veoResponse.status,
                        error: errorText
                    });

                    // Check if it's a billing error
                    if (errorText.includes('billing')) {
                        console.warn("⚠️ Billing not enabled. Veo requires a paid Google Cloud account.");
                    }
                    continue; // Try next model
                }

                const operationData = await veoResponse.json();
                console.log(`${modelName} Operation started:`, operationData);

                // Extract operation name
                const operationName = operationData.name;

                if (operationName) {
                    console.log("⏳ Video generation in progress...");

                    // Poll for completion (max 90 seconds, check every 3 seconds)
                    const maxAttempts = 30;
                    let attempts = 0;
                    let videoReady = false;

                    while (attempts < maxAttempts && !videoReady) {
                        // Wait 3 seconds before checking
                        await new Promise(resolve => setTimeout(resolve, 3000));
                        attempts++;

                        console.log(`Polling ${attempts}/${maxAttempts}...`);

                        // Check operation status
                        const statusResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/${operationName}?key=${apiKey}`);

                        if (statusResponse.ok) {
                            const statusData = await statusResponse.json();

                            if (statusData.done) {
                                videoReady = true;
                                console.log("✅ Operation complete!");

                                // Extract video from response
                                if (statusData.response?.predictions?.[0]?.bytesBase64Encoded) {
                                    const base64Data = statusData.response.predictions[0].bytesBase64Encoded;
                                    const mimeType = statusData.response.predictions[0].mimeType || 'video/mp4';
                                    generatedVideo = `data:${mimeType};base64,${base64Data}`;
                                    veoSuccess = true;
                                    console.log(`🎉 Video generated successfully with ${modelName}!`);
                                } else if (statusData.error) {
                                    console.error("Operation failed:", statusData.error);
                                } else {
                                    console.error("No video data in response:", statusData);
                                }
                            }
                        } else {
                            console.error("Failed to check status:", statusResponse.status);
                        }
                    }

                    if (!videoReady && !veoSuccess) {
                        console.warn(`⏱️ Timeout after ${maxAttempts * 3}s`);
                    }
                }
            } catch (modelError) {
                console.warn(`${modelName} error:`, modelError);
            }
        }

        if (!veoSuccess) {
            console.error("❌ All Veo models failed.");
            console.error("💡 This likely means billing is not enabled on your Google Cloud account.");
            console.error("📝 Visit https://console.cloud.google.com/billing to enable billing.");
        }

        // 2. Generate Text Metadata using Gemini 2.5 Flash
        try {
            const textResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`, {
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
        if (generatedVideo) {
            return {
                videoUrl: generatedVideo,
                imageUrl: null,
                ...generatedText
            };
        }

        // Fallback: Sample videos
        console.warn("⚠️ Using fallback sample video");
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

        const randomVideo = sampleVideos[Math.floor(Math.random() * sampleVideos.length)];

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
