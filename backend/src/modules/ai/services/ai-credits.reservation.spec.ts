/**
 * The credit check before a paid call reserves atomically (Redis script), so parallel calls for
 * one org cannot overdraw. Runs the real scripts on a throw-away redis-server (or REDIS_URL in CI);
 * skipped when neither is reachable. The service-level wiring is also tested with a fake client.
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import Redis from 'ioredis';
import { AiCreditsService } from './ai-credits.service.js';
import {
  DEFAULT_AI_CREDITS,
  creditsForCostUsd,
  type AiCreditsSettings,
} from '../utils/ai-credits.util.js';
import {
  DEFAULT_CALL_RESERVE_USD,
  RESERVE_CREDITS_LUA,
  SETTLE_CREDITS_LUA,
  creditReservationKey,
  parseReserveReply,
  reservationField,
} from '../utils/ai-credit-reservation.util.js';

const ORG = 'org-resv';
const USED = 'ai:credits:used:test';
const TOPUP = 'ai:credits:topup:test';

let server: ChildProcess | null = null;
let client: Redis | null = null;

async function connect(url: string): Promise<Redis | null> {
  const c = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    connectTimeout: 800,
    retryStrategy: () => null,
  });
  c.on('error', () => undefined);
  try {
    await c.connect();
    await c.ping();
    return c;
  } catch {
    c.disconnect();
    return null;
  }
}

beforeAll(async () => {
  const hasServer = spawnSync('redis-server', ['--version']).status === 0;
  if (hasServer) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    server = spawn(
      'redis-server',
      ['--port', String(port), '--save', '', '--appendonly', 'no'],
      { stdio: 'ignore' },
    );
    for (let i = 0; i < 40 && !client; i++) {
      await new Promise((r) => setTimeout(r, 50));
      client = await connect(`redis://127.0.0.1:${port}`);
    }
  }
  if (!client && process.env.REDIS_URL)
    client = await connect(process.env.REDIS_URL);
});

afterAll(async () => {
  client?.disconnect();
  server?.kill();
});

beforeEach(async () => {
  if (client) await client.del(creditReservationKey(ORG), USED, TOPUP);
});

const reserve = (
  field: string,
  need: number,
  amount: number,
  allowance: number,
  opts: { now?: number; ttl?: number } = {},
) => {
  const now = opts.now ?? Date.now();
  return client!
    .eval(
      RESERVE_CREDITS_LUA,
      3,
      creditReservationKey(ORG),
      USED,
      TOPUP,
      field,
      String(need),
      amount.toFixed(4),
      String(now + (opts.ttl ?? 60_000)),
      String(now),
      String(allowance),
      '0',
      '0',
      '600000',
    )
    .then(parseReserveReply);
};
const settle = (op: string, credits: number, now = Date.now()) =>
  client!.eval(
    SETTLE_CREDITS_LUA,
    1,
    creditReservationKey(ORG),
    op,
    String(credits),
    String(now),
  );

const itRedis = (name: string, fn: () => Promise<void>) =>
  it(name, async () => {
    if (!client) return console.warn(`skipped (no Redis): ${name}`);
    await fn();
  });

describe('reservation scripts (real Redis)', () => {
  itRedis(
    'parallel calls cannot overdraw: with 3 credits left only 3 one-credit calls get through',
    async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          reserve(reservationField('call', 'chat_reply', `c${i}`), 0, 1, 3),
        ),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(3);
    },
  );

  itRedis(
    'a job estimate needs that much free; reserved credits are not free',
    async () => {
      expect(
        (
          await reserve(
            reservationField('job', 'studio_render', 'j1'),
            8,
            8,
            10,
          )
        ).ok,
      ).toBe(true);
      expect(
        (
          await reserve(
            reservationField('job', 'studio_render', 'j2'),
            5,
            5,
            10,
          )
        ).ok,
      ).toBe(false);
      const call = await reserve(
        reservationField('call', 'chat_reply', 'c1'),
        0,
        1,
        10,
      );
      expect(call).toMatchObject({ ok: true, available: 2, reserved: 8 });
    },
  );

  itRedis(
    'the used counter and top-ups are read inside the script',
    async () => {
      await client!.set(USED, '9.5');
      await client!.set(TOPUP, '2');
      // allowance 10: plan left 0.5 + top-ups 2 = 2.5
      expect(
        (await reserve(reservationField('call', 'x', 'a'), 3, 3, 10)).ok,
      ).toBe(false);
      expect(
        await reserve(reservationField('call', 'x', 'b'), 2, 2, 10),
      ).toMatchObject({ ok: true, available: 2.5 });
    },
  );

  itRedis(
    'settle removes the call reservation of that operation and draws job estimates down',
    async () => {
      await reserve(reservationField('job', 'studio_render', 'j'), 6, 6, 100);
      await reserve(reservationField('call', 'chat_reply', 'c'), 0, 1, 100);
      await reserve(reservationField('call', 'embedding', 'e'), 0, 1, 100);
      expect(await settle('chat_reply', 2)).toEqual([1, '2']);
      const left = await client!.hgetall(creditReservationKey(ORG));
      expect(Object.keys(left).sort()).toEqual([
        'call|embedding|e',
        'job|studio_render|j',
      ]);
      expect(left['job|studio_render|j'].startsWith('4.0000|')).toBe(true);
      // A job drawn to 0 is gone.
      await settle('embedding', 10);
      expect(await client!.hgetall(creditReservationKey(ORG))).toEqual({});
    },
  );

  itRedis(
    'an expired reservation (failed call that never logged) frees itself',
    async () => {
      const t = Date.now();
      expect(
        (
          await reserve(reservationField('call', 'x', 'a'), 0, 3, 3, {
            now: t,
            ttl: 1000,
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await reserve(reservationField('call', 'x', 'b'), 0, 1, 3, {
            now: t + 10,
          })
        ).ok,
      ).toBe(false);
      expect(
        (
          await reserve(reservationField('call', 'x', 'c'), 0, 1, 3, {
            now: t + 2000,
          })
        ).ok,
      ).toBe(true);
    },
  );
});

/** AiCreditsService with a fake DB (allowance from settings, 0 used, no top-ups). */
function makeService(
  opts: {
    exempt?: boolean;
    evalImpl?: (...a: any[]) => any;
    grant?: number;
  } = {},
) {
  const settings: AiCreditsSettings = {
    ...DEFAULT_AI_CREDITS,
    enabled: true,
    exemptOrgIds: opts.exempt ? [ORG] : [],
    onboarding: { ...DEFAULT_AI_CREDITS.onboarding, enabled: false },
  };
  const evalFn = jest.fn(opts.evalImpl ?? (async () => [1, '10', '0']));
  const redis = {
    getClient: () => ({ eval: evalFn }),
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => 1),
  };
  const db = {
    db: {
      select: jest.fn(() => ({
        from: () => ({ where: async () => [{ n: '0', settings: {} }] }),
      })),
    },
  };
  const platform = { credits: jest.fn(async () => settings) };
  const svc = new AiCreditsService(
    db as any,
    redis as any,
    platform as any,
    {} as any,
  );
  return { svc, evalFn, settings };
}

describe('assertCanSpend with a reservation', () => {
  it('reserves the default call amount for a normal call', async () => {
    const { svc, evalFn, settings } = makeService();
    await svc.assertCanSpend(
      ORG,
      'platform',
      { subscription: { plan: 'pro' } },
      0,
      'chat_reply',
      'call',
    );
    expect(evalFn).toHaveBeenCalledTimes(1);
    const args = evalFn.mock.calls[0];
    expect(args[0]).toBe(RESERVE_CREDITS_LUA);
    expect(args[5]).toMatch(/^call\|chat_reply\|/);
    expect(args[7]).toBe(
      creditsForCostUsd(DEFAULT_CALL_RESERVE_USD, settings).toFixed(4),
    );
  });

  it('a refused reservation (another call took the last credits) throws the credits error', async () => {
    const { svc } = makeService({ evalImpl: async () => [0, '0', '5'] });
    await expect(
      svc.assertCanSpend(ORG, 'platform', {}, 0, 'chat_reply', 'call'),
    ).rejects.toMatchObject({
      name: 'AiSpendCapExceededError',
      scope: 'credits',
    });
  });

  it('exempt orgs and BYOK never reserve and are never blocked', async () => {
    const exempt = makeService({
      exempt: true,
      evalImpl: async () => [0, '0', '0'],
    });
    await expect(
      exempt.svc.assertCanSpend(ORG, 'platform', {}, 0, 'chat_reply', 'call'),
    ).resolves.toBeUndefined();
    expect(exempt.evalFn).not.toHaveBeenCalled();
    const byok = makeService({ evalImpl: async () => [0, '0', '0'] });
    await expect(
      byok.svc.assertCanSpend(ORG, 'byok', {}, 0, 'chat_reply', 'call'),
    ).resolves.toBeUndefined();
    expect(byok.evalFn).not.toHaveBeenCalled();
  });

  it('a plain check (no reserve) and a Redis outage never reserve / never block', async () => {
    const plain = makeService();
    await plain.svc.assertCanSpend(ORG, 'platform', {}, 0, 'chat_reply');
    expect(plain.evalFn).not.toHaveBeenCalled();
    const down = makeService({
      evalImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    await expect(
      down.svc.assertCanSpend(ORG, 'platform', {}, 0, 'chat_reply', 'call'),
    ).resolves.toBeUndefined();
  });

  it('settleReservation runs the settle script and never throws', async () => {
    const { svc, evalFn } = makeService({
      evalImpl: async () => {
        throw new Error('down');
      },
    });
    await expect(
      svc.settleReservation(ORG, 'chat_reply', 1.5),
    ).resolves.toBeUndefined();
    expect(evalFn.mock.calls[0][0]).toBe(SETTLE_CREDITS_LUA);
    expect(evalFn.mock.calls[0].slice(2, 5)).toEqual([
      creditReservationKey(ORG),
      'chat_reply',
      '1.5',
    ]);
  });
});
