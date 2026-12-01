jest.mock('../leads/leads.service.js', () => ({ LeadsService: class {} }));
jest.mock('../ai/services/ai-core.service.js', () => ({
  AiCoreService: class {},
}));
jest.mock('../evolution/services/whatsapp-instances.service.js', () => ({
  WhatsappInstancesService: class {},
}));
import { BroadcastsService } from './broadcasts.service.js';

describe('DoubleTick broadcast audience and channel policy', () => {
  let service: any;
  beforeEach(() => {
    service = new BroadcastsService(
      {} as any,
      {} as any,
      { peekUsage: jest.fn().mockResolvedValue({ currentUsage: 0 }) } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'listDoubletickInstances').mockResolvedValue([
      {
        id: 'instance',
        name: 'DoubleTick',
        provider: 'doubletick',
        hasApiKey: true,
      },
    ]);
  });

  it('ignores sending gaps but preserves working windows and daily caps', async () => {
    const [channel] = await service.loadSelectedDoubletick('org', [
      {
        whatsappInstanceId: 'instance',
        gapMinSeconds: 20,
        gapMaxSeconds: 30,
        startTime: '09:00',
        endTime: '18:00',
        maxPerDay: 1000,
      },
    ]);
    expect(channel).toMatchObject({
      gapMinSeconds: 0,
      gapMaxSeconds: 0,
      maxPerDay: 1000,
      startTime: '09:00',
      endTime: '18:00',
    });
  });

  it('rejects malformed working hours rather than silently sending without a window', async () => {
    await expect(
      service.loadSelectedDoubletick('org', [
        { whatsappInstanceId: 'instance', startTime: '9 AM', endTime: '19:00' },
      ]),
    ).rejects.toThrow('HH:MM');
  });

  it('previews all 50,000 eligible recipients without a CRM quota or truncation', async () => {
    jest.spyOn(service, 'buildAudience').mockResolvedValue({
      totalMatched: 50_000,
      recipients: Array.from({ length: 50_000 }, () => ({ status: 'pending' })),
      assignedCounts: new Map([['instance', 50_000]]),
      assignedPreferred: new Map(),
      assignedRoundRobin: new Map(),
      skipReasons: {},
      tzHistogram: {},
    });
    const quota = jest.spyOn(service, 'remainingQuota');
    const preview = await service.previewUnsafe('org', {
      broadcastType: 'doubletick_template',
      channels: [{ whatsappInstanceId: 'instance' }],
    });
    expect(preview.sendable).toBe(50_000);
    expect(preview.truncated).toBe(false);
    expect(preview.byInstance[0]).toMatchObject({
      quota: null,
      overQuota: false,
    });
    expect(quota).not.toHaveBeenCalled();
  });

  it('requests an unlimited ID snapshot for DoubleTick', async () => {
    service.leadsService.listIds = jest
      .fn()
      .mockResolvedValue({ ids: [], total: 0 });
    jest.spyOn(service, 'listEvolutionInstances').mockResolvedValue([]);
    await service.buildAudience(
      'org',
      [{ id: 'instance', provider: 'doubletick' }],
      {},
      null,
      'strict',
      'Asia/Kolkata',
    );
    expect(service.leadsService.listIds).toHaveBeenCalledWith(
      'org',
      expect.anything(),
      { max: null },
    );
  });

  it('rejects media overrides incompatible with the approved template', async () => {
    jest.spyOn(service, 'getDoubletickTemplates').mockResolvedValue({
      templates: [{ name: 'offer', language: 'en', headerType: 'IMAGE' }],
    });
    await expect(
      service.createUnsafe('org', 'user', {
        name: 'Broadcast',
        broadcastType: 'doubletick_template',
        templateName: 'offer',
        channels: [{ whatsappInstanceId: 'instance' }],
        templateHeader: {
          type: 'VIDEO',
          mediaUrl: 'https://example.com/movie.mp4',
        },
      }),
    ).rejects.toThrow('Header must match the selected approved template');
  });

  it('reports the Gulf broadcast skip breakdown, including cancelled recipients', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      {
        broadcastId: 'gulf',
        status: 'skipped',
        skipReason: 'no_phone',
        error: null,
        count: 66,
      },
      {
        broadcastId: 'gulf',
        status: 'skipped',
        skipReason: 'blocked',
        error: null,
        count: 40,
      },
      {
        broadcastId: 'gulf',
        status: 'skipped',
        skipReason: 'cancelled',
        error: null,
        count: 9894,
      },
      {
        broadcastId: 'other',
        status: 'skipped',
        skipReason: null,
        error: null,
        count: 2,
      },
      {
        broadcastId: 'other',
        status: 'sent',
        skipReason: null,
        error: null,
        count: 3,
      },
      {
        broadcastId: 'other',
        status: 'pending',
        skipReason: null,
        error: null,
        count: 4,
      },
      {
        broadcastId: 'other',
        status: 'pending',
        skipReason: null,
        error: 'Provider rate limit reached; waiting to retry',
        count: 1,
      },
      {
        broadcastId: 'other',
        status: 'failed',
        skipReason: null,
        error: null,
        count: 5,
      },
    ]);
    service.db = {
      db: { select: () => ({ from: () => ({ where: () => ({ groupBy }) }) }) },
    };
    const stats = await service.statsFor(['gulf', 'other', 'empty']);
    expect(stats.get('gulf')).toEqual({
      total: 10000,
      pending: 0,
      sent: 0,
      failed: 0,
      skipped: 10000,
      skipReasons: { no_phone: 66, blocked: 40, cancelled: 9894 },
      rateLimited: 0,
      failedReasons: {},
    });
    expect(stats.get('other')).toEqual({
      total: 15,
      pending: 5,
      sent: 3,
      failed: 5,
      skipped: 2,
      skipReasons: { unknown: 2 },
      rateLimited: 1,
      failedReasons: { 'Unknown error': 5 },
    });
    expect(stats.get('empty').skipReasons).toEqual({});
    expect(stats.get('empty').failedReasons).toEqual({});
    expect(groupBy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('buckets different failed-send errors separately', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      {
        broadcastId: 'b1',
        status: 'failed',
        skipReason: null,
        error: 'Template not approved',
        count: 3,
      },
      {
        broadcastId: 'b1',
        status: 'failed',
        skipReason: null,
        error: 'Invalid recipient phone number',
        count: 2,
      },
    ]);
    service.db = {
      db: { select: () => ({ from: () => ({ where: () => ({ groupBy }) }) }) },
    };
    const stats = await service.statsFor(['b1']);
    expect(stats.get('b1').failedReasons).toEqual({
      'Template not approved': 3,
      'Invalid recipient phone number': 2,
    });
    expect(stats.get('b1').failed).toBe(5);
  });

  it('previews an all-skipped audience with its actual reasons', async () => {
    jest.spyOn(service, 'buildAudience').mockResolvedValue({
      totalMatched: 10000,
      recipients: Array.from({ length: 10000 }, () => ({ status: 'skipped' })),
      assignedCounts: new Map(),
      assignedPreferred: new Map(),
      assignedRoundRobin: new Map(),
      skipReasons: { blocked: 40, no_phone: 9960 },
      tzHistogram: {},
    });
    const preview = await service.preview('org', {
      broadcastType: 'doubletick_template',
      channels: [{ whatsappInstanceId: 'instance' }],
    });
    expect(preview).toMatchObject({
      sendable: 0,
      skipped: 10000,
      skipReasons: { blocked: 40, no_phone: 9960 },
    });
  });

  it('rejects starting an all-skipped snapshot before updating or enqueueing', async () => {
    jest.spyOn(service, 'get').mockResolvedValue({
      status: 'draft',
      stats: {
        total: 10000,
        pending: 0,
        sent: 0,
        failed: 0,
        skipped: 10000,
        skipReasons: { blocked: 40, no_phone: 9960 },
      },
    });
    service.db = { db: { update: jest.fn() } };
    const enqueue = jest.spyOn(service, 'enqueueInstance');
    await expect(service.start('org', 'broadcast')).rejects.toThrow(
      'All 10000 recipients were skipped (blocked: 40, no_phone: 9960)',
    );
    expect(service.db.db.update).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('still completes a drained broadcast that sent messages', async () => {
    jest.spyOn(service, 'get').mockResolvedValue({
      status: 'paused',
      stats: {
        total: 2,
        pending: 0,
        sent: 1,
        failed: 0,
        skipped: 1,
        skipReasons: { no_phone: 1 },
      },
    });
    const set = jest
      .fn()
      .mockReturnValue({ where: jest.fn().mockResolvedValue([]) });
    service.db = { db: { update: jest.fn().mockReturnValue({ set }) } };
    await service.start('org', 'broadcast');
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed' }),
    );
  });
});

describe('retry failed recipients', () => {
  let service: any;
  let set: jest.Mock;
  let returned: Array<{ id: string }>;
  let broadcast: any;

  beforeEach(() => {
    returned = [{ id: 'r1' }, { id: 'r2' }];
    // `where` is awaited directly (status update) or followed by `.returning()`.
    set = jest.fn().mockReturnValue({
      where: () => Object.assign(Promise.resolve(), { returning: async () => returned }),
    });
    service = new BroadcastsService(
      { db: { update: () => ({ set }) } } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    broadcast = { id: 'b', status: 'completed', channels: [{ whatsappInstanceId: 'i' }] };
    jest.spyOn(service, 'get').mockImplementation(async () => broadcast);
    jest.spyOn(service, 'start').mockResolvedValue(undefined);
    jest.spyOn(service, 'enqueueAllInstances').mockResolvedValue(undefined);
  });

  it('re-queues failed recipients and reopens a completed broadcast (start() refuses those)', async () => {
    const result = await service.retryFailed('org', 'b');
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', error: null, providerMessageId: null }),
    );
    expect(result.retried).toBe(2);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'running', completedAt: null }),
    );
    expect(service.start).not.toHaveBeenCalled();
    expect(service.enqueueAllInstances).toHaveBeenCalledWith('org', 'b', broadcast.channels);
  });

  it('keeps a running broadcast going and leaves a paused one paused', async () => {
    broadcast.status = 'running';
    await service.retryFailed('org', 'b');
    expect(service.enqueueAllInstances).toHaveBeenCalledWith('org', 'b', broadcast.channels);
    broadcast.status = 'paused';
    service.start.mockClear();
    service.enqueueAllInstances.mockClear();
    await service.retryFailed('org', 'b');
    expect(service.start).not.toHaveBeenCalled();
    expect(service.enqueueAllInstances).not.toHaveBeenCalled();
  });

  it('does nothing to a cancelled broadcast, and does not restart when nothing failed', async () => {
    broadcast.status = 'cancelled';
    await expect(service.retryFailed('org', 'b')).rejects.toThrow('cancelled');
    broadcast.status = 'completed';
    returned = [];
    expect((await service.retryFailed('org', 'b')).retried).toBe(0);
    expect(service.enqueueAllInstances).not.toHaveBeenCalled();
  });
});
