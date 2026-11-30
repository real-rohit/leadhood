import { AssistantUndoService } from './assistant-undo.service';
import { LeadsService } from '../leads/leads.service';
import { EscalationTaskService } from '../tasks/escalation-task.service';
import { FollowupsService } from '../followups/followups.service';

const actor = { organizationId: 'org-1', userId: 'owner-1', role: 'owner' };

/** Chainable stand-in: select().from().where().limit() → rows; update().set().where() / delete().where() / insert().values(). */
function makeDb(selectRows: unknown[][]) {
  const selects = [...selectRows];
  const chain: any = {
    from: jest.fn(() => chain),
    where: jest.fn(() => chain),
    limit: jest.fn(() => Promise.resolve(selects.shift() ?? [])),
  };
  const set = jest.fn(() => ({ where: jest.fn(() => Promise.resolve([])) }));
  const values = jest.fn(() => Promise.resolve([]));
  const db: any = {
    select: jest.fn(() => chain),
    update: jest.fn(() => ({ set })),
    delete: jest.fn(() => ({ where: jest.fn(() => Promise.resolve([])) })),
    insert: jest.fn(() => ({ values })),
  };
  db.transaction = jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn(db),
  );
  return { db, set, values };
}

function make(
  selectRows: unknown[][],
  services: Partial<Record<string, unknown>> = {},
) {
  const { db, set, values } = makeDb(selectRows);
  const moduleRef = {
    get: jest.fn((type: unknown) => {
      if (type === LeadsService) return services.leads;
      if (type === EscalationTaskService) return services.tasks;
      if (type === FollowupsService) return services.followups;
      throw new Error('unknown service');
    }),
  };
  const svc = new AssistantUndoService({ db } as never, moduleRef as never);
  return { svc, db, set, values, moduleRef };
}

describe('AssistantUndoService.revertStage', () => {
  it('reverts through LeadsService.update with source undo and no routing re-run', async () => {
    const update = jest.fn().mockResolvedValue({});
    const { svc } = make([[{ stageId: 'qualified' }]], { leads: { update } });

    const res = await svc.revertStage(actor, {
      leadId: 'lead-1',
      fromStageId: 'new',
      toStageId: 'qualified',
      activityId: 'act-9',
    });

    expect(res).toEqual({
      ok: true,
      before: { stageId: 'qualified' },
      after: { stageId: 'new' },
    });
    expect(update).toHaveBeenCalledWith(
      'org-1',
      'owner-1',
      'lead-1',
      { stageId: 'new' },
      { userId: 'owner-1', role: 'owner' },
      {
        source: 'undo',
        stageChangeMetadata: {
          via: 'assistant_undo',
          undoOfActivityId: 'act-9',
        },
      },
    );
  });

  it('is idempotent: already back on the previous stage writes nothing', async () => {
    const update = jest.fn();
    const { svc } = make([[{ stageId: 'new' }]], { leads: { update } });
    await expect(
      svc.revertStage(actor, {
        leadId: 'lead-1',
        fromStageId: 'new',
        toStageId: 'qualified',
      }),
    ).resolves.toEqual({
      ok: true,
      already: true,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses when the lead moved again since, has no previous stage, or is gone', async () => {
    const update = jest.fn();
    const moved = make([[{ stageId: 'visit' }]], { leads: { update } });
    await expect(
      moved.svc.revertStage(actor, {
        leadId: 'lead-1',
        fromStageId: 'new',
        toStageId: 'qualified',
      }),
    ).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.stageMovedSince',
    });
    const noPrev = make([[{ stageId: 'qualified' }]], { leads: { update } });
    await expect(
      noPrev.svc.revertStage(actor, { leadId: 'lead-1', fromStageId: null }),
    ).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.noPrevious',
    });
    const gone = make([[]], { leads: { update } });
    await expect(
      gone.svc.revertStage(actor, { leadId: 'lead-1', fromStageId: 'new' }),
    ).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.notFound',
    });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('AssistantUndoService.reopenTask', () => {
  it('reopens through EscalationTaskService.reopenTaskById with source undo', async () => {
    const reopenTaskById = jest
      .fn()
      .mockResolvedValue({
        ok: true,
        previous: {
          completedAt: '2026-11-03T05:00:00.000Z',
          completedReason: 'agent_completed',
        },
      });
    const { svc } = make([], { tasks: { reopenTaskById } });
    const res = await svc.reopenTask(actor, 'task-1');
    expect(reopenTaskById).toHaveBeenCalledWith('org-1', 'owner-1', 'task-1', {
      source: 'undo',
    });
    expect(res).toEqual({
      ok: true,
      before: {
        status: 'done',
        completedAt: '2026-11-03T05:00:00.000Z',
        completedReason: 'agent_completed',
      },
      after: { status: 'todo' },
    });
  });

  it('maps an already-open task and a missing task', async () => {
    const open = make([], {
      tasks: {
        reopenTaskById: jest
          .fn()
          .mockResolvedValue({ ok: true, alreadyOpen: true }),
      },
    });
    await expect(open.svc.reopenTask(actor, 'task-1')).resolves.toEqual({
      ok: true,
      already: true,
    });
    const missing = make([], {
      tasks: {
        reopenTaskById: jest
          .fn()
          .mockRejectedValue(new Error('Task not found')),
      },
    });
    await expect(missing.svc.reopenTask(actor, 'task-1')).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.notFound',
    });
  });
});

describe('AssistantUndoService.cancelFollowup', () => {
  it('cancels a scheduled follow-up and reports the old state', async () => {
    const deleteFollowup = jest.fn().mockResolvedValue({ success: true });
    const due = new Date('2026-11-04T04:30:00.000Z');
    const { svc } = make(
      [[{ status: 'scheduled', leadId: 'lead-1', dueAt: due }]],
      { followups: { deleteFollowup } },
    );
    await expect(svc.cancelFollowup(actor, 'fu-1')).resolves.toEqual({
      ok: true,
      before: { status: 'scheduled', dueAt: due.toISOString() },
      after: { status: 'cancelled' },
    });
    expect(deleteFollowup).toHaveBeenCalledWith('org-1', 'fu-1', {
      userId: 'owner-1',
      role: 'owner',
    });
  });

  it('leaves sent follow-ups alone and repeats quietly on a cancelled one', async () => {
    const deleteFollowup = jest.fn();
    const sent = make([[{ status: 'sent', leadId: 'lead-1', dueAt: null }]], {
      followups: { deleteFollowup },
    });
    await expect(sent.svc.cancelFollowup(actor, 'fu-1')).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.alreadySent',
    });
    const cancelled = make(
      [[{ status: 'cancelled', leadId: 'lead-1', dueAt: null }]],
      { followups: { deleteFollowup } },
    );
    await expect(cancelled.svc.cancelFollowup(actor, 'fu-1')).resolves.toEqual({
      ok: true,
      already: true,
    });
    const gone = make([[]], { followups: { deleteFollowup } });
    await expect(gone.svc.cancelFollowup(actor, 'fu-1')).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.notFound',
    });
    expect(deleteFollowup).not.toHaveBeenCalled();
  });
});

describe('AssistantUndoService.deleteNote', () => {
  it('deletes the note, keeps its content in before and writes an undo timeline row', async () => {
    const { svc, db, values } = make([
      [
        {
          id: 'note-1',
          leadId: 'lead-1',
          content: 'Wants Statuario',
          createdById: 'agent-1',
        },
      ],
    ]);
    await expect(svc.deleteNote(actor, 'note-1')).resolves.toEqual({
      ok: true,
      before: { leadId: 'lead-1', content: 'Wants Statuario' },
      after: null,
    });
    expect(db.delete).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'undo',
        leadId: 'lead-1',
        performedById: 'owner-1',
        metadata: {
          undo: 'note_added',
          noteId: 'note-1',
          createdById: 'agent-1',
        },
      }),
    );
  });

  it('is idempotent when the note is already gone', async () => {
    const { svc, db } = make([[]]);
    await expect(svc.deleteNote(actor, 'note-1')).resolves.toEqual({
      ok: true,
      already: true,
    });
    expect(db.delete).not.toHaveBeenCalled();
  });
});

describe('AssistantUndoService.undoMemoryChange', () => {
  const live = {
    id: 'm1',
    text: 'Calls after 11',
    kind: 'habit',
    pinned: false,
    deletedAt: null,
  };
  const deleted = { ...live, deletedAt: new Date('2026-11-03T05:00:00.000Z') };

  it('soft-deletes an added item and restores a deleted one', async () => {
    const added = make([[live]]);
    await expect(
      added.svc.undoMemoryChange(actor, {
        kind: 'memory_added',
        memoryId: 'm1',
      }),
    ).resolves.toEqual({
      ok: true,
      before: { text: 'Calls after 11', kind: 'habit' },
      after: null,
    });
    expect(added.set).toHaveBeenCalledWith(
      expect.objectContaining({
        deletedBy: 'owner-1',
        deletedAt: expect.any(Date),
      }),
    );

    const restored = make([[deleted]]);
    await expect(
      restored.svc.undoMemoryChange(actor, {
        kind: 'memory_deleted',
        memoryId: 'm1',
      }),
    ).resolves.toEqual({
      ok: true,
      before: null,
      after: { text: 'Calls after 11', kind: 'habit' },
    });
    expect(restored.set).toHaveBeenCalledWith(
      expect.objectContaining({ deletedAt: null, deletedBy: null }),
    );
  });

  it('repeats quietly when the state is already reverted', async () => {
    const a = make([[deleted]]);
    await expect(
      a.svc.undoMemoryChange(actor, { kind: 'memory_added', memoryId: 'm1' }),
    ).resolves.toEqual({ ok: true, already: true });
    const b = make([[live]]);
    await expect(
      b.svc.undoMemoryChange(actor, { kind: 'memory_deleted', memoryId: 'm1' }),
    ).resolves.toEqual({ ok: true, already: true });
    expect(a.set).not.toHaveBeenCalled();
    expect(b.set).not.toHaveBeenCalled();
  });

  it('puts an edit back to before and refuses without a previous value', async () => {
    const edited = make([[live]]);
    await expect(
      edited.svc.undoMemoryChange(actor, {
        kind: 'memory_edited',
        memoryId: 'm1',
        before: { text: 'Calls after 10', pinned: true },
      }),
    ).resolves.toEqual({
      ok: true,
      before: { text: 'Calls after 11', kind: 'habit', pinned: false },
      after: { text: 'Calls after 10', kind: 'habit', pinned: true },
    });
    expect(edited.set).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Calls after 10', pinned: true }),
    );

    const same = make([[live]]);
    await expect(
      same.svc.undoMemoryChange(actor, {
        kind: 'memory_edited',
        memoryId: 'm1',
        before: { text: 'Calls after 11' },
      }),
    ).resolves.toEqual({ ok: true, already: true });

    const noBefore = make([[live]]);
    await expect(
      noBefore.svc.undoMemoryChange(actor, {
        kind: 'memory_edited',
        memoryId: 'm1',
      }),
    ).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.noPrevious',
    });
    const gone = make([[]]);
    await expect(
      gone.svc.undoMemoryChange(actor, {
        kind: 'memory_edited',
        memoryId: 'm1',
        before: { text: 'x' },
      }),
    ).resolves.toEqual({
      ok: false,
      reason: 'assistant.brain.undo.notFound',
    });
  });
});
