import { EscalationTaskService } from './escalation-task.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  AWAITING_MEDIA,
  MEDIA_DEFER_INDEX_KEY,
  MEDIA_DEFER_KEY,
  MEDIA_DEFER_MAX_WAIT_MS,
} from './utils/paused-reply-gate.util.js';

/** db.select().from().where().orderBy().limit() → rows; db.insert().values() for activity logs. */
function makeDb(latestRows: unknown[]) {
  const chain: any = {
    from: jest.fn(() => chain),
    where: jest.fn(() => chain),
    orderBy: jest.fn(() => chain),
    limit: jest.fn(() => Promise.resolve(latestRows)),
  };
  const insertValues = jest.fn(() => Promise.resolve());
  return {
    select: jest.fn(() => chain),
    insert: jest.fn(() => ({ values: insertValues })),
    insertValues,
  };
}

function makeRedis(stored: string | null = null, index: Record<string, string> = {}) {
  return {
    set: jest.fn(() => Promise.resolve('OK')),
    get: jest.fn(() => Promise.resolve(stored)),
    del: jest.fn(() => Promise.resolve(stored ? 1 : 0)),
    hset: jest.fn(() => Promise.resolve(1)),
    hdel: jest.fn(() => Promise.resolve(1)),
    getClient: () => ({ hgetall: jest.fn(() => Promise.resolve(index)) }),
  };
}

function makeService(db: unknown, redis?: unknown, moduleRef?: unknown) {
  return new EscalationTaskService(
    { db } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    undefined,
    redis as any,
    moduleRef as any,
  );
}

const params = {
  organizationId: 'org-1',
  leadId: 'lead-1',
  conversationId: 'conv-1',
  assignedUserId: 'agent-1',
  leadName: 'N',
};

describe('EscalationTaskService vendor / stop-label guard', () => {
  it('vendor chat → no "AI paused" task, skip logged', async () => {
    const svc = makeService(makeDb([]));
    const guard = jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(true);
    const open = jest.spyOn(svc as any, 'findOpenTaskAcrossTypes');
    await svc.onEscalationPaused({ ...params, reason: 'Label "Type: Vendor" — AI off for this chat' });
    expect(guard).toHaveBeenCalledWith('org-1', 'lead-1', 'conv-1', 'escalation_pause');
    expect(open).not.toHaveBeenCalled();
  });

  it('vendor chat → no customer-reply-while-paused task even for a `low` vendor type', async () => {
    const svc = makeService(makeDb([]));
    jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(true);
    const gate = jest.spyOn(svc as any, 'pausedReplyGate');
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);
    await svc.onCustomerReplyWhilePaused(params);
    expect(gate).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('vendor chat → no silent-lead / closed-deal / AI-scheduled task', async () => {
    const svc = makeService(makeDb([]));
    jest.spyOn(svc as any, 'isWonOrLost').mockResolvedValue(false);
    jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(true);
    await expect(
      svc.onLeadSilent({
        ...params,
        kind: 'went_silent',
        source: 'silent_lead',
        priority: 'high',
        silentSince: new Date(),
        silentMinutes: 300,
      }),
    ).resolves.toBe(false);
    await svc.onClosedDealReviewNeeded({ ...params, messageContent: 'rate?', kind: 'unclear' });
    await expect(
      svc.createAiInitiatedTask({ organizationId: 'org-1', leadId: 'lead-1', title: 'Customer is waiting for a reply', dueAt: new Date() }),
    ).resolves.toBeNull();
  });
});

describe('EscalationTaskService scheduled NFD on vendor leads', () => {
  const due = { ...params, dueAt: new Date(), followupId: 'f-1' };

  it('AI follow-up / stale NFD path (no follow-up row) on a vendor lead → skipped', async () => {
    const svc = makeService(makeDb([{ type: 'ai_initiated', dueAt: new Date() }]));
    jest.spyOn(svc as any, 'isWonOrLost').mockResolvedValue(false);
    const guard = jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(true);
    const assignee = jest.spyOn(svc as any, 'resolveFollowupTaskAssignee').mockResolvedValue(null);
    await svc.onScheduledFollowupDue(due);
    await svc.onScheduledFollowupDue({ ...params, dueAt: new Date() });
    expect(guard).toHaveBeenCalledTimes(2);
    expect(assignee).not.toHaveBeenCalled();
  });

  it('old overdue person-set follow-up on a vendor lead → skipped (no burst after deploy)', async () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const svc = makeService(makeDb([{ type: 'human_initiated', dueAt: old }]));
    jest.spyOn(svc as any, 'isWonOrLost').mockResolvedValue(false);
    const guard = jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(true);
    const assignee = jest.spyOn(svc as any, 'resolveFollowupTaskAssignee').mockResolvedValue(null);
    await svc.onScheduledFollowupDue({ ...due, dueAt: old });
    expect(guard).toHaveBeenCalled();
    expect(assignee).not.toHaveBeenCalled();
  });

  it('recent person-set follow-up → vendor guard not applied, task path continues', async () => {
    const svc = makeService(makeDb([{ type: 'human_initiated', dueAt: new Date() }]));
    jest.spyOn(svc as any, 'isWonOrLost').mockResolvedValue(false);
    const guard = jest.spyOn(svc as any, 'skipForVendorOrStopLabel').mockResolvedValue(true);
    const assignee = jest.spyOn(svc as any, 'resolveFollowupTaskAssignee').mockResolvedValue(null);
    await svc.onScheduledFollowupDue(due);
    expect(guard).not.toHaveBeenCalled();
    expect(assignee).toHaveBeenCalled();
  });
});

describe('EscalationTaskService paused-reply gate', () => {
  it('greeting image → no task, skip logged on the lead', async () => {
    const db = makeDb([]);
    const svc = makeService(db, makeRedis());
    jest
      .spyOn(svc as any, 'pausedReplyGate')
      .mockResolvedValue({ create: false, reason: 'greeting_image' });
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);

    await svc.onCustomerReplyWhilePaused(params);

    expect(create).not.toHaveBeenCalled();
    expect(db.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'paused_reply_task_skipped', leadId: 'lead-1' }),
    );
  });

  it('marble photo → task created', async () => {
    const svc = makeService(makeDb([]), makeRedis());
    jest.spyOn(svc as any, 'pausedReplyGate').mockResolvedValue({ create: true, priority: 'urgent' });
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);

    await svc.onCustomerReplyWhilePaused(params);

    expect(create).toHaveBeenCalledWith(params, 'urgent');
  });

  it('photo still downloading → decision parked in Redis, no task yet', async () => {
    // latest customer message is still pending → no immediate settle
    const db = makeDb([{ id: 'msg-1', metadata: { mediaIngestPending: true } }]);
    const redis = makeRedis();
    const svc = makeService(db, redis);
    jest.spyOn(svc as any, 'pausedReplyGate').mockResolvedValue({ create: false, reason: AWAITING_MEDIA });
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);
    const settled = jest.spyOn(svc, 'onInboundMediaSettled');

    await svc.onCustomerReplyWhilePaused(params);

    expect(create).not.toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      `${MEDIA_DEFER_KEY}:conv-1`,
      expect.stringContaining('"kind":"paused"'),
      expect.any(Number),
    );
    expect(redis.hset).toHaveBeenCalledWith(MEDIA_DEFER_INDEX_KEY, 'conv-1', expect.any(String));
    expect(settled).not.toHaveBeenCalled();
  });

  it('download already finished while parking → decides right away', async () => {
    const db = makeDb([{ id: 'msg-1', metadata: { mediaIngestPending: false } }]);
    const svc = makeService(db, makeRedis());
    jest.spyOn(svc as any, 'pausedReplyGate').mockResolvedValueOnce({ create: false, reason: AWAITING_MEDIA });
    const settled = jest.spyOn(svc, 'onInboundMediaSettled').mockResolvedValue(undefined);

    await svc.onCustomerReplyWhilePaused(params);

    expect(settled).toHaveBeenCalledWith({ organizationId: 'org-1', conversationId: 'conv-1', messageId: 'msg-1' });
  });

  it('media settled for the latest message → parked decision runs again', async () => {
    const parked = JSON.stringify({ kind: 'paused', params });
    const redis = makeRedis(parked);
    const svc = makeService(makeDb([{ id: 'msg-1', content: '[Image]', metadata: {} }]), redis);
    const rerun = jest.spyOn(svc, 'onCustomerReplyWhilePaused').mockResolvedValue(undefined);

    await svc.onInboundMediaSettled({ organizationId: 'org-1', conversationId: 'conv-1', messageId: 'msg-1' });

    expect(redis.del).toHaveBeenCalledWith(`${MEDIA_DEFER_KEY}:conv-1`);
    expect(rerun).toHaveBeenCalledWith(params);
  });

  it('an older photo finishing late does not decide', async () => {
    const redis = makeRedis(JSON.stringify({ kind: 'paused', params }));
    const svc = makeService(makeDb([{ id: 'msg-2', content: 'hi', metadata: {} }]), redis);
    const rerun = jest.spyOn(svc, 'onCustomerReplyWhilePaused').mockResolvedValue(undefined);

    await svc.onInboundMediaSettled({ organizationId: 'org-1', conversationId: 'conv-1', messageId: 'msg-1' });

    expect(rerun).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('manual number: settled media is passed with its stored copy', async () => {
    const { conversationId, ...rest } = params;
    const redis = makeRedis(JSON.stringify({ kind: 'human_owned', params: { ...rest, conversationId } }));
    const svc = makeService(
      makeDb([{ id: 'msg-1', content: '[Image]', metadata: { mediaType: 'image', storageKey: 'k.jpg', mediaIngestPending: false } }]),
      redis,
    );
    const human = jest.spyOn(svc, 'onHumanOwnedActivity').mockResolvedValue(undefined);

    await svc.onInboundMediaSettled({ organizationId: 'org-1', conversationId, messageId: 'msg-1' });

    expect(human).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: 'lead-1',
        messageContent: '[Image]',
        messageMedia: expect.objectContaining({ mediaType: 'image', storageKey: 'k.jpg', pending: false }),
      }),
    );
  });
});

describe('EscalationTaskService.sweepStaleMediaDefers', () => {
  const old = String(Date.now() - MEDIA_DEFER_MAX_WAIT_MS - 1000);

  it('download never settled → task made after the wait, not dropped', async () => {
    const redis = makeRedis(JSON.stringify({ kind: 'paused', params }), { 'conv-1': old });
    const svc = makeService(makeDb([]), redis);
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);

    await svc.sweepStaleMediaDefers();

    expect(redis.hdel).toHaveBeenCalledWith(MEDIA_DEFER_INDEX_KEY, 'conv-1');
    expect(redis.del).toHaveBeenCalledWith(`${MEDIA_DEFER_KEY}:conv-1`);
    expect(create).toHaveBeenCalledWith(params, 'urgent');
  });

  it('manual number never settled → human-owned task without the gate', async () => {
    const { conversationId: _c, ...rest } = params;
    const redis = makeRedis(JSON.stringify({ kind: 'human_owned', params: { ...rest, conversationId: 'conv-1' } }), {
      'conv-1': old,
    });
    const svc = makeService(makeDb([]), redis);
    const human = jest.spyOn(svc, 'onHumanOwnedActivity').mockResolvedValue(undefined);

    await svc.sweepStaleMediaDefers();

    expect(human).toHaveBeenCalledWith(expect.not.objectContaining({ messageContent: expect.anything() }));
  });

  it('still inside the wait → left alone', async () => {
    const redis = makeRedis(JSON.stringify({ kind: 'paused', params }), { 'conv-1': String(Date.now()) });
    const svc = makeService(makeDb([]), redis);
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);

    await svc.sweepStaleMediaDefers();

    expect(redis.del).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('already decided by the settled event → no second task', async () => {
    const redis = makeRedis(null, { 'conv-1': old });
    const svc = makeService(makeDb([]), redis);
    const create = jest.spyOn(svc as any, 'createPausedReplyTask').mockResolvedValue(undefined);

    await svc.sweepStaleMediaDefers();

    expect(redis.hdel).toHaveBeenCalledWith(MEDIA_DEFER_INDEX_KEY, 'conv-1');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('EscalationTaskService.classifyInboundImage', () => {
  const thumb = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg').toString('base64');

  function withAi(impl: jest.Mock, profileRows: unknown[] = []) {
    const ai = { generateStructuredFromMedia: impl };
    const moduleRef = { get: jest.fn((cls) => (cls === AiCoreService ? ai : undefined)) };
    return makeService(makeDb(profileRows), makeRedis(), moduleRef);
  }

  it("asks with the org's own business profile", async () => {
    const call = jest.fn().mockResolvedValue({ kind: 'work_related', reason: 'wash basin' });
    const svc = withAi(call, [{ companyName: 'Aqua Bath', industry: 'Sanitary ware', description: 'Basins and taps' }]);

    await (svc as any).classifyInboundImage('org-1', { mediaType: 'image', imageRef: thumb });

    const prompt = call.mock.calls[0][2] as string;
    expect(prompt).toContain('industry: Sanitary ware');
    expect(prompt).not.toMatch(/marble|granite/i);
  });

  it('greeting card → greeting_or_forward, cached for the next chat', async () => {
    const call = jest.fn().mockResolvedValue({ kind: 'greeting_or_forward', reason: 'good morning card' });
    const svc = withAi(call);

    await expect((svc as any).classifyInboundImage('org-1', { mediaType: 'image', imageRef: thumb })).resolves.toBe(
      'greeting_or_forward',
    );
    await (svc as any).classifyInboundImage('org-1', { mediaType: 'image', imageRef: thumb });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('keeps the model\'s few words on the photo for the task brief', async () => {
    const svc = withAi(jest.fn().mockResolvedValue({ kind: 'greeting_or_forward', reason: 'Good morning card with Ganesh ji' }));
    await expect((svc as any).checkInboundImage('org-1', { mediaType: 'image', imageRef: thumb })).resolves.toEqual({
      kind: 'greeting_or_forward',
      note: 'Good morning card with Ganesh ji',
    });
  });

  it('unknown model answer → treated as work_related (a person looks)', async () => {
    const svc = withAi(jest.fn().mockResolvedValue({ kind: 'maybe', reason: '' }));
    await expect((svc as any).classifyInboundImage('org-1', { mediaType: 'image', imageRef: thumb })).resolves.toBe(
      'work_related',
    );
  });

  it('model error (no key / spend cap) → null, so the task is made', async () => {
    const svc = withAi(jest.fn().mockRejectedValue(new Error('Gemini API key required')));
    await expect(
      (svc as any).classifyInboundImage('org-1', { mediaType: 'image', imageRef: thumb }),
    ).resolves.toBeNull();
  });
});

describe('EscalationTaskService.isGreetingOnlyCustomerBurst (AI-active chats)', () => {
  function dbWith(rows: unknown[]) {
    const db: any = makeDb(rows);
    const where = jest.fn(() => Promise.resolve());
    db.update = jest.fn(() => ({ set: jest.fn(() => ({ where })) }));
    db.updateWhere = where;
    return db;
  }
  const card = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    senderType: 'customer',
    content: '[Image]',
    metadata: { mediaType: 'image', mediaUrl: 'https://cdn.example/card.jpg', ...extra },
  });

  it('caption-less good-morning card → true, verdict + greetingImage saved', async () => {
    const db = dbWith([card('m1'), { id: 'o1', senderType: 'user', content: 'hi', metadata: {} }]);
    const svc = makeService(db, makeRedis());
    jest.spyOn(svc as any, 'checkInboundImage').mockResolvedValue({ kind: 'greeting_or_forward', note: 'shubh prabhat card' });

    await expect(svc.isGreetingOnlyCustomerBurst('org-1', 'conv-1')).resolves.toBe(true);
    expect(db.update).toHaveBeenCalled();
  });

  it('stone photo → false', async () => {
    const svc = makeService(dbWith([card('m1')]), makeRedis());
    jest.spyOn(svc as any, 'checkInboundImage').mockResolvedValue({ kind: 'work_related', note: null });
    await expect(svc.isGreetingOnlyCustomerBurst('org-1', 'conv-1')).resolves.toBe(false);
  });

  it('card + a text question in the same burst → false, no vision call', async () => {
    const svc = makeService(
      dbWith([{ id: 'm2', senderType: 'customer', content: 'rate kya hai?', metadata: {} }, card('m1')]),
      makeRedis(),
    );
    const look = jest.spyOn(svc as any, 'checkInboundImage');
    await expect(svc.isGreetingOnlyCustomerBurst('org-1', 'conv-1')).resolves.toBe(false);
    expect(look).not.toHaveBeenCalled();
  });

  it('saved greeting verdict reused, no second vision call', async () => {
    const svc = makeService(dbWith([card('m1', { pausedReplyImageCheck: 'greeting_or_forward' })]), makeRedis());
    const look = jest.spyOn(svc as any, 'checkInboundImage');
    await expect(svc.isGreetingOnlyCustomerBurst('org-1', 'conv-1')).resolves.toBe(true);
    expect(look).not.toHaveBeenCalled();
  });

  it('vision check unavailable → false (reply normally, never drop an enquiry)', async () => {
    const svc = makeService(dbWith([card('m1')]), makeRedis());
    jest.spyOn(svc as any, 'checkInboundImage').mockResolvedValue(null);
    await expect(svc.isGreetingOnlyCustomerBurst('org-1', 'conv-1')).resolves.toBe(false);
  });
});

describe('EscalationTaskService lastOutboundForAck', () => {
  /** Each select() resolves the next batch of rows (messages first, then saved templates). */
  function seqDb(batches: unknown[][]) {
    const queue = [...batches];
    const select = jest.fn(() => {
      const rows = queue.shift() ?? [];
      const chain: any = {
        from: jest.fn(() => chain),
        where: jest.fn(() => chain),
        orderBy: jest.fn(() => chain),
        limit: jest.fn(() => Promise.resolve(rows)),
      };
      return chain;
    });
    return { select };
  }

  it('no outbound message → null (the gate then makes the task)', async () => {
    const svc = makeService(seqDb([[]]));
    await expect((svc as any).lastOutboundForAck('org-1', 'conv-1', null)).resolves.toBeNull();
  });

  it('skips a failed send and takes the newest template / follow-up', async () => {
    const svc = makeService(
      seqDb([
        [
          { content: 'Rate bhej du?', metadata: { deliveryStatus: 'failed' } },
          { content: 'Kal visit karoge?', metadata: { isFollowup: true } },
        ],
      ]),
    );
    await expect((svc as any).lastOutboundForAck('org-1', 'conv-1', null)).resolves.toEqual({
      text: 'Kal visit karoge?',
      hasQuickReply: false,
    });
  });

  it('a template with saved quick-reply buttons counts as an ask', async () => {
    const db = seqDb([
      [{ content: 'Customer received template "new_stock":\nNew stock arrived.', metadata: { templateName: 'new_stock' } }],
      [{ buttons: [{ type: 'QUICK_REPLY', text: 'Send rates' }] }],
    ]);
    const svc = makeService(db);
    await expect((svc as any).lastOutboundForAck('org-1', 'conv-1', null)).resolves.toEqual({
      text: 'Customer received template "new_stock":\nNew stock arrived.',
      hasQuickReply: true,
    });
    expect(db.select).toHaveBeenCalledTimes(2);
  });
});
