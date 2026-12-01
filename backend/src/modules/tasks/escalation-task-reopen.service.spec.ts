import { EscalationTaskService } from './escalation-task.service.js';

/**
 * Brain History undo of a task (WS-M): `reopenTaskById({ source: 'undo' })` and
 * `completeTaskById({ source: 'undo' })` write the row back without the completion listeners.
 */
function makeDb(
  selectRows: unknown[],
  updateReturning: unknown[] = [{ id: 'task-1' }],
) {
  const selectChain: any = {
    from: jest.fn(() => selectChain),
    where: jest.fn(() => selectChain),
    limit: jest.fn(() => Promise.resolve(selectRows)),
  };
  const returning = jest.fn(() => Promise.resolve(updateReturning));
  const where = jest.fn(() => ({ returning }));
  const set = jest.fn((_patch: Record<string, unknown>) => ({ where }));
  const values = jest.fn(() => Promise.resolve([]));
  return {
    db: {
      select: jest.fn(() => selectChain),
      update: jest.fn(() => ({ set })),
      insert: jest.fn(() => ({ values })),
    },
    set,
    values,
  };
}

function makeService(db: unknown) {
  const svc = new EscalationTaskService(
    { db } as any,
    { emitToOrganization: jest.fn() } as any,
    {} as any,
    {} as any,
    {} as any,
  );
  const s = svc as unknown as Record<string, jest.Mock>;
  s.invalidateSummaryCache = jest.fn();
  s.materializeNextOccurrence = jest.fn();
  s.closeChildHelpSlips = jest.fn();
  return { svc, s };
}

const doneTask = {
  id: 'task-1',
  organizationId: 'org-1',
  leadId: 'lead-1',
  conversationId: 'conv-1',
  status: 'done',
  taskType: 'escalation_follow_up',
  source: null,
  completedAt: new Date('2026-11-03T05:00:00.000Z'),
  completedReason: 'agent_completed',
  proof: { kind: 'number', value: '1' },
  metadata: {
    category: 'Follow-up',
    completedById: 'agent-1',
    completionRemark: 'Called',
  },
};

describe('EscalationTaskService.reopenTaskById (source undo)', () => {
  it('puts the task back to todo, drops completion metadata and writes an undo timeline row', async () => {
    const { db, set, values } = makeDb([doneTask]);
    const { svc, s } = makeService(db);

    const res = await svc.reopenTaskById('org-1', 'owner-1', 'task-1', {
      source: 'undo',
    });

    expect(res).toEqual({
      ok: true,
      previous: {
        completedAt: '2026-11-03T05:00:00.000Z',
        completedReason: 'agent_completed',
      },
    });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'todo',
        completedAt: null,
        completedReason: null,
        proof: null,
        metadata: expect.objectContaining({
          category: 'Follow-up',
          reopenedByUndo: expect.objectContaining({
            byUserId: 'owner-1',
            completedAt: '2026-11-03T05:00:00.000Z',
            completedReason: 'agent_completed',
            completedById: 'agent-1',
          }),
        }),
      }),
    );
    const written = set.mock.calls[0][0] as unknown as {
      metadata: Record<string, unknown>;
    };
    expect(written.metadata).not.toHaveProperty('completedById');
    expect(written.metadata).not.toHaveProperty('completionRemark');
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'undo',
        leadId: 'lead-1',
        performedById: 'owner-1',
        metadata: expect.objectContaining({
          undo: 'task_done',
          taskId: 'task-1',
        }),
      }),
    );
    // Completion listeners stay quiet; the board refreshes.
    expect(s.materializeNextOccurrence).not.toHaveBeenCalled();
    expect(s.closeChildHelpSlips).not.toHaveBeenCalled();
    expect(s.invalidateSummaryCache).toHaveBeenCalledWith('org-1');
  });

  it('is idempotent: an open task or a lost status race writes nothing', async () => {
    const open = makeDb([{ ...doneTask, status: 'todo' }]);
    const a = makeService(open.db);
    await expect(
      a.svc.reopenTaskById('org-1', 'owner-1', 'task-1', { source: 'undo' }),
    ).resolves.toEqual({
      ok: true,
      alreadyOpen: true,
    });
    expect(open.db.update).not.toHaveBeenCalled();

    const raced = makeDb([doneTask], []);
    const b = makeService(raced.db);
    await expect(
      b.svc.reopenTaskById('org-1', 'owner-1', 'task-1', { source: 'undo' }),
    ).resolves.toEqual({
      ok: true,
      alreadyOpen: true,
    });
    expect(raced.values).not.toHaveBeenCalled();
  });

  it('throws for a missing task', async () => {
    const { db } = makeDb([]);
    const { svc } = makeService(db);
    await expect(
      svc.reopenTaskById('org-1', 'owner-1', 'nope', { source: 'undo' }),
    ).rejects.toThrow('Task not found');
  });
});

describe('EscalationTaskService.completeTaskById (source undo)', () => {
  it('closes a reopened task again with its old reason, without proof or listeners', async () => {
    const reopened = {
      ...doneTask,
      status: 'todo',
      completedAt: null,
      completedReason: null,
      proof: null,
      metadata: {
        category: 'Follow-up',
        reopenedByUndo: {
          byUserId: 'owner-1',
          completedReason: 'agent_completed',
          completedById: 'agent-1',
        },
      },
    };
    const { db, set, values } = makeDb([reopened]);
    const { svc, s } = makeService(db);

    const res = await svc.completeTaskById(
      'org-1',
      'owner-1',
      'owner',
      'task-1',
      { source: 'undo' },
    );

    expect(res).toEqual({ ok: true, reason: 'agent_completed' });
    const written = set.mock.calls[0][0] as unknown as {
      status: string;
      metadata: Record<string, unknown>;
    };
    expect(written.status).toBe('done');
    expect(written.metadata).not.toHaveProperty('reopenedByUndo');
    expect(written.metadata.completedById).toBe('owner-1');
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'undo',
        metadata: expect.objectContaining({
          undo: 'task_reopen',
          taskId: 'task-1',
        }),
      }),
    );
    expect(s.materializeNextOccurrence).not.toHaveBeenCalled();
    expect(s.closeChildHelpSlips).not.toHaveBeenCalled();
  });
});
