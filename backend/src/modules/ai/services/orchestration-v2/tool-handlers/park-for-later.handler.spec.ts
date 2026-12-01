import { executeParkForLater } from './park-for-later.handler.js';

describe('executeParkForLater', () => {
  function buildDeps(dispatchActionsImpl?: jest.Mock) {
    return {
      dispatcher: {
        dispatchActions: dispatchActionsImpl ?? jest.fn().mockResolvedValue(undefined),
      },
    };
  }

  const ctx = { organizationId: 'org-1', leadId: 'lead-1' };

  it('dispatches a CAPTURE_OUTCOME action with the parsed reason/resumeAt', async () => {
    const dispatchActions = jest.fn().mockResolvedValue(undefined);
    const deps = buildDeps(dispatchActions);

    await executeParkForLater(
      deps,
      ctx,
      JSON.stringify({ reason: 'budget next quarter', resumeAt: '2026-12-01' }),
      {},
    );

    expect(dispatchActions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          type: 'CAPTURE_OUTCOME',
          payload: { outcome: 'future', resumeAt: '2026-12-01', reason: 'budget next quarter' },
        }),
      ],
      {
        organizationId: 'org-1',
        leadId: 'lead-1',
      },
    );
  });

  it('defaults reason to "Customer deferred purchase" when missing/blank', async () => {
    const dispatchActions = jest.fn().mockResolvedValue(undefined);
    const deps = buildDeps(dispatchActions);
    await executeParkForLater(deps, ctx, JSON.stringify({ reason: '   ' }), {});
    expect(dispatchActions.mock.calls[0][0][0].payload.reason).toBe('Customer deferred purchase');
  });

  it('mutates leadState in place: sets nurturing mode and park metadata', async () => {
    const deps = buildDeps();
    const leadState: any = { runtimeContext: {} };

    await executeParkForLater(deps, ctx, JSON.stringify({ reason: 'r', resumeAt: '2026-11-01' }), leadState);

    expect(leadState.runtimeContext.parkedForLater).toBe(true);
    expect(leadState.runtimeContext.nurtureParkReason).toBe('r');
    expect(leadState.runtimeContext.parkedUntilHint).toBe('2026-11-01');
    expect(typeof leadState.runtimeContext.parkedAt).toBe('string');
  });

  it('creates runtimeContext when leadState has none', async () => {
    const deps = buildDeps();
    const leadState: any = {};
    await executeParkForLater(deps, ctx, '{}', leadState);
    expect(leadState.runtimeContext).toBeDefined();
    expect(leadState.runtimeContext.parkedForLater).toBe(true);
  });

  it('does not touch leadState when it is null/undefined (matches the original `if (leadState)` guard)', async () => {
    const deps = buildDeps();
    await expect(executeParkForLater(deps, ctx, '{}', null)).resolves.toEqual({
      success: true,
      message:
        'Lead PARKED for later. Goals cleared. Confirm follow-up timing; do not continue qualification/closing questions.',
    });
  });

  it('omits parkedUntilHint when resumeAt was not provided', async () => {
    const deps = buildDeps();
    const leadState: any = {};
    await executeParkForLater(deps, ctx, JSON.stringify({ reason: 'r' }), leadState);
    expect('parkedUntilHint' in leadState.runtimeContext).toBe(false);
  });

  it('returns a failure result (not a throw) when the dispatcher rejects', async () => {
    const deps = buildDeps(jest.fn().mockRejectedValue(new Error('dispatch failed')));
    const result = await executeParkForLater(deps, ctx, '{}', {});
    expect(result).toEqual({ success: false, error: 'dispatch failed' });
  });

  it('returns a failure result when the arguments JSON is malformed', async () => {
    const deps = buildDeps();
    const result = await executeParkForLater(deps, ctx, '{not json', {});
    expect(result.success).toBe(false);
  });

  it('falls back to a default error message when the rejection has no message', async () => {
    const deps = buildDeps(jest.fn().mockRejectedValue({}));
    const result = await executeParkForLater(deps, ctx, '{}', {});
    expect(result).toEqual({ success: false, error: 'park_for_later failed' });
  });
});
