jest.mock('../../inbox/inbox.service.js', () => ({ InboxService: class {} }));
jest.mock('../broadcasts.service.js', () => ({
  BroadcastsService: class {},
  BROADCASTS_QUEUE: 'broadcasts',
  PROCESS_BROADCAST_INSTANCE: 'process-broadcast-instance',
}));
import { BroadcastsWorker } from './broadcasts.worker.js';

describe('DoubleTick broadcast execution', () => {
  const data = {
    organizationId: 'org',
    broadcastId: 'broadcast',
    instanceId: 'instance',
  };
  let worker: any;
  let rateLimiter: any;
  let broadcastsService: any;
  let update: jest.Mock;
  let broadcast: any;
  let channel: any;
  let pending: any[];
  let sendTemplateBatch: jest.Mock;
  let insertValues: jest.Mock;
  let redisStore: Map<string, string>;
  let redis: any;
  let leadName: string;

  afterEach(() => { jest.useRealTimers(); });

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-10-09T10:00:00Z"));
    leadName = 'Ankit';
    broadcast = {
      id: 'broadcast',
      organizationId: 'org',
      status: 'running',
      broadcastType: 'doubletick_template',
      timezoneMode: 'customer_phone',
      strictTimezone: 'Asia/Kolkata',
      templateName: 'offer',
      templateLanguage: 'en',
      templatePlaceholders: ['{name}'],
      templateHeader: {
        type: 'IMAGE',
        mediaUrl: 'https://example.com/photo.jpg',
      },
    };
    channel = {
      gapMinSeconds: 20,
      gapMaxSeconds: 30,
      maxPerDay: 1,
      startTime: '09:00',
      endTime: '18:00',
    };
    const instance = {
      id: 'instance',
      name: 'Double Tick',
      metadata: { apiKey: 'key' },
      phoneNumber: '918888888888',
      provider: 'doubletick',
      providerInstanceId: 'pid',
      status: 'CONNECTED',
    };
    const limit = jest
      .fn()
      .mockResolvedValueOnce([broadcast])
      .mockResolvedValueOnce([channel])
      .mockResolvedValueOnce([instance]);
    update = jest
      .fn()
      .mockReturnValue({ where: jest.fn().mockResolvedValue(undefined) });
    insertValues = jest.fn().mockReturnValue({
      onConflictDoNothing: jest.fn().mockResolvedValue(undefined),
    });
    // Awaiting `where` directly is the lead-name lookup; `.limit` is the rest.
    const where = () =>
      Object.assign(
        Promise.resolve(
          Array.from({ length: 200 }, (_, i) => ({ id: `l${i}`, name: leadName })),
        ),
        { limit },
      );
    const db = {
      db: {
        select: () => ({ from: () => ({ where }) }),
        update: () => ({ set: update }),
        insert: () => ({ values: insertValues }),
      },
    };
    pending = [];
    redisStore = new Map();
    redis = {
      get: jest.fn(async (k: string) => redisStore.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        redisStore.set(k, v);
        return 'OK';
      }),
      del: jest.fn(async (k: string) => Number(redisStore.delete(k))),
    };
    sendTemplateBatch = jest.fn(async (_key: string, messages: any[]) => ({
      messages: messages.map((m) => ({
        to: m.to,
        messageId: `m-r${Number(m.to.slice(-4))}`,
        status: 'ENQUEUED',
      })),
    }));
    rateLimiter = {
      checkRateLimit: jest.fn().mockResolvedValue({
        allowed: false,
        reason: 'day_limit',
        backoffMs: 60_000,
      }),
      recordSend: jest.fn(),
    };
    broadcastsService = {
      enqueueInstance: jest.fn(),
      maybeComplete: jest.fn(),
      isEvolutionProvider: () => true,
    };
    worker = new BroadcastsWorker(
      db as any,
      broadcastsService,
      rateLimiter,
      redis as any,
      {} as any,
      {} as any,
      {} as any,
      { emitToOrganization: jest.fn() } as any,
    );
    worker.doubletickProvider = { sendTemplateBatch };
    worker.templateInboxMirror = { mirrorTemplateSend: jest.fn() };
    broadcastsService.ensureConversation = jest.fn(
      async (_org: string, leadId: string) => `conv-${leadId}`,
    );
    jest.spyOn(worker, 'loadSendable').mockImplementation(async () => pending);
    jest
      .spyOn(worker, 'claimRecipients')
      .mockImplementation(async (ids: any) =>
        pending.filter((row) => ids.includes(row.id)),
      );
  });

  const recipients = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `r${i}`,
      leadId: `l${i}`,
      phoneE164: `91999990${String(i).padStart(4, '0')}`,
      inferredTimezone: 'Asia/Kolkata',
      timezoneSource: 'phone_country',
    }));
  const statusUpdates = (status: string) =>
    update.mock.calls.filter(([patch]) => patch.status === status);

  it('sends a whole batch in one bulk request and queues the next batch immediately', async () => {
    pending = recipients(3);
    await worker.processLocked(data);
    expect(sendTemplateBatch).toHaveBeenCalledTimes(1);
    const [apiKey, messages] = sendTemplateBatch.mock.calls[0];
    expect(apiKey).toBe('key');
    expect(messages).toHaveLength(3);
    expect(messages[0]).toEqual(
      expect.objectContaining({
        to: pending[0].phoneE164,
        from: '918888888888',
        templateName: 'offer',
        bodyPlaceholders: ['Ankit'],
        header: { type: 'IMAGE', mediaUrl: 'https://example.com/photo.jpg' },
      }),
    );
    expect(statusUpdates('sent')).toHaveLength(1);
    // Each message carries our own UUID, which becomes the stored message id.
    expect(messages[1].messageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(insertValues).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ providerMessageId: messages[1].messageId }),
      ]),
    );
    expect(worker.templateInboxMirror.mirrorTemplateSend).toHaveBeenCalledTimes(3);
    expect(rateLimiter.checkRateLimit).not.toHaveBeenCalled();
    expect(broadcastsService.enqueueInstance).toHaveBeenCalledWith(
      'org', 'broadcast', 'instance', 0,
    );
  });

  it('drops a placeholder name like "Lead 1234" instead of sending it (zero-width value)', async () => {
    leadName = 'Lead 1234';
    pending = recipients(1);
    await worker.processLocked(data);
    const [, messages] = sendTemplateBatch.mock.calls[0];
    expect(messages[0].bodyPlaceholders).toEqual(['\u200B']);
  });

  it('skips a recipient whose template values would read "your requirement" (31 Oct 2026 guard)', async () => {
    broadcast.templatePlaceholders = ['{name}', 'your requirement'];
    pending = recipients(2);
    await worker.processLocked(data);
    expect(sendTemplateBatch).not.toHaveBeenCalled();
    const skipped = statusUpdates('skipped');
    expect(skipped).toHaveLength(2);
    expect(skipped[0][0]).toEqual(
      expect.objectContaining({ skipReason: 'unsafe_template_text', error: expect.stringContaining('your requirement') }),
    );
  });

  it('claims at most 100 per job and sends them as requests of 5, 10 at a time', async () => {
    pending = recipients(130);
    let inFlight = 0;
    let peak = 0;
    const respond = sendTemplateBatch.getMockImplementation()!;
    sendTemplateBatch.mockImplementation(async (key: string, messages: any[]) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight--;
      return respond(key, messages);
    });
    await worker.processLocked(data);
    expect(worker.claimRecipients.mock.calls[0][0]).toHaveLength(100);
    expect(sendTemplateBatch).toHaveBeenCalledTimes(20);
    for (const [, messages] of sendTemplateBatch.mock.calls) {
      expect(messages).toHaveLength(5);
    }
    expect(peak).toBe(10);
    expect(statusUpdates('sent')).toHaveLength(1);
  });

  it('keeps numbers queued when DoubleTick says the per-request limit was exceeded', async () => {
    pending = recipients(5);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) => ({
      messages: messages.map((m, i) => ({
        recipient: m.to,
        messageId: m.messageId,
        status: i < 2 ? 'ENQUEUED' : 'FAILED',
        errorMessage: i < 2 ? undefined : 'Message limit per request exceeded',
      })),
    }));
    await worker.processLocked(data);
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(statusUpdates('sent')).toHaveLength(1);
    expect(statusUpdates('pending')).toHaveLength(1);
  });

  it('fails only the numbers the provider rejected', async () => {
    pending = recipients(3);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) => ({
      messages: messages.map((m, i) =>
        i === 1
          ? { to: m.to, status: 'FAILED', error: { message: 'Invalid number' } }
          : { to: m.to, messageId: `ok-${i}` },
      ),
    }));
    await worker.processLocked(data);
    const failed = statusUpdates('failed');
    expect(failed).toHaveLength(1);
    expect(failed[0][0].error).toBe('Invalid number');
    expect(statusUpdates('sent')).toHaveLength(1);
  });

  it('retries reason-less FAILED numbers instead of failing them, backing off while nothing gets through', async () => {
    pending = recipients(3);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) =>
      messages.map((m) => ({ messageId: m.messageId, status: 'FAILED' })),
    );
    await worker.processLocked(data);
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(statusUpdates('pending')).toHaveLength(1);
    expect(broadcastsService.enqueueInstance).toHaveBeenLastCalledWith(
      'org', 'broadcast', 'instance', 1_000,
    );
    // Each further empty round doubles the wait, up to 60s.
    const entry = { row: pending[0], conversationId: 'c', messageId: 'm' };
    const next = () => worker.backOffNotTaken(broadcast, [entry], [entry], 'x', false);
    expect(await next()).toBe(2_000);
    expect(await next()).toBe(4_000);
    redisStore.set('broadcast:dt-backoff:broadcast', JSON.stringify({ delayMs: 60_000, emptyRounds: 1 }));
    expect(await next()).toBe(60_000);
  });

  it('keeps sending flat out after a partial burst and resets once messages go through', async () => {
    pending = recipients(4);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) =>
      messages.map((m, i) => ({
        messageId: m.messageId,
        status: i < 2 ? 'SENT' : 'FAILED',
      })),
    );
    await worker.processLocked(data);
    expect(statusUpdates('sent')).toHaveLength(1);
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(broadcastsService.enqueueInstance).toHaveBeenLastCalledWith(
      'org', 'broadcast', 'instance', 1_000,
    );
  });

  it('keeps numbers queued when DoubleTick refuses for an account reason, then pauses with that reason', async () => {
    pending = recipients(3);
    broadcastsService.pause = jest.fn();
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) => ({
      messages: messages.map((m) => ({
        recipient: m.to,
        messageId: m.messageId,
        status: 'FAILED',
        errorMessage: 'Insufficient wallet balance',
      })),
    }));
    await worker.processLocked(data);
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(statusUpdates('pending')).toHaveLength(1);
    expect(broadcastsService.pause).not.toHaveBeenCalled();

    redisStore.set('broadcast:dt-backoff:broadcast', JSON.stringify({ delayMs: 60_000, emptyRounds: 7 }));
    const entry = { row: pending[0], conversationId: 'c', messageId: 'm' };
    expect(
      await worker.backOffNotTaken(broadcast, [entry], [entry], 'Insufficient wallet balance', false),
    ).toBe(0);
    expect(broadcastsService.pause).toHaveBeenCalledWith('org', 'broadcast');
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(redisStore.has('broadcast:dt-backoff:broadcast')).toBe(false);
  });

  it('treats one identical error for a whole batch as an account problem, not bad numbers', async () => {
    pending = recipients(10);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) => ({
      messages: messages.map((m) => ({
        recipient: m.to,
        messageId: m.messageId,
        status: 'FAILED',
        errorMessage: 'Something went wrong',
      })),
    }));
    await worker.processLocked(data);
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(statusUpdates('pending')).toHaveLength(1);
  });

  it('still fails numbers with their own per-number reasons', async () => {
    pending = recipients(6);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) => ({
      messages: messages.map((m) => {
        const i = Number(m.to.slice(-4));
        return {
          recipient: m.to,
          messageId: m.messageId,
          status: i < 4 ? 'ENQUEUED' : 'FAILED',
          errorMessage: i < 4 ? undefined : `Invalid WhatsApp number ${i}`,
        };
      }),
    }));
    await worker.processLocked(data);
    expect(statusUpdates('failed')).toHaveLength(2);
    expect(statusUpdates('sent')).toHaveLength(1);
  });

  it('puts throttled recipients back to pending and resumes after Retry-After', async () => {
    pending = recipients(3);
    sendTemplateBatch.mockRejectedValue({
      response: { status: 429, headers: { 'retry-after': '45' } },
    });
    await worker.processLocked(data);
    expect(statusUpdates('pending')).toHaveLength(1);
    expect(statusUpdates('failed')).toHaveLength(0);
    expect(broadcastsService.enqueueInstance).toHaveBeenCalledWith(
      'org', 'broadcast', 'instance', 45_000,
    );
  });

  it('retries a rejected (422) bulk request one by one so only bad numbers fail', async () => {
    pending = recipients(3);
    sendTemplateBatch.mockImplementation(async (_key: string, messages: any[]) => {
      if (messages.length > 1 || messages[0].to === pending[2].phoneE164) {
        throw {
          message: 'Request failed with status code 422',
          response: { status: 422, data: { message: 'Invalid number' } },
        };
      }
      return { status: 'SENT', recipient: messages[0].to, messageId: messages[0].messageId };
    });
    await worker.processLocked(data);
    expect(sendTemplateBatch).toHaveBeenCalledTimes(4);
    const failed = statusUpdates('failed');
    expect(failed).toHaveLength(1);
    expect(failed[0][0].error).toContain('Invalid number');
    expect(statusUpdates('sent')).toHaveLength(1);
  });

  it('marks an ambiguous request failure as failed without retrying it', async () => {
    pending = recipients(3);
    sendTemplateBatch.mockRejectedValue({
      message: 'Request failed with status code 502',
      response: { status: 502 },
    });
    await worker.processLocked(data);
    expect(statusUpdates('failed')).toHaveLength(1);
    expect(broadcastsService.enqueueInstance).toHaveBeenCalledWith(
      'org', 'broadcast', 'instance', 0,
    );
  });

  it('waits until the customer morning and does not call the provider', async () => {
    jest.setSystemTime(new Date('2026-10-09T01:00:00Z'));
    pending = recipients(2);
    await worker.processLocked(data);
    expect(sendTemplateBatch).not.toHaveBeenCalled();
    expect(worker.claimRecipients).not.toHaveBeenCalled();
    expect(broadcastsService.enqueueInstance).toHaveBeenCalledWith(
      'org', 'broadcast', 'instance', 150 * 60_000,
    );
  });

  it('releases recipients whose window closed while they were being claimed', async () => {
    jest.setSystemTime(new Date('2026-10-09T12:29:59Z'));
    pending = recipients(2);
    worker.claimRecipients.mockImplementation(async () => {
      jest.setSystemTime(new Date('2026-10-09T12:30:00Z'));
      return pending;
    });
    await worker.processLocked(data);
    expect(sendTemplateBatch).not.toHaveBeenCalled();
    expect(statusUpdates('pending')).toHaveLength(1);
  });

  it('completes the broadcast when nothing is left', async () => {
    pending = [];
    await worker.processLocked(data);
    expect(broadcastsService.maybeComplete).toHaveBeenCalledWith('org', 'broadcast');
    expect(sendTemplateBatch).not.toHaveBeenCalled();
  });

  it('uses customer time, fixed time, country overlap and fallback with exclusive end', () => {
    jest.setSystemTime(new Date('2026-10-09T04:00:00Z'));
    const india = { inferredTimezone: 'Asia/Kolkata', timezoneSource: 'phone_country' };
    const dubai = { inferredTimezone: 'Asia/Dubai', timezoneSource: 'phone_country' };
    expect(worker.windowDelayMs(broadcast, channel, india)).toBe(0);
    expect(worker.windowDelayMs(broadcast, channel, dubai)).toBe(60 * 60_000);
    expect(worker.windowDelayMs({ ...broadcast, timezoneMode: 'strict' }, channel, dubai)).toBe(0);
    expect(worker.windowDelayMs(broadcast, channel, {})).toBe(0);
    expect(worker.windowDelayMs(broadcast, channel, { phoneE164: '12125551234', timezoneSource: 'phone_overlap' })).toBeGreaterThan(0);
    jest.setSystemTime(new Date('2026-10-09T20:00:00Z'));
    expect(worker.windowDelayMs(broadcast, channel, { phoneE164: '12125551234', timezoneSource: 'phone_overlap' })).toBe(0);
    jest.setSystemTime(new Date('2026-10-09T12:30:00Z'));
    expect(worker.windowDelayMs(broadcast, channel, india)).toBe(15 * 60 * 60_000);
    expect(worker.windowDelayMs(broadcast, { ...channel, startTime: null, endTime: null }, india)).toBe(0);
    expect(worker.windowDelayMs(broadcast, { ...channel, startTime: '00:00', endTime: '23:59' }, india)).toBe(0);
  });

  it('preserves the rate limiter for unofficial WhatsApp broadcasts', async () => {
    broadcast.broadcastType = 'evolution';
    jest.spyOn(worker, 'nextSendable').mockResolvedValue({
      id: 'recipient',
      variantIndex: 0,
      phoneE164: '919999999999',
    });
    const normalize = require('../utils/broadcast-normalize.util.js');
    jest
      .spyOn(normalize, 'normalizeBroadcastVariants')
      .mockReturnValue([{ body: 'Offer', productId: null }]);
    await worker.processLocked(data);
    expect(rateLimiter.checkRateLimit).toHaveBeenCalled();
    expect(sendTemplateBatch).not.toHaveBeenCalled();
    expect(broadcastsService.enqueueInstance).toHaveBeenCalledWith(
      'org',
      'broadcast',
      'instance',
      60_000,
    );
    jest.restoreAllMocks();
  });
});
