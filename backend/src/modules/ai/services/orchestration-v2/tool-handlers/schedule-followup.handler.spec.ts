import { executeScheduleFollowup } from './schedule-followup.handler.js';

describe('executeScheduleFollowup', () => {
  function buildDeps(createResult: any = { id: 'fu-1' }) {
    const createAiInitiatedFollowup = jest.fn().mockResolvedValue(createResult);
    return { deps: { followups: { createAiInitiatedFollowup } }, createAiInitiatedFollowup };
  }

  const ctx = { organizationId: 'org-1', leadId: 'lead-1', conversationId: 'conv-1' };

  it('rejects a missing/blank whenText', async () => {
    const { deps } = buildDeps();
    const result = await executeScheduleFollowup(
      deps,
      ctx,
      JSON.stringify({ reason: 'customer asked' }),
    );
    expect(result).toEqual({ success: false, error: expect.stringContaining('whenText') });
  });

  it('rejects a missing/blank reason', async () => {
    const { deps } = buildDeps();
    const result = await executeScheduleFollowup(
      deps,
      ctx,
      JSON.stringify({ whenText: 'kal' }),
    );
    expect(result).toEqual({ success: false, error: expect.stringContaining('reason') });
  });

  it('resolves "kal" to +1 day and schedules via createAiInitiatedFollowup', async () => {
    const { deps, createAiInitiatedFollowup } = buildDeps();
    const result = await executeScheduleFollowup(
      deps,
      ctx,
      JSON.stringify({ whenText: 'kal batata hu', reason: 'Customer wants to confirm tomorrow' }),
    );

    expect(result.success).toBe(true);
    expect(createAiInitiatedFollowup).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        subject: 'Customer-requested follow-up',
        aiRationale: 'Customer wants to confirm tomorrow',
        plannedMessage: null,
      }),
    );
    const dueAt = createAiInitiatedFollowup.mock.calls[0][0].dueAt as Date;
    const approx = new Date();
    approx.setDate(approx.getDate() + 1);
    expect(Math.abs(dueAt.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
  });

  it('reports failure when createAiInitiatedFollowup returns null (won/lost or followups disabled)', async () => {
    const { deps } = buildDeps(null);
    const result = await executeScheduleFollowup(
      deps,
      ctx,
      JSON.stringify({ whenText: 'tomorrow', reason: 'customer asked' }),
    );
    expect(result).toEqual({
      success: false,
      error: expect.stringContaining('won/lost'),
    });
  });

  it('treats missing toolArgumentsJson as malformed rather than throwing', async () => {
    const { deps } = buildDeps();
    const result = await executeScheduleFollowup(deps, ctx, undefined);
    expect(result.success).toBe(false);
  });
});
