/**
 * Taking credits from top-up packs is retried; what still fails is written to the owed ledger
 * (ai_credit_adjustments, period topup_owed; Redis when the database is down too) and the next
 * deduction takes it. Fake DB + fake Redis.
 */
import { AiCreditsService, TOPUP_OWED_PERIOD } from './ai-credits.service.js';
import {
  aiCreditAdjustments,
  aiCreditTopups,
} from '../../../core/database/schema/ai_credits.js';
import { DEFAULT_AI_CREDITS } from '../utils/ai-credits.util.js';

const ORG = 'org-top';

function setup(
  opts: { packs?: number[]; failUpdates?: number; failInserts?: boolean } = {},
) {
  const packs = (opts.packs ?? [10]).map((left, i) => ({ id: `p${i}`, left }));
  const ledger: number[] = [];
  let failUpdates = opts.failUpdates ?? 0;
  const store = new Map<string, string>();

  const sumLedger = () => ledger.reduce((a, b) => a + b, 0);
  const db = {
    db: {
      select: jest.fn(() => ({
        from: (table: unknown) => ({
          where: () => {
            const rows =
              table === aiCreditAdjustments
                ? [{ n: String(sumLedger()) }]
                : table === aiCreditTopups
                  ? [{ n: String(packs.reduce((a, p) => a + p.left, 0)) }]
                  : [{ n: '0' }];
            const q: any = Promise.resolve(rows);
            q.orderBy = () => ({
              limit: async () =>
                packs
                  .filter((p) => p.left > 0)
                  .map((p) => ({ id: p.id, left: p.left.toFixed(4) })),
            });
            return q;
          },
        }),
      })),
      update: jest.fn(() => ({
        // The service sets credits_left = credits_left - <take> (guarded); the fake applies <take>
        // to the oldest pack that still has credits.
        set: (s: any) => ({
          where: () => ({
            returning: async () => {
              if (failUpdates > 0) {
                failUpdates -= 1;
                throw new Error('connection terminated');
              }
              const take = parseFloat(
                String(
                  s.creditsLeft.queryChunks.find(
                    (c: any) => typeof c === 'string' && /^\d/.test(c),
                  ) ?? '0',
                ),
              );
              const p = packs.find((x) => x.left > 0)!;
              p.left = Math.round((p.left - take) * 10_000) / 10_000;
              return [{ id: p.id }];
            },
          }),
        }),
      })),
      insert: jest.fn(() => ({
        values: async (v: any) => {
          if (opts.failInserts) throw new Error('db down');
          expect(v.period).toBe(TOPUP_OWED_PERIOD);
          ledger.push(parseFloat(v.credits));
        },
      })),
    },
  };

  const client = {
    exists: jest.fn(async (k: string) => (store.has(k) ? 1 : 0)),
    set: jest.fn(async (k: string, v: string, ...rest: unknown[]) => {
      if (rest.includes('NX') && store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    incrbyfloat: jest.fn(async (k: string, n: number) => {
      const v = (parseFloat(store.get(k) ?? '0') || 0) + n;
      store.set(k, String(v));
      return String(v);
    }),
  };
  const redis = {
    getClient: () => client,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => store.set(k, v)),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
  };
  const platform = {
    credits: jest.fn(async () => ({ ...DEFAULT_AI_CREDITS, enabled: true })),
  };
  const svc = new AiCreditsService(
    db as any,
    redis as any,
    platform as any,
    {} as any,
  );
  svc.retryDelaysMs = [0, 0];
  return {
    svc,
    packs,
    ledger,
    store,
    db,
    setFailUpdates: (n: number) => (failUpdates = n),
  };
}

describe('takeFromTopups', () => {
  it('a passing deduction takes the credits once, nothing owed', async () => {
    const { svc, packs, ledger, store } = setup({ packs: [10] });
    await svc.takeFromTopups(ORG, 3);
    expect(packs[0].left).toBe(7);
    expect(ledger).toEqual([]);
    expect(store.has(`ai:credits:owedflag:${ORG}`)).toBe(false);
  });

  it('a failing update is retried and then succeeds: nothing owed', async () => {
    const { svc, packs, ledger, db } = setup({ packs: [10], failUpdates: 2 });
    await svc.takeFromTopups(ORG, 4);
    expect(packs[0].left).toBe(6);
    expect(ledger).toEqual([]);
    expect(db.db.update).toHaveBeenCalledTimes(3);
  });

  it('still failing after 3 tries: the amount is owed, the balance drops at once, the next deduction takes it', async () => {
    const { svc, packs, ledger, store, setFailUpdates } = setup({
      packs: [10],
      failUpdates: 3,
    });
    await svc.takeFromTopups(ORG, 4);
    expect(packs[0].left).toBe(10);
    expect(ledger).toEqual([4]);
    expect(store.get(`ai:credits:owedflag:${ORG}`)).toBe('1');
    expect(await svc.owedTotal(ORG)).toBe(4);
    // The page / checks see the owed credits as already used (10 in the pack − 4 owed).
    const st = await svc.status(ORG, {
      settings: { subscription: { plan: 'pro' } },
    });
    expect(st.balance.topupLeft).toBe(6);

    // Next call: 1 more credit beyond the plan → 4 owed + 1 taken, ledger settled.
    setFailUpdates(0);
    await svc.takeFromTopups(ORG, 1);
    expect(packs[0].left).toBe(5);
    expect(ledger.reduce((a, b) => a + b, 0)).toBe(0);
    expect(store.has(`ai:credits:owedflag:${ORG}`)).toBe(false);
  });

  it('record() settles owed credits even when the next call fits in the plan', async () => {
    const { svc, packs, ledger } = setup({ packs: [10], failUpdates: 3 });
    await svc.takeFromTopups(ORG, 2);
    expect(ledger).toEqual([2]);
    jest.spyOn(svc as any, 'alertIfNeeded').mockResolvedValue(undefined);
    jest.spyOn(svc as any, 'allowance').mockResolvedValue(1000);
    await svc.record(ORG, 0.5, 'platform');
    expect(packs[0].left).toBe(8);
    expect(ledger.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('database down for the ledger too: the owed amount is kept in Redis and taken later', async () => {
    const { svc, packs, store, setFailUpdates } = setup({
      packs: [10],
      failUpdates: 3,
      failInserts: true,
    });
    await svc.takeFromTopups(ORG, 3);
    expect(parseFloat(store.get(`ai:credits:owed:${ORG}`)!)).toBe(3);
    expect(await svc.owedTotal(ORG)).toBe(3);
    setFailUpdates(0);
    await svc.takeFromTopups(ORG, 0);
    expect(packs[0].left).toBe(7);
    expect(parseFloat(store.get(`ai:credits:owed:${ORG}`)!)).toBe(0);
  });

  it('empty packs owe nothing (the balance check let that call through, as before)', async () => {
    const { svc, ledger } = setup({ packs: [] });
    await svc.takeFromTopups(ORG, 5);
    expect(ledger).toEqual([]);
  });
});
