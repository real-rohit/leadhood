import { PhoneCallEventsService } from '../phone-call-events.service.js';

/** Phones change hands: calls before a new account signs in are not its own. */
describe('deviceCallFloor', () => {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK' as const;
    }),
  };
  const service = new PhoneCallEventsService({} as any, undefined, redis as any);

  beforeEach(() => store.clear());

  it('first account on a phone keeps its history', async () => {
    expect(await service.deviceCallFloor('org', 'saurabh', 'vivo')).toBeNull();
    expect(await service.deviceCallFloor('org', 'saurabh', 'vivo')).toBeNull();
  });

  it('a different account only gets calls after it signed in on that phone', async () => {
    await service.deviceCallFloor('org', 'saurabh', 'vivo');
    const before = Date.now();
    const floor = await service.deviceCallFloor('org', 'priyanka', 'vivo');
    expect(floor).toBeGreaterThanOrEqual(before);
    expect(
      PhoneCallEventsService.beforeDeviceFloor(floor, new Date(before - 3_600_000)),
    ).toBe(true);
    expect(PhoneCallEventsService.beforeDeviceFloor(floor, new Date())).toBe(false);
    // Her own phone is unaffected.
    expect(await service.deviceCallFloor('org', 'priyanka', 'oppo')).toBeNull();
  });

  it('no device id or no redis means no filtering', async () => {
    expect(await service.deviceCallFloor('org', 'u', '')).toBeNull();
    const bare = new PhoneCallEventsService({} as any);
    expect(await bare.deviceCallFloor('org', 'u', 'vivo')).toBeNull();
  });
});
