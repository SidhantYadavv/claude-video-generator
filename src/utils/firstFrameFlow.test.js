import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canProceedWithFirstFrame,
  isSimpleAffirmative,
  resolveFirstFrameDecisionIntent,
  resolveFirstFrameVariantIntent,
  resolveNextApprovalStatus,
  shouldBlockRenderPendingApproval,
  shouldRouteToFirstFrameGeneration,
} from './firstFrameFlow.js';

test('routes to first-frame generation when user explicitly asks for a first frame', () => {
  const result = shouldRouteToFirstFrameGeneration({
    value: 'Please generate first frame with nano banana before video.',
    hasReference: false,
  });
  assert.equal(result, true);
});

test('routes to first-frame generation for short affirmative reply', () => {
  const result = shouldRouteToFirstFrameGeneration({
    value: 'yes first frame generation',
    hasReference: false,
  });
  assert.equal(result, true);
});

test('routes to first-frame generation for simple affirmative when confirmation is expected', () => {
  const result = shouldRouteToFirstFrameGeneration({
    value: 'continue',
    hasReference: false,
    awaitingFirstFrameConfirmation: true,
  });
  assert.equal(result, true);
});

test('does not route simple affirmative without first-frame confirmation context', () => {
  const result = shouldRouteToFirstFrameGeneration({
    value: 'continue',
    hasReference: false,
    awaitingFirstFrameConfirmation: false,
  });
  assert.equal(result, false);
});

test('matches simple affirmative intents', () => {
  assert.equal(isSimpleAffirmative('yes'), true);
  assert.equal(isSimpleAffirmative('go ahead'), true);
  assert.equal(isSimpleAffirmative('skip first frame'), false);
});

test('does not route to first-frame generation for approve command', () => {
  const result = shouldRouteToFirstFrameGeneration({
    value: 'Approve this first frame and continue.',
    hasReference: true,
  });
  assert.equal(result, false);
});

test('blocks rendering while first-frame approval is pending and no decision was given', () => {
  const result = shouldBlockRenderPendingApproval({
    approvalStatus: 'pending',
    approvalExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    decision: 'unknown',
  });
  assert.equal(result, true);
});

test('allows rendering after explicit approval while still pending window', () => {
  const result = shouldBlockRenderPendingApproval({
    approvalStatus: 'pending',
    approvalExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    decision: 'approve',
  });
  assert.equal(result, false);
});

test('keeps render blocked after timeout when no approval was provided', () => {
  const result = shouldBlockRenderPendingApproval({
    approvalStatus: 'pending',
    approvalExpiresAt: new Date(Date.now() - 1_000).toISOString(),
    decision: 'unknown',
  });
  assert.equal(result, true);
});

test('supports skip intent and marks state as skipped', () => {
  assert.equal(resolveFirstFrameDecisionIntent('Skip first frame and render now.'), 'skip');
  assert.equal(
    canProceedWithFirstFrame({
      approvalStatus: 'pending',
      approvalExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      decision: 'skip',
    }),
    false
  );
  assert.equal(
    resolveNextApprovalStatus({
      currentStatus: 'pending',
      decision: 'skip',
      approvalExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
    'skipped'
  );
});

test('detects explicit winner selection for A/B first frames', () => {
  assert.equal(resolveFirstFrameVariantIntent('Use frame A and render now.'), 'A');
  assert.equal(resolveFirstFrameVariantIntent('Let us go with variant B.'), 'B');
  assert.equal(resolveFirstFrameVariantIntent('Approve it'), '');
});
