const GENERATE_WITH_FRAME_PATTERN = /\b(generate|generation|create|make|regenerate|show|preview)\b[\s\w]{0,36}\b(first[-\s]?frame|reference image|seed image)\b/i;
const EXPLICIT_NANO_PATTERN = /\bnano\s*banana\b.*\b(generate|create|make|regenerate|show|preview|first[-\s]?frame|image)\b/i;
const QUICK_CHIP_PATTERN = /\buse\s+nano\s*banana\b.*\bfirst[-\s]?frame\b/i;
const YES_FIRST_FRAME_PATTERN = /\b(yes|yep|yeah|sure|ok|okay)\b[\s,:-]{0,16}(?:please\s+)?(?:do\s+)?(?:the\s+)?(?:first[-\s]?frame|frame generation|first frame generation)\b/i;
const SKIP_PATTERN = /\b(skip first frame|without first frame|skip reference|no first frame|skip first[-\s]?frame)\b/i;
const REGENERATE_PATTERN = /\b(regenerate first frame|new first frame|another first frame|retry first frame)\b/i;
const APPROVE_PATTERN = /\b(approve|use this first frame|use first frame|use frame [ab]|yes use|looks good)\b/i;
const REJECT_PATTERN = /\b(reject|reject both|no use|do not use|dont use|not this one)\b/i;
const VARIANT_A_PATTERN = /\b(frame|variant)\s*a\b|\buse\s*a\b/i;
const VARIANT_B_PATTERN = /\b(frame|variant)\s*b\b|\buse\s*b\b/i;
const SIMPLE_AFFIRMATIVE_PATTERN = /^(yes|yep|yeah|sure|ok|okay|continue|go ahead|do it|sounds good|please do)$/i;

export const DEFAULT_FIRST_FRAME_APPROVAL_TIMEOUT_MS = 3 * 60 * 1000;

export const normalizeFirstFrameTimeoutMs = (
  value,
  fallbackMs = DEFAULT_FIRST_FRAME_APPROVAL_TIMEOUT_MS,
) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallbackMs;
  return Math.max(30 * 1000, Math.floor(parsed));
};

export const wantsFirstFrameGeneration = (value = '') => {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return false;
  if (YES_FIRST_FRAME_PATTERN.test(text)) return true;
  if (GENERATE_WITH_FRAME_PATTERN.test(text) || EXPLICIT_NANO_PATTERN.test(text)) return true;
  if (QUICK_CHIP_PATTERN.test(text)) return true;
  return false;
};

export const isSimpleAffirmative = (value = '') =>
  SIMPLE_AFFIRMATIVE_PATTERN.test(String(value || '').trim().toLowerCase());

export const resolveFirstFrameDecisionIntent = (value = '') => {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return 'unknown';
  if (SKIP_PATTERN.test(text)) return 'skip';
  if (REGENERATE_PATTERN.test(text)) return 'regenerate';
  if (APPROVE_PATTERN.test(text)) return 'approve';
  if (REJECT_PATTERN.test(text)) return 'reject';
  return 'unknown';
};

export const resolveFirstFrameVariantIntent = (value = '') => {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return '';
  if (VARIANT_A_PATTERN.test(text)) return 'A';
  if (VARIANT_B_PATTERN.test(text)) return 'B';
  return '';
};

export const isFirstFrameApprovalExpired = (approvalExpiresAt, nowMs = Date.now()) => {
  const expiresAt = new Date(approvalExpiresAt || '').getTime();
  if (!Number.isFinite(expiresAt)) return false;
  return nowMs >= expiresAt;
};

export const canProceedWithFirstFrame = ({
  approvalStatus = '',
  approvalExpiresAt = '',
  decision = 'approve',
  nowMs = Date.now(),
}) => {
  const normalizedDecision = String(decision || '').trim().toLowerCase();
  const normalizedStatus = String(approvalStatus || '').trim().toLowerCase();
  if (normalizedDecision !== 'approve') return false;
  if (!['pending', 'approved'].includes(normalizedStatus)) return false;
  if (isFirstFrameApprovalExpired(approvalExpiresAt, nowMs)) return false;
  return true;
};

export const shouldRouteToFirstFrameGeneration = ({
  value = '',
  hasReference = false,
  approvalStatus = '',
  approvalExpiresAt = '',
  awaitingFirstFrameConfirmation = false,
  nowMs = Date.now(),
}) => {
  const decision = resolveFirstFrameDecisionIntent(value);
  if (decision === 'regenerate') return true;
  if (decision !== 'unknown') return false;
  const status = String(approvalStatus || '').trim().toLowerCase();
  if (status === 'pending' && !isFirstFrameApprovalExpired(approvalExpiresAt, nowMs)) return false;
  if (!hasReference && awaitingFirstFrameConfirmation && isSimpleAffirmative(value)) return true;
  return wantsFirstFrameGeneration(value);
};

export const shouldBlockRenderPendingApproval = ({
  approvalStatus = '',
  approvalExpiresAt = '',
  decision = 'unknown',
  nowMs = Date.now(),
}) => {
  const status = String(approvalStatus || '').trim().toLowerCase();
  const normalizedDecision = String(decision || '').trim().toLowerCase();
  if (status !== 'pending') return false;
  if (normalizedDecision === 'regenerate') return false;
  if (normalizedDecision === 'skip') return false;
  if (isFirstFrameApprovalExpired(approvalExpiresAt, nowMs)) return true;
  if (normalizedDecision === 'approve') return false;
  return true;
};

export const resolveNextApprovalStatus = ({
  currentStatus = '',
  decision = 'unknown',
  approvalExpiresAt = '',
  nowMs = Date.now(),
}) => {
  const status = String(currentStatus || '').trim().toLowerCase();
  const normalizedDecision = String(decision || '').trim().toLowerCase();
  if (status && status !== 'pending') return status;
  if (isFirstFrameApprovalExpired(approvalExpiresAt, nowMs)) return 'expired';
  if (normalizedDecision === 'approve') return 'approved';
  if (normalizedDecision === 'reject') return 'rejected';
  if (normalizedDecision === 'skip') return 'skipped';
  return 'pending';
};
