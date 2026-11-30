import { executeScheduleTask } from './schedule-task.handler.js';

describe('executeScheduleTask', () => {
  function buildDeps(createResult: any = { id: 'task-1' }) {
    const createAiInitiatedTask = jest.fn().mockResolvedValue(createResult);
    return { deps: { tasks: { createAiInitiatedTask } }, createAiInitiatedTask };
  }

  const ctx = {
    organizationId: 'org-1',
    leadId: 'lead-1',
    conversationId: 'conv-1',
    assignedUserId: 'user-1',
  };

  it('rejects a missing/blank whenText', async () => {
    const { deps } = buildDeps();
    const result = await executeScheduleTask(
      deps,
      ctx,
      JSON.stringify({ title: 'Send quote' }),
    );
    expect(result).toEqual({ success: false, error: expect.stringContaining('whenText') });
  });

  it('rejects a missing/blank title', async () => {
    const { deps } = buildDeps();
    const result = await executeScheduleTask(
      deps,
      ctx,
      JSON.stringify({ whenText: 'Friday' }),
    );
    expect(result).toEqual({ success: false, error: expect.stringContaining('title') });
  });

  it('resolves "kal" to +1 day and creates via createAiInitiatedTask, assigned to the lead owner', async () => {
    const { deps, createAiInitiatedTask } = buildDeps();
    const result = await executeScheduleTask(
      deps,
      ctx,
      JSON.stringify({
        whenText: 'kal',
        title: 'Send quote for 500 units',
        description: 'Customer wants pricing for bulk order',
      }),
    );

    expect(result.success).toBe(true);
    expect(createAiInitiatedTask).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        assignedUserId: 'user-1',
        title: 'Send quote for 500 units',
        description: 'Customer wants pricing for bulk order',
      }),
    );
    const dueAt = createAiInitiatedTask.mock.calls[0][0].dueAt as Date;
    const approx = new Date();
    approx.setDate(approx.getDate() + 1);
    expect(Math.abs(dueAt.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
  });

  it('reports failure when createAiInitiatedTask returns null', async () => {
    const { deps } = buildDeps(null);
    const result = await executeScheduleTask(
      deps,
      ctx,
      JSON.stringify({ whenText: 'Friday', title: 'Call back' }),
    );
    expect(result).toEqual({ success: false, error: expect.stringContaining('Could not create') });
  });

  it('treats missing toolArgumentsJson as malformed rather than throwing', async () => {
    const { deps } = buildDeps();
    const result = await executeScheduleTask(deps, ctx, undefined);
    expect(result.success).toBe(false);
  });
});
