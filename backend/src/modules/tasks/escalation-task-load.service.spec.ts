import { EscalationTaskService } from './escalation-task.service.js';

/**
 * Audit R8 fix (prod 2026-11-11: agents at 81 / 69 / 41 of a cap of 40). Silent-lead and status-reply
 * tasks are automatic sales tasks the cap counts, but they were created without the cap check, so the
 * cap never moved them. Every such path now goes through applyTaskLoad (TaskLoadService.decide).
 */
function insertCapture() {
  const values: any[] = [];
  const insert = jest.fn(() => ({
    values: jest.fn((v: any) => {
      values.push(v);
      return { returning: jest.fn(async () => [{ id: 'task-1', ...v }]) };
    }),
  }));
  return { insert, values };
}

function makeService(db: any, taskLoad: any) {
  const svc = new EscalationTaskService(
    { db } as any,
    {} as any,
    {} as any,
    { pickNextEscalationAgent: jest.fn(async () => null) } as any,
    {} as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    taskLoad,
  );
  const s = svc as any;
  s.isWonOrLost = jest.fn(async () => false);
  s.skipForVendorOrStopLabel = jest.fn(async () => false);
  s.findOpenTasksAcrossTypes = jest.fn(async () => []);
  s.hasOpenOwnerTaskForLead = jest.fn(async () => false);
  s.hasOpenTask = jest.fn(async () => false);
  s.isOrgOwner = jest.fn(async () => false);
  s.taskLeadLabel = jest.fn(async () => 'Sharma');
  s.logTaskActivity = jest.fn(async () => undefined);
  s.notifyLeadAssigned = jest.fn(async () => undefined);
  s.generateAndAttachBrief = jest.fn(async () => undefined);
  s.emitTaskUpdated = jest.fn();
  return svc;
}

const silent = {
  organizationId: 'org',
  leadId: 'lead-1',
  conversationId: 'conv-1',
  assignedUserId: 'shifa',
  leadName: 'Sharma',
  kind: 'went_silent' as const,
  source: 'silent_lead',
  priority: 'high' as const,
  silentSince: new Date('2026-11-11T04:00:00.000Z'),
  silentMinutes: 90,
};

describe('EscalationTaskService: daily cap on every automatic sales task (audit R8)', () => {
  it('silent-lead task for a full owner goes to the overflow agent; the timeline notes it', async () => {
    const { insert, values } = insertCapture();
    const taskLoad = {
      decide: jest.fn(async () => ({
        userId: 'priyanka',
        overflowFrom: 'shifa',
      })),
      noteOverflow: jest.fn(async () => undefined),
      noteFallback: jest.fn(async () => undefined),
    };
    const svc = makeService({ insert }, taskLoad);
    expect(await svc.onLeadSilent(silent)).toBe(true);
    expect(taskLoad.decide).toHaveBeenCalledWith('org', 'shifa', {
      leadId: 'lead-1',
    });
    expect(values[0].assignedToId).toBe('priyanka');
    expect(values[0].metadata.previousOwnerId).toBe('shifa');
    expect(taskLoad.noteOverflow).toHaveBeenCalledWith({
      organizationId: 'org',
      leadId: 'lead-1',
      fromUserId: 'shifa',
      toUserId: 'priyanka',
    });
  });

  it('silent-lead task under the cap stays with the owner', async () => {
    const { insert, values } = insertCapture();
    const taskLoad = {
      decide: jest.fn(async () => ({ userId: 'shifa' })),
      noteOverflow: jest.fn(),
      noteFallback: jest.fn(),
    };
    const svc = makeService({ insert }, taskLoad);
    await svc.onLeadSilent(silent);
    expect(values[0].assignedToId).toBe('shifa');
    expect(taskLoad.noteOverflow).not.toHaveBeenCalled();
  });

  it('status-reply task for a full owner overflows too', async () => {
    const { insert, values } = insertCapture();
    const select = jest.fn(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ name: 'Sharma', assignedToId: 'shifa' }],
        }),
      }),
    }));
    const taskLoad = {
      decide: jest.fn(async () => ({
        userId: 'iliyas',
        overflowFrom: 'shifa',
      })),
      noteOverflow: jest.fn(async () => undefined),
      noteFallback: jest.fn(async () => undefined),
    };
    const svc = makeService({ insert, select }, taskLoad);
    const out = await svc.onStatusReplyInterest({
      organizationId: 'org',
      leadId: 'lead-1',
      conversationId: 'conv-1',
      intent: 'price',
      replyText: 'rate?',
      statusLabel: null,
    });
    expect(out).toBe('created');
    expect(taskLoad.decide).toHaveBeenCalledWith('org', 'shifa', {
      leadId: 'lead-1',
    });
    expect(values[0].assignedToId).toBe('iliyas');
  });
});
