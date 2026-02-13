export const estimateGenerationCredits = ({
  durationSeconds = 8,
  model = '',
  resolution = '720p',
  ratio = '16:9',
}) => {
  const seconds = Math.max(4, Math.min(30, Number(durationSeconds || 8)));
  const modelValue = String(model || '').trim();
  const resolutionValue = String(resolution || '720p').trim().toLowerCase();
  const ratioValue = String(ratio || '16:9').trim();

  const modelMultiplier = modelValue === 'veo-3.1-generate-001' ? 1.65 : 1;
  const resolutionMultiplier = resolutionValue === '1080p' ? 1.4 : 1;
  const ratioMultiplier = ratioValue === '9:16' ? 1.05 : 1;
  const basePerSecond = 10;

  return Math.max(
    1,
    Math.ceil(seconds * basePerSecond * modelMultiplier * resolutionMultiplier * ratioMultiplier)
  );
};
