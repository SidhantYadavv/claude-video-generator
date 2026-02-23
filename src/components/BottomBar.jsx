import React, { useState } from 'react';
import { INTENT_MODE_OPTIONS, getIntentModeLabel } from '../constants/intentModes';

const BottomBar = ({
    prompt, setPrompt,
    agentMode = 'quick',
    onAgentModeChange,
    competitorSearch = false,
    setCompetitorSearch,
    intentHint, setIntentHint,
    model, setModel,
    ratio, setRatio,
    duration, setDuration,
    targetLength, setTargetLength,
    stitchTransition, setStitchTransition,
    resolution, setResolution,
    watermark, setWatermark,
    isGenerating, onGenerate,
    skills = [],
    selectedSkillIds = [],
    setSelectedSkillIds,
    onImageUpload,
    onClearReferenceImage,
    uploadedImagePreviewUrl,
    isUploadingImage = false,
    estimatedCredits = 0,
    remainingCredits = null,
}) => {
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const timeoutRef = React.useRef(null);
    const modelOptions = [
        { value: 'veo-3.1-generate-preview', label: 'Veo 3.1 Preview Quality' },
        { value: 'veo-3.1-fast-generate-preview', label: 'Veo 3.1 Preview Fast' },
        { value: 'veo-3.1-generate-001', label: 'Veo 3.1 Quality' },
        { value: 'veo-3.1-fast-generate-001', label: 'Veo 3.1 Fast' },
    ];
    const selectedModel = modelOptions.find((item) => item.value === model) || modelOptions[0];
    const selectedIntentLabel = getIntentModeLabel(intentHint);
    const normalizedAgentMode = String(agentMode || 'quick').trim().toLowerCase() === 'pro' ? 'pro' : 'quick';

    const openSettings = () => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        setIsSettingsOpen(true);
    };

    const closeSettings = () => {
        timeoutRef.current = setTimeout(() => {
            setIsSettingsOpen(false);
        }, 500); // 500ms grace period
    };

    return (
        <div className="absolute bottom-8 left-1/2 transform -translate-x-1/2 w-full max-w-4xl px-4 z-50">
            <input
                id="reference-image-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file && onImageUpload) onImageUpload(file);
                    event.target.value = '';
                }}
            />
            {/* Main Bar Container */}
            <div className="bg-brand-panel/95 backdrop-blur-xl border border-slate-700/80 rounded-3xl p-2 flex flex-col shadow-2xl">

                {/* Input Area */}
                <div className="flex items-center w-full">
                    {/* Media Upload Icon Placeholder */}
                    <label htmlFor="reference-image-input" className="p-3 text-gray-400 hover:text-white transition-colors cursor-pointer">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                            <path strokeLinecap="round" strokeLinejoin="round" d="m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H3.75A1.5 1.5 0 0 0 2.25 6v12a1.5 1.5 0 0 0 1.5 1.5Zm10.5-11.25h.008v.008h-.008V8.25Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z" />
                        </svg>
                    </label>

                    <input
                        type="text"
                        placeholder="What do you want to see..."
                        className="flex-1 min-w-0 bg-transparent text-white placeholder-gray-500 px-4 py-3 outline-none text-lg"
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && prompt.trim() && onGenerate(prompt)}
                    />

                    {/* Right Side Controls */}
                    <div className="flex items-center gap-2 pr-2">
                        {/* Settings Trigger with Hover Popup */}
                        <div
                            className="relative"
                        >
                            <button
                                onClick={() => setIsSettingsOpen((prev) => !prev)}
                                onMouseEnter={openSettings}
                                onMouseLeave={closeSettings}
                                className="bg-gray-800 hover:bg-gray-700 text-xs text-gray-300 px-3 py-1.5 rounded-full flex items-center gap-2 border border-gray-600 transition-colors whitespace-nowrap"
                            >
                                <span>{selectedModel.label}</span>
                                <span className="w-1 h-1 bg-gray-500 rounded-full"></span>
                                <span>{ratio}</span>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-3 h-3">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
                                </svg>
                            </button>

                            {/* Settings Popup */}
                            {isSettingsOpen && (
                                <div className="absolute bottom-full right-0 translate-y-2 pb-4 w-64 z-50 pointer-events-auto" onMouseEnter={openSettings} onMouseLeave={closeSettings}>
                                    <div className="bg-brand-panel border border-gray-700 rounded-xl shadow-xl p-4 text-brand-text relative">
                                        <div className="space-y-4">
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Agent Tier</label>
                                                <div className="grid grid-cols-2 gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => onAgentModeChange && onAgentModeChange('quick')}
                                                        className={`rounded border px-2 py-1.5 text-xs transition-colors ${
                                                            normalizedAgentMode === 'quick'
                                                                ? 'border-slate-300/55 bg-slate-200 text-black'
                                                                : 'border-gray-700 bg-brand-dark text-gray-200 hover:bg-gray-800'
                                                        }`}
                                                    >
                                                        Quick
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => onAgentModeChange && onAgentModeChange('pro')}
                                                        title="Switch to Pro Agent"
                                                        className={`rounded border px-2 py-1.5 text-xs transition-colors ${
                                                            normalizedAgentMode === 'pro'
                                                                ? 'border-emerald-300/60 bg-emerald-300 text-black'
                                                                : 'border-emerald-400/35 bg-brand-dark text-emerald-100 hover:bg-emerald-900/25'
                                                        }`}
                                                    >
                                                        Pro
                                                    </button>
                                                </div>
                                            </div>
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Generation Mode</label>
                                                <select
                                                    value={intentHint || 'auto'}
                                                    onChange={(event) => setIntentHint && setIntentHint(event.target.value)}
                                                    className="w-full bg-brand-dark border border-gray-600 rounded p-1.5 text-xs text-white outline-none"
                                                >
                                                    {INTENT_MODE_OPTIONS.map((option) => (
                                                        <option key={`settings-mode-${option.value}`} value={option.value}>
                                                            {option.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            {normalizedAgentMode === 'pro' && (
                                                <div>
                                                    <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Pro Research</label>
                                                    <label className="flex items-center justify-between rounded border border-gray-700 bg-brand-dark px-2 py-2 text-xs text-gray-200">
                                                        <span>Search competitors</span>
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(competitorSearch)}
                                                            onChange={(event) => setCompetitorSearch && setCompetitorSearch(Boolean(event.target.checked))}
                                                            className="h-4 w-4 accent-brand-accent"
                                                        />
                                                    </label>
                                                </div>
                                            )}
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Voice Quality</label>
                                                <div className="w-full rounded border border-emerald-300/35 bg-emerald-950/35 px-2 py-2 text-xs text-emerald-100">
                                                    Studio quality (locked)
                                                </div>
                                            </div>
                                            {/* Model */}
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Model</label>
                                                <select
                                                    value={model}
                                                    onChange={(e) => setModel(e.target.value)}
                                                    className="w-full bg-brand-dark border border-gray-600 rounded p-1.5 text-xs text-white outline-none"
                                                >
                                                    {modelOptions.map((option) => (
                                                        <option key={option.value} value={option.value}>
                                                            {option.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            {/* Ratio */}
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Ratio</label>
                                                <div className="flex gap-2 text-xs">
                                                    {['16:9', '9:16'].map(r => (
                                                        <button
                                                            key={r}
                                                            onClick={() => setRatio(r)}
                                                            className={`px-2 py-1 rounded ${ratio === r ? 'bg-brand-accent text-white' : 'bg-gray-700 text-gray-300'}`}
                                                        >
                                                            {r}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                            {/* Target Length */}
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Target Length: {targetLength}s</label>
                                                <input
                                                    type="range" min="4" max="30" step="2"
                                                    className="w-full accent-brand-accent h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
                                                    value={Number(targetLength || 4)}
                                                    onChange={(e) => {
                                                        const rawValue = Number(e.target.value || 4);
                                                        const value = rawValue % 2 === 0 ? rawValue : rawValue - 1;
                                                        if (setTargetLength) setTargetLength(value);
                                                        if (setDuration) setDuration(`${Math.min(8, value)}s`);
                                                    }}
                                                />
                                                <div className="mt-1 flex justify-between text-[10px] text-gray-500">
                                                    <span>4s</span>
                                                    <span>30s</span>
                                                </div>
                                            </div>
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Stitch Transition</label>
                                                <div className="flex gap-2 text-xs">
                                                    {['cut', 'dissolve', 'fade'].map((option) => (
                                                        <button
                                                            key={option}
                                                            onClick={() => setStitchTransition && setStitchTransition(option)}
                                                            className={`px-2 py-1 rounded ${stitchTransition === option ? 'bg-brand-accent text-white' : 'bg-gray-700 text-gray-300'}`}
                                                        >
                                                            {option}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                            {/* Resolution */}
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Resolution</label>
                                                <div className="flex gap-2 text-xs">
                                                    {['720p', '1080p', '4k'].map((res) => (
                                                        <button
                                                            key={res}
                                                            onClick={() => setResolution(res)}
                                                            className={`px-2 py-1 rounded ${resolution === res ? 'bg-brand-accent text-white' : 'bg-gray-700 text-gray-300'}`}
                                                        >
                                                            {res}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                            {/* Skills */}
                                            <div>
                                                <label className="text-xs text-gray-500 block mb-1 uppercase tracking-wide">Agent Skills</label>
                                                <div className="max-h-24 overflow-y-auto space-y-1.5 rounded border border-gray-700 bg-brand-dark p-2">
                                                    {skills.length === 0 && (
                                                        <p className="text-[11px] text-gray-500">No skill files found.</p>
                                                    )}
                                                    {skills.map((skill) => {
                                                        const checked = selectedSkillIds.includes(skill.id);
                                                        return (
                                                            <label key={skill.id} className="flex items-center gap-2 text-[11px] text-gray-300">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={(e) => {
                                                                        if (!setSelectedSkillIds) return;
                                                                        if (e.target.checked) {
                                                                            setSelectedSkillIds((prev) => [...new Set([...prev, skill.id])]);
                                                                        } else {
                                                                            setSelectedSkillIds((prev) => prev.filter((id) => id !== skill.id));
                                                                        }
                                                                    }}
                                                                />
                                                                <span>{skill.label}</span>
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        </div>
                                        {/* Arrow pointing down */}
                                        <div className="absolute -bottom-2 right-8 w-4 h-4 bg-brand-panel border-r border-b border-gray-700 transform rotate-45"></div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Generate Button */}
                        <button
                            onClick={() => prompt.trim() && onGenerate(prompt)}
                            disabled={isGenerating || !prompt.trim()}
                            className={`p-3 rounded-full transition-all ${isGenerating || !prompt.trim()
                                ? 'bg-gray-800 text-gray-500 cursor-not-allowed'
                                : 'bg-white text-black hover:scale-105 active:scale-95'
                                }`}
                        >
                            {isGenerating ? (
                                <svg className="animate-spin w-5 h-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                </svg>
                            ) : (
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-5 h-5">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
                                </svg>
                            )}
                        </button>
                    </div>
                </div>
            </div>
            {(uploadedImagePreviewUrl || isUploadingImage) && (
                <div className="mt-2 flex items-center justify-center gap-2 text-xs text-gray-300">
                    {uploadedImagePreviewUrl && (
                        <img src={uploadedImagePreviewUrl} alt="Reference upload" className="h-8 w-8 rounded object-cover border border-white/20" />
                    )}
                    <span>{isUploadingImage ? 'Uploading reference image...' : 'Reference image attached'}</span>
                    {uploadedImagePreviewUrl && !isUploadingImage && onClearReferenceImage && (
                        <button
                            type="button"
                            onClick={onClearReferenceImage}
                            className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/20 text-[11px] text-gray-300 hover:text-white hover:border-white/50 transition-colors"
                            aria-label="Remove reference image"
                            title="Remove reference image"
                        >
                            x
                        </button>
                    )}
                </div>
            )}
            <div className="mt-2 text-center text-[11px] text-cyan-200/80">
                <span>Estimated render cost: {Number(estimatedCredits || 0)} credits</span>
                {remainingCredits != null && (
                    <>
                        <span className="mx-2">•</span>
                        <span>Remaining after this render: {Math.max(0, Number(remainingCredits || 0) - Number(estimatedCredits || 0))}</span>
                    </>
                )}
            </div>
            <div className="text-center mt-2 text-xs text-gray-500">
                <span>Draft Mode</span>
                <span className="mx-2">•</span>
                <span>{selectedModel.label}</span>
                <span className="mx-2">•</span>
                <span>{ratio}</span>
                <span className="mx-2">•</span>
                <span>{targetLength}s</span>
                <span className="mx-2">•</span>
                <span>{stitchTransition}</span>
                <span className="mx-2">•</span>
                <span>{selectedIntentLabel}</span>
                <span className="mx-2">•</span>
                <span>studio voice</span>
            </div>
        </div>
    );
};

export default BottomBar;
