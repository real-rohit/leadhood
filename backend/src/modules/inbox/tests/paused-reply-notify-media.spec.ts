import { InboxService } from '../inbox.service.js';

describe('paused-chat ping waits for a downloading picture', () => {
  function makeService() {
    const store = new Map<string, string>();
    const redisService = {
      setIfNotExists: jest.fn(async (k: string, v: string) => {
        if (store.has(k)) return false;
        store.set(k, v);
        return true;
      }),
      get: jest.fn(async (k: string) => store.get(k) ?? null),
      del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    };
    const service = Object.create(InboxService.prototype) as any;
    Object.assign(service, {
      redisService,
      logger: { warn: jest.fn(), log: jest.fn() },
    });
    const notify = jest
      .spyOn(service, 'notifyAgentCustomerReplyWhilePaused')
      .mockResolvedValue(undefined);
    return { service, notify, redisService };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('parks once, then the settled event pings once with the stored photo', async () => {
    const { service, notify } = makeService();
    expect(await service.parkReplyNotifyUntilMediaSettles('org-1', 'conv-1', '[image]')).toBe(true);
    // A second inbound while the first picture is still downloading does not park twice.
    expect(await service.parkReplyNotifyUntilMediaSettles('org-1', 'conv-1', '[image]')).toBe(false);

    await service.onInboundMediaSettledNotify({ conversationId: 'conv-1' });
    await service.onInboundMediaSettledNotify({ conversationId: 'conv-1' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('org-1', 'conv-1', '[image]', { mediaSettled: true });
  });

  it('the fallback timer pings when the settled event never comes', async () => {
    const { service, notify } = makeService();
    await service.parkReplyNotifyUntilMediaSettles('org-1', 'conv-2', '[image]');
    expect(notify).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(3 * 60 * 1000);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('a redis failure means no parking — the caller pings as before', async () => {
    const { service, redisService } = makeService();
    redisService.setIfNotExists.mockRejectedValueOnce(new Error('down'));
    expect(await service.parkReplyNotifyUntilMediaSettles('org-1', 'conv-3', '[image]')).toBe(false);
  });
});
