import React, { useEffect, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { useNavigate } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import Canvas from './components/Canvas';

function App() {
  const [videoUrl, setVideoUrl] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const [lastRequest, setLastRequest] = useState(null);
  const { isLoaded, isSignedIn } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    return () => {
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
    };
  }, [videoUrl]);

  const handleGenerate = async ({
    prompt,
    model,
    ratio,
    durationSeconds,
    resolution,
    promptEnhancement,
    watermark,
  }) => {
    if (!isLoaded) {
      return;
    }

    if (!isSignedIn) {
      navigate('/sign-in');
      return;
    }

    const apiKey = import.meta.env.VITE_GEMINI_API_KEY;
    const veoModelId =
      import.meta.env.VITE_VEO_MODEL_ID || 'veo-2.0-generate-001';
    if (!apiKey) {
      setError('Missing VITE_GEMINI_API_KEY in .env');
      return;
    }

    const modelId = model === 'Veo 3.1' ? veoModelId : null;
    if (!modelId) {
      setError('Selected model is not supported by the Gemini Veo API.');
      return;
    }

    setIsGenerating(true);
    setError('');
    setLastRequest({
      prompt,
      model,
      ratio,
      durationSeconds,
      resolution,
      promptEnhancement,
      watermark,
    });

    try {
      const enhancedPrompt = promptEnhancement
        ? `${prompt}\n\nCinematic, high fidelity, natural lighting, smooth camera motion, rich detail.`
        : prompt;

      const parameters = {
        aspectRatio: ratio === 'Auto' ? undefined : ratio,
        durationSeconds,
        resolution,
      };

      const cleanedParameters = Object.fromEntries(
        Object.entries(parameters).filter(([, value]) => value !== undefined)
      );

      const baseUrl = 'https://generativelanguage.googleapis.com/v1beta';
      const startResponse = await fetch(
        `${baseUrl}/models/${modelId}:predictLongRunning`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            instances: [{ prompt: enhancedPrompt }],
            parameters: cleanedParameters,
          }),
        }
      );

      if (!startResponse.ok) {
        const errorBody = await startResponse.text();
        throw new Error(`Veo request failed: ${startResponse.status} ${errorBody}`);
      }

      const startData = await startResponse.json();
      const operationName = startData.name;
      if (!operationName) {
        throw new Error('Veo request did not return an operation name.');
      }

      let operation = null;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const statusResponse = await fetch(`${baseUrl}/${operationName}`, {
          headers: {
            'x-goog-api-key': apiKey,
          },
        });

        if (!statusResponse.ok) {
          const statusBody = await statusResponse.text();
          throw new Error(
            `Veo status failed: ${statusResponse.status} ${statusBody}`
          );
        }

        operation = await statusResponse.json();
        if (operation.done) {
          break;
        }
      }

      if (!operation?.done) {
        throw new Error('Video generation timed out. Please try again.');
      }

      const sample =
        operation.response?.generateVideoResponse?.generatedSamples?.[0] ??
        operation.response?.generatedVideos?.[0];
      const videoUri = sample?.video?.uri;

      if (!videoUri) {
        throw new Error('Video URI missing in response.');
      }

      const videoResponse = await fetch(videoUri, {
        headers: {
          'x-goog-api-key': apiKey,
        },
      });

      if (!videoResponse.ok) {
        const videoBody = await videoResponse.text();
        throw new Error(
          `Video download failed: ${videoResponse.status} ${videoBody}`
        );
      }

      const blob = await videoResponse.blob();
      const objectUrl = URL.createObjectURL(blob);
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
      setVideoUrl(objectUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="flex w-full h-screen bg-brand-dark text-white font-sans overflow-hidden">
      <Sidebar onGenerate={handleGenerate} isGenerating={isGenerating} />
      <Canvas
        videoUrl={videoUrl}
        isGenerating={isGenerating}
        error={error}
        lastRequest={lastRequest}
      />
    </div>
  );
}

export default App;
