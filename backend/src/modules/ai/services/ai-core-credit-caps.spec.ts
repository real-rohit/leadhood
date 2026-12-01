/**
 * AI spend limits in credits (owner 2026-11-25): the check stays in USD, the cap is the owner's
 * credit number turned into USD at today's rate. Covers the trip point, a rate change, old USD-only
 * settings and that one workspace's limit and spend never touch another's.
 */
import { AiCoreService } from './ai-core.service.js';
import { getSpendCapRedisKey } from '../utils/ai-spend-cap.util.js';

function service(settingsByOrg: Record<string, Record<string, unknown>>, spendByKey: Record<string, string>) {
  let currentOrg = '';
  const where = jest.fn(async () => [{ settings: { aiSettings: settingsByOrg[currentOrg] || {} } }]);
  const db = { db: { select: jest.fn(() => ({ from: () => ({ where }) })) } } as any;
  const redis = {
    getClient: () => ({
      get: jest.fn(async (k: string) => spendByKey[k] ?? null),
      set: jest.fn(async () => 'OK'),
    }),
  } as any;
  const svc = new AiCoreService(redis, db, { emit: jest.fn() } as any, {} as any);
  const anySvc = svc as any;
  anySvc.assertCreditsAvailable = jest.fn(async () => undefined);
  anySvc.agentOnboarding = jest.fn(async () => false);
  anySvc.notifyOwnersAndAdmins = jest.fn(async () => undefined);
  const updateSettings = jest.spyOn(svc, 'updateSettings').mockResolvedValue({} as any);
  let rate = 100;
  jest.spyOn(svc, 'estimateCredits').mockImplementation(async (usd: number) => usd * rate);
  const check = (org: string) => {
    currentOrg = org;
    return anySvc.assertSpendCapNotExceeded(org, 'general_chat') as Promise<void>;
  };
  return { svc, check, updateSettings, setRate: (r: number) => (rate = r) };
}

const dayKey = (org: string) => getSpendCapRedisKey(org);

describe('AI spend limits in credits', () => {
  it('trips at the credit amount and says credits', async () => {
    const { check, updateSettings } = service(
      { a: { dailySpendCapCredits: 500, dailySpendCapUsd: 5 } },
      { [dayKey('a')]: '4.99' },
    );
    await expect(check('a')).resolves.toBeUndefined();

    const { check: check2, updateSettings: upd2 } = service(
      { a: { dailySpendCapCredits: 500, dailySpendCapUsd: 5 } },
      { [dayKey('a')]: '5' },
    );
    await expect(check2('a')).rejects.toMatchObject({
      name: 'AiSpendCapExceededError',
      scope: 'day',
      capUsd: 5,
      capCredits: 500,
      message: expect.stringContaining("Today's 500-credit AI limit is used up"),
    });
    expect(upd2).toHaveBeenCalledWith('a', expect.objectContaining({ spendCapPausedScope: 'day' }));
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('a rate change keeps the credit number: 500 credits at 125/USD trips at $4', async () => {
    const { check, setRate } = service(
      { a: { dailySpendCapCredits: 500, dailySpendCapUsd: 5 } },
      { [dayKey('a')]: '4.2' },
    );
    setRate(125);
    await expect(check('a')).rejects.toMatchObject({ capUsd: 4, capCredits: 500 });
  });

  it('old USD-only settings keep working', async () => {
    const { check } = service({ a: { dailySpendCapUsd: 2 } }, { [dayKey('a')]: '2.5' });
    await expect(check('a')).rejects.toMatchObject({ capUsd: 2, capCredits: 200 });
  });

  it("one workspace's limit and spend never stop another", async () => {
    const { check, updateSettings } = service(
      {
        a: { dailySpendCapCredits: 100, dailySpendCapUsd: 1 },
        b: { dailySpendCapCredits: 10_000, dailySpendCapUsd: 100 },
        c: {},
      },
      { [dayKey('a')]: '0.5', [dayKey('b')]: '1.5', [dayKey('c')]: '999' },
    );
    // b spent more than a's limit, but b's own limit is far away.
    await expect(check('b')).resolves.toBeUndefined();
    // c has no limit at all.
    await expect(check('c')).resolves.toBeUndefined();
    // a is under its own limit even though b and c spent more.
    await expect(check('a')).resolves.toBeUndefined();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('a per-service credit limit stops only that service', async () => {
    const { check } = service(
      { a: { serviceDailyCapCredits: { replies: 50 }, serviceDailyCapUsd: { replies: 0.5 } } },
      { [`${dayKey('a')}:replies`]: '0.6' },
    );
    await expect(check('a')).rejects.toMatchObject({ scope: 'replies', capCredits: 50 });
  });
});
