import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { FollowupRateLimiterService } from '../followup-rate-limiter.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';

describe('FollowupRateLimiterService', () => {
  let service: FollowupRateLimiterService;
  const store = new Map<string, string>();

  beforeEach(async () => {
    store.clear();
    const module = await Test.createTestingModule({
      providers: [
        FollowupRateLimiterService,
        {
          provide: RedisService,
          useValue: {
            get: jest.fn(async (k: string) => store.get(k) ?? null),
            getClient: () => ({
              multi: () => {
                const ops: Array<() => void> = [];
                const api: any = {
                  incr: (k: string) => {
                    ops.push(() =>
                      store.set(k, String(Number(store.get(k) || '0') + 1)),
                    );
                    return api;
                  },
                  expire: () => api,
                  set: (k: string, v: string) => {
                    ops.push(() => store.set(k, v));
                    return api;
                  },
                  exec: async () => {
                    ops.forEach((fn) => fn());
                    return [];
                  },
                };
                return api;
              },
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => {
              const map: Record<string, number> = {
                FOLLOWUP_MIN_GAP_SECONDS: 8,
                FOLLOWUP_MAX_PER_HOUR_PER_INSTANCE: 25,
                FOLLOWUP_EVOLUTION_MIN_GAP_SECONDS: 60,
                FOLLOWUP_EVOLUTION_MAX_PER_HOUR: 15,
                FOLLOWUP_EVOLUTION_MAX_PER_DAY: 100,
              };
              return map[key];
            },
          },
        },
      ],
    }).compile();
    service = module.get(FollowupRateLimiterService);
  });

  it('allows first evolution send then blocks within gap', async () => {
    const id = 'evo-inst-1';
    expect((await service.checkRateLimit(id, 'evolution')).allowed).toBe(true);
    await service.recordSend(id, 'evolution');
    const second = await service.checkRateLimit(id, 'evolution');
    expect(second.allowed).toBe(false);
    expect(second.reason).toBe('gap_limit');
    expect(second.backoffMs).toBeGreaterThanOrEqual(60_000);
  });

  it('does not throttle official / DoubleTick followups', async () => {
    const id = 'dt-inst-1';
    for (let i = 0; i < 50; i++) {
      expect((await service.checkRateLimit(id, 'official')).allowed).toBe(true);
      await service.recordSend(id, 'official');
    }
    expect((await service.checkRateLimit(id, 'official')).allowed).toBe(true);
  });

  it('default channel is official (immediate) — Instagram/Messenger path', async () => {
    const id = 'ig-or-msngr';
    for (let i = 0; i < 30; i++) {
      expect((await service.checkRateLimit(id)).allowed).toBe(true);
      await service.recordSend(id);
    }
  });

  it('hour-cap parks until next UTC hour (not random 20–60m)', async () => {
    const id = 'evo-hour';
    for (let i = 0; i < 15; i++) {
      await service.recordSend(id, 'evolution');
    }
    const blocked = await service.checkRateLimit(id, 'evolution');
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('hour_limit');
    expect(blocked.backoffMs).toBeGreaterThan(0);
    expect(blocked.backoffMs).toBeLessThanOrEqual(61 * 60 * 1000);
  });

  it('uses separate keys so official and evolution do not share last_sent', async () => {
    const id = 'same-id';
    await service.recordSend(id, 'official');
    // Evolution should still be allowed immediately (different redis key space)
    expect((await service.checkRateLimit(id, 'evolution')).allowed).toBe(true);
  });

  it('blocks evolution after daily cap', async () => {
    const id = 'evo-day';
    for (let i = 0; i < 100; i++) {
      await service.recordSend(id, 'evolution');
    }
    const blocked = await service.checkRateLimit(id, 'evolution');
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('day_limit');
  });

  it('honors per-instance hour override on evolution', async () => {
    const id = 'evo-override';
    await service.recordSend(id, 'evolution', { maxPerHour: 2 });
    await service.recordSend(id, 'evolution', { maxPerHour: 2 });
    const blocked = await service.checkRateLimit(id, 'evolution', {
      maxPerHour: 2,
      minGapSeconds: 1,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('hour_limit');
  });

  it('throttles official when instance sets a cap', async () => {
    const id = 'dt-capped';
    const overrides = { maxPerHour: 3, minGapSeconds: 1 };
    await service.recordSend(id, 'official', overrides);
    await service.recordSend(id, 'official', overrides);
    await service.recordSend(id, 'official', overrides);
    const blocked = await service.checkRateLimit(id, 'official', overrides);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('hour_limit');
  });

  it('keeps broadcast quota off the evolution follow-up counters', async () => {
    const id = 'evo-shared';
    for (let i = 0; i < 5; i++) {
      await service.recordSend(id, 'evolution');
    }
    const broadcastLimits = {
      minGapSeconds: 20,
      maxPerHour: 0,
      maxPerDay: 1440,
    };
    const check = await service.checkRateLimit(id, 'broadcast', broadcastLimits);
    expect(check.allowed).toBe(true);
    await service.recordSend(id, 'broadcast', broadcastLimits);
    const evoUsage = await service.peekUsage(id, 'evolution');
    const bcUsage = await service.peekUsage(id, 'broadcast');
    expect(evoUsage.dayCount).toBe(5);
    expect(bcUsage.dayCount).toBe(1);
  });
});
