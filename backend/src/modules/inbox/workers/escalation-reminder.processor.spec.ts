import { DelayedError } from 'bullmq';
import { EscalationReminderProcessor } from './escalation-reminder.processor.js';
import {
  EscalationReminderService,
  STALE_REMINDER_JOB,
  TEAM_LATE_TAKEOVER_JOB,
  URGENT_REMINDER_JOB,
} from '../services/escalation-reminder.service.js';

const data = { organizationId: 'org', conversationId: 'conv', leadId: 'lead' };

function fakeJob(name: string) {
  return {
    name,
    data,
    updateData: jest.fn().mockResolvedValue(undefined),
    moveToDelayed: jest.fn().mockResolvedValue(undefined),
  } as any;
}

describe('EscalationReminderProcessor.process', () => {
  const processor = new EscalationReminderProcessor({} as any, {} as any, {} as any, {} as any);

  it('re-delays the same job (no remove + re-add) when the stale reminder should run again', async () => {
    const next = { data: { ...data, customSnoozeUntil: undefined }, delayMs: 48 * 3600_000 };
    jest.spyOn(processor as any, 'processStaleReminder').mockResolvedValue(next);
    const job = fakeJob(STALE_REMINDER_JOB);
    const before = Date.now();

    await expect(processor.process(job, 'token')).rejects.toBeInstanceOf(DelayedError);

    expect(job.updateData).toHaveBeenCalledWith(next.data);
    const [timestamp, token] = job.moveToDelayed.mock.calls[0];
    expect(token).toBe('token');
    expect(timestamp).toBeGreaterThanOrEqual(before + next.delayMs);
  });

  it('completes normally when nothing is left to remind', async () => {
    jest.spyOn(processor as any, 'processUrgentReminder').mockResolvedValue(null);
    const job = fakeJob(URGENT_REMINDER_JOB);

    await expect(processor.process(job, 'token')).resolves.toBeUndefined();
    expect(job.moveToDelayed).not.toHaveBeenCalled();
  });
});

describe('EscalationReminderService job removal', () => {
  function serviceWith(job: any) {
    const queue = {
      getJob: jest.fn().mockResolvedValue(job),
      add: jest.fn().mockResolvedValue(undefined),
    };
    return { service: new EscalationReminderService(queue as any), queue };
  }

  it('leaves a running reminder alone instead of throwing on its lock', async () => {
    const running = { isActive: jest.fn().mockResolvedValue(true), remove: jest.fn() };
    const { service } = serviceWith(running);

    await expect(service.cancelReminders('conv')).resolves.toBeUndefined();
    expect(running.remove).not.toHaveBeenCalled();
  });

  it('schedules the team-late takeover check on a handoff and on a customer message while paused', async () => {
    const { service, queue } = serviceWith(null);

    await service.onEscalationPaused(data, 30 * 60_000);
    await service.onCustomerMessageWhilePaused(data, 30 * 60_000);

    const takeoverAdds = queue.add.mock.calls.filter(([name]: any[]) => name === TEAM_LATE_TAKEOVER_JOB);
    expect(takeoverAdds).toHaveLength(2);
    expect(takeoverAdds[0][2]).toEqual(
      expect.objectContaining({ jobId: 'escalation-takeover-conv', delay: 60_000 }),
    );
  });

  it('still removes a waiting reminder before rescheduling', async () => {
    const waiting = {
      isActive: jest.fn().mockResolvedValue(false),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const { service, queue } = serviceWith(waiting);

    await service.onAgentCustomerFacingAction(data, 1000);
    expect(waiting.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith(
      STALE_REMINDER_JOB,
      data,
      expect.objectContaining({ jobId: 'escalation-stale-conv', delay: 1000 }),
    );
  });
});

describe('EscalationReminderProcessor team-late takeover actions', () => {
  /** Chainable fake drizzle: every call returns itself; awaiting it yields one row. Records sets. */
  function fakeDb() {
    const sets: any[] = [];
    const inserts: any[] = [];
    const chain: any = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === 'then') return (res: any) => res([{ id: 'row' }]);
        if (prop === 'set') return (v: any) => (sets.push(v), chain);
        if (prop === 'values') return (v: any) => (inserts.push(v), chain);
        return () => chain;
      },
    });
    return { db: { db: chain }, sets, inserts };
  }

  function setup(decision: any, over: Record<string, any> = {}) {
    const { db, sets, inserts } = fakeDb();
    const inbox = {
      resumeAi: jest.fn().mockResolvedValue({}),
      sendAgentEscalationReminder: jest.fn().mockResolvedValue(undefined),
    };
    const tasks = { onTeamLateNeedsHuman: jest.fn().mockResolvedValue({ created: true, taskId: 't' }) };
    const processor = new EscalationReminderProcessor(db as any, inbox as any, {} as any, tasks as any);
    jest.spyOn(processor as any, 'loadTeamLateTakeover').mockResolvedValue({
      decision,
      policy: { teamLateTakeoverNewMessageMinutes: 30 },
      tz: 'Asia/Kolkata',
      pausedAt: null,
      conv: { aiStatus: 'paused_by_system', aiPauseReason: 'imported_historical', assignedUserId: 'agent' },
      lead: { name: 'Stone eXpert lead', assignedUserId: 'agent' },
      customerMsg: { content: 'Hii', metadata: { providerInstanceId: 'chotu-ji-2' }, createdAt: new Date() },
      instanceId: 'chotu-ji-2',
      instanceMode: 'active',
      ...over,
    });
    return { processor, inbox, tasks, sets, inserts };
  }

  const run = (p: any) => p.processTeamLateTakeover(data);

  it('active number: resumes the AI (normal resume), keeps it on, renotifies', async () => {
    const { processor, inbox, sets } = setup({ action: 'take_over', reason: 'customer_waiting_30m', send: 'resume' });
    await run(processor);
    expect(inbox.resumeAi).toHaveBeenCalledWith('org', 'system', 'conv', expect.objectContaining({ allowPassive: false, replayLastMessage: true }));
    expect(sets.some((s) => s.aiStatus === 'paused_by_system')).toBe(false);
    expect(inbox.sendAgentEscalationReminder).toHaveBeenCalled();
  });

  it('passive number in backup mode: sends from that number, then the chat goes back to waiting', async () => {
    const { processor, inbox, sets, tasks } = setup(
      { action: 'take_over', reason: 'customer_waiting_30m', send: 'passive_once' },
      { instanceMode: 'passive' },
    );
    await run(processor);
    expect(inbox.resumeAi).toHaveBeenCalledWith('org', 'system', 'conv', expect.objectContaining({ allowPassive: true }));
    expect(sets).toEqual(expect.arrayContaining([expect.objectContaining({ aiStatus: 'paused_by_system', aiAutoResumeAt: null })]));
    expect(sets).toEqual(expect.arrayContaining([expect.objectContaining({ priority: 'urgent' })]));
    expect(tasks.onTeamLateNeedsHuman).not.toHaveBeenCalled();
    expect(inbox.sendAgentEscalationReminder).toHaveBeenCalled();
  });

  it('passive number without backup: urgent task for the assignee, no send', async () => {
    const { processor, inbox, tasks, inserts } = setup(
      { action: 'needs_human', reason: 'customer_waiting_30m', why: 'passive_no_backup' },
      { instanceMode: 'passive' },
    );
    await run(processor);
    expect(inbox.resumeAi).not.toHaveBeenCalled();
    expect(tasks.onTeamLateNeedsHuman).toHaveBeenCalledWith(
      expect.objectContaining({ assignedUserId: 'agent', description: expect.stringContaining('Extract Only') }),
    );
    expect(inserts).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'ai_team_late_needs_human' })]));
    expect(inbox.sendAgentEscalationReminder).toHaveBeenCalled();
  });

  it('disabled number / stop label (skip): nothing is sent, no task', async () => {
    for (const reason of ['instance_disabled', 'stop_label']) {
      const { processor, inbox, tasks, inserts } = setup({ action: 'skip', reason });
      await expect(run(processor)).resolves.toBeNull();
      expect(inbox.resumeAi).not.toHaveBeenCalled();
      expect(inbox.sendAgentEscalationReminder).not.toHaveBeenCalled();
      expect(tasks.onTeamLateNeedsHuman).not.toHaveBeenCalled();
      expect(inserts).toHaveLength(0);
    }
  });

  it('not yet due: re-delays itself', async () => {
    const { processor, inbox } = setup({ action: 'wait', waitMs: 14 * 60_000, reason: 'not_yet' });
    await expect(run(processor)).resolves.toEqual({ data, delayMs: 14 * 60_000 });
    expect(inbox.resumeAi).not.toHaveBeenCalled();
  });
});
