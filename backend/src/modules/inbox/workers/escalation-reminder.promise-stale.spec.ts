import { EscalationReminderProcessor } from './escalation-reminder.processor.js';
import {
  EscalationReminderService,
  PROMISE_CHECK_JOB,
} from '../services/escalation-reminder.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';

/**
 * Fake drizzle db: every select() chain resolves to the next queued result, in call order.
 * insert / update chains record their values.
 */
function fakeDb(results: unknown[][]) {
  const queue = [...results];
  const inserts: unknown[] = [];
  const updates: unknown[] = [];
  const chain = (): any => {
    const c: any = {};
    for (const m of ['from', 'where', 'orderBy', 'limit', 'leftJoin', 'innerJoin']) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(queue.shift() ?? []).then(resolve, reject);
    return c;
  };
  const writer = (sink: unknown[]) => {
    const c: any = {};
    c.values = (v: unknown) => {
      sink.push(v);
      return c;
    };
    c.set = (v: unknown) => {
      sink.push(v);
      return c;
    };
    c.where = () => c;
    c.returning = () => Promise.resolve([{ id: 'task-1' }]);
    c.then = (resolve: (v: unknown) => unknown) => Promise.resolve([]).then(resolve);
    return c;
  };
  return {
    db: {
      select: jest.fn(() => chain()),
      insert: jest.fn(() => writer(inserts)),
      update: jest.fn(() => writer(updates)),
    },
    inserts,
    updates,
  };
}

const base = { organizationId: 'org', conversationId: 'conv', leadId: 'lead' };
const ORG_SETTINGS = {
  settings: {
    timezone: 'Asia/Kolkata',
    businessHours: { start: '00:00', end: '23:59', days: [0, 1, 2, 3, 4, 5, 6] },
    aiStopLabels: ['Opted Out', 'Auto-Reply', 'Non-Stone Business'],
  },
};

describe('promise check scheduling (EscalationReminderService)', () => {
  function service() {
    const queue = { getJob: jest.fn().mockResolvedValue(null), add: jest.fn().mockResolvedValue(undefined) };
    return { svc: new EscalationReminderService(queue as any), queue };
  }
  const evt = (content: string, metadata: Record<string, unknown> = {}) => ({
    ...base,
    userId: 'agent-1',
    messageId: 'm1',
    content,
    metadata,
    at: '2026-10-31T10:30:00.000Z',
  });

  it('a team promise schedules one check per chat', async () => {
    const { svc, queue } = service();
    await svc.onTeamOutboundMessage(evt('Sir abhi bhejta hoon photo'));
    expect(queue.add).toHaveBeenCalledWith(
      PROMISE_CHECK_JOB,
      expect.objectContaining({
        promise: expect.objectContaining({ userId: 'agent-1', text: 'Sir abhi bhejta hoon photo' }),
      }),
      expect.objectContaining({ jobId: 'escalation-promise-conv' }),
    );
  });

  it('no promise, or a template / follow-up → nothing scheduled', async () => {
    const { svc, queue } = service();
    await svc.onTeamOutboundMessage(evt('Namaste ji, kaise hain?'));
    await svc.onTeamOutboundMessage(evt('abhi bhejta hoon', { templateName: 'fu_x' }));
    await svc.onTeamOutboundMessage(evt('abhi bhejta hoon', { isFollowup: true }));
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('promise check worker', () => {
  const promise = { userId: 'agent-1', messageId: 'm1', text: 'abhi bhejta hoon', at: new Date(Date.now() - 2 * 3600_000).toISOString() };
  const data = { ...base, promise };

  function processor(results: unknown[][]) {
    const db = fakeDb(results);
    const tasks = { onPromiseNotKept: jest.fn().mockResolvedValue({ created: true, taskId: 't' }) };
    const p = new EscalationReminderProcessor(db as any, {} as any, {} as any, tasks as any);
    return { p, tasks };
  }

  it('nothing sent within 60 business minutes → one high task for the promising agent', async () => {
    const { p, tasks } = processor([
      [ORG_SETTINGS],
      [{ labels: [], assignedUserId: 'owner-of-chat' }],
      [{ content: 'ok sir 5 min', metadata: { sentBy: 'agent-1' } }],
      [{ name: 'Ravi', stageName: 'Contacted', assignedUserId: 'lead-owner' }],
    ]);
    await expect((p as any).processPromiseCheck(data)).resolves.toBeNull();
    expect(tasks.onPromiseNotKept).toHaveBeenCalledWith(
      expect.objectContaining({
        assignedUserId: 'agent-1',
        promiseText: 'abhi bhejta hoon',
        title: expect.stringMatching(/^You promised 'abhi bhejta hoon' at .+ — nothing sent yet$/),
      }),
    );
  });

  it('a photo sent after the promise → no task', async () => {
    const { p, tasks } = processor([
      [ORG_SETTINGS],
      [{ labels: [], assignedUserId: null }],
      [{ content: '[Image]', metadata: { mediaType: 'image', sentBy: 'agent-2' } }],
    ]);
    await (p as any).processPromiseCheck(data);
    expect(tasks.onPromiseNotKept).not.toHaveBeenCalled();
  });

  it('setting off → nothing', async () => {
    const { p, tasks } = processor([
      [{ settings: { aiSettings: { followupPolicy: { promiseTaskEnabled: false } } } }],
    ]);
    await (p as any).processPromiseCheck(data);
    expect(tasks.onPromiseNotKept).not.toHaveBeenCalled();
  });

  it('not due yet → re-delays itself', async () => {
    const fresh = { ...base, promise: { ...promise, at: new Date().toISOString() } };
    const { p, tasks } = processor([[ORG_SETTINGS], [{ labels: [], assignedUserId: null }], []]);
    const out = await (p as any).processPromiseCheck(fresh);
    expect(out).toEqual({ data: fresh, delayMs: expect.any(Number) });
    expect(out.delayMs).toBeGreaterThan(50 * 60_000);
    expect(tasks.onPromiseNotKept).not.toHaveBeenCalled();
  });
});

describe('stale reminder priority / stop label (worker)', () => {
  function processor(results: unknown[][]) {
    const db = fakeDb(results);
    const tasks = { onStaleFollowUp: jest.fn(), onScheduledFollowupDue: jest.fn() };
    const p = new EscalationReminderProcessor(db as any, {} as any, {} as any, tasks as any);
    return { p, tasks };
  }

  it('stop-labelled chat → no stale reminder and no requeue', async () => {
    const { p, tasks } = processor([
      [{ labels: ['Auto-Reply'] }],
      [ORG_SETTINGS],
      [{ content: 'Rate kya hai?', metadata: {}, createdAt: new Date() }],
      [],
    ]);
    jest.spyOn(p as any, 'loadContext').mockResolvedValue({
      isPaused: true,
      suppressProactive: false,
      lastAgentActionAt: new Date(Date.now() - 50 * 3600_000),
      customerRepliedAfterAgent: false,
      leadName: 'Ravi',
    });
    await expect((p as any).processStaleReminder(base)).resolves.toBeNull();
    expect(tasks.onStaleFollowUp).not.toHaveBeenCalled();
  });

  it('unanswered rate ask → urgent; template-only reply does not count as an answer', async () => {
    const { p } = processor([
      [{ labels: [] }],
      [ORG_SETTINGS],
      [{ content: 'Alaska white ka rate kya hai', metadata: {}, createdAt: new Date() }],
      [{ metadata: { templateName: 'fu_quote_followup' } }],
    ]);
    await expect((p as any).loadStaleDecision(base)).resolves.toEqual({
      create: true,
      priority: 'urgent',
      reason: 'ask_unanswered',
    });
  });

  it('customer only said "ok 👍" → low', async () => {
    const { p } = processor([
      [{ labels: [] }],
      [ORG_SETTINGS],
      [{ content: 'ok 👍', metadata: {}, createdAt: new Date() }],
      [],
    ]);
    await expect((p as any).loadStaleDecision(base)).resolves.toMatchObject({ priority: 'low' });
  });
});

describe('EscalationTaskService.onPromiseNotKept', () => {
  function svcWith(results: unknown[][]) {
    const db = fakeDb(results);
    const svc = new EscalationTaskService(
      db as any, {} as any, {} as any, {} as any, {} as any, undefined, undefined as any, undefined as any,
    );
    jest.spyOn(svc as any, 'logTaskActivity').mockResolvedValue(undefined);
    jest.spyOn(svc as any, 'emitTaskUpdated').mockImplementation(() => undefined);
    // Not a vendor / stop-labelled chat (covered in vendors/vendor-guard.spec.ts).
    jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(false);
    return { svc, db };
  }
  const params = {
    organizationId: 'org',
    leadId: 'lead',
    conversationId: 'conv',
    assignedUserId: 'agent-1',
    leadName: 'Ravi',
    promiseText: 'abhi bhejta hoon',
    promiseAt: new Date('2026-10-31T10:30:00Z'),
    promiseMessageId: 'm1',
    title: "You promised 'abhi bhejta hoon' at 4:00 PM — nothing sent yet",
  };

  it('creates one high task', async () => {
    const { svc, db } = svcWith([[]]);
    await expect(svc.onPromiseNotKept(params)).resolves.toEqual({ created: true, taskId: 'task-1' });
    expect(db.inserts[0]).toEqual(
      expect.objectContaining({
        priority: 'high',
        source: 'promise_check',
        assignedToId: 'agent-1',
        conversationId: 'conv',
        title: params.title,
      }),
    );
  });

  it('vendor / stop-labelled chat → no promise task', async () => {
    const { svc, db } = svcWith([[]]);
    (svc as any).skipForVendorOrStopLabel.mockResolvedValue(true);
    await expect(svc.onPromiseNotKept(params)).resolves.toEqual({ created: false, taskId: null });
    expect(db.inserts).toHaveLength(0);
  });

  it('an open promise task on the chat → no second task', async () => {
    const { svc, db } = svcWith([[{ id: 'open-1' }]]);
    await expect(svc.onPromiseNotKept(params)).resolves.toEqual({ created: false, taskId: 'open-1' });
    expect(db.inserts).toHaveLength(0);
  });

  it('media sent by the team closes open promise tasks', async () => {
    const { svc, db } = svcWith([]);
    await svc.onTeamOutboundForPromise({
      ...params,
      userId: 'agent-1',
      messageId: 'm2',
      content: '[Image]',
      metadata: { mediaType: 'image' },
      at: new Date().toISOString(),
    });
    expect(db.updates[0]).toEqual(expect.objectContaining({ status: 'done' }));
  });

  it('a plain text reply does not close it', async () => {
    const { svc, db } = svcWith([]);
    await svc.onTeamOutboundForPromise({
      ...params,
      userId: 'agent-1',
      messageId: 'm2',
      content: 'ok sir 2 min',
      metadata: {},
      at: new Date().toISOString(),
    });
    expect(db.updates).toHaveLength(0);
  });
});
