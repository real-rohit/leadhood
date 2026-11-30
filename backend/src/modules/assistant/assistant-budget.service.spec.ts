import {
  AssistantBudgetExceededError,
  AssistantBudgetService,
  DEFAULT_MEMBER_DAILY_USD,
  DEFAULT_ORG_DAILY_USD,
  MEMBER_BUDGET_MESSAGE,
  ORG_BUDGET_MESSAGE,
  resolveCapUsd,
} from './assistant-budget.service.js';

const USER = 'u-1';
const ADMINS = [{ userId: 'owner-1' }, { userId: 'admin-1' }];
let orgSeq = 0;

/** A drizzle-ish select chain: awaitable after where(), with an optional limit(). */
function chain(rows: unknown[]) {
  const tail = {
    limit: async () => rows,
    then: (res: (v: unknown[]) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(rows).then(res, rej),
  };
  return { from: () => ({ where: () => tail }) };
}

function setup(
  assistantWatch: Record<string, unknown> | undefined = undefined,
) {
  // A fresh org id per test: loadOrgTimezone caches by org for a minute.
  const org = `org-${++orgSeq}`;
  const store = new Map<string, string>();
  const client = {
    incrbyfloat: jest.fn(async (k: string, v: number) => {
      const next = (Number(store.get(k)) || 0) + v;
      store.set(k, String(next));
      return String(next);
    }),
    expire: jest.fn(async () => 1),
  };
  const redis = {
    getClient: () => client,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    setIfNotExists: jest.fn(async (k: string, v: string) => {
      if (store.has(k)) return false;
      store.set(k, v);
      return true;
    }),
  };
  const settingsRow = [
    { settings: { timezone: 'Asia/Kolkata', assistantWatch } },
  ];
  const db = {
    select: jest.fn((shape: Record<string, unknown>) =>
      chain('userId' in shape ? ADMINS : settingsRow),
    ),
  };
  const notifications = {
    createNotification: jest.fn((..._args: unknown[]): Promise<unknown> =>
      Promise.resolve({}),
    ),
  };
  const service = new AssistantBudgetService(
    { db } as any,
    redis as any,
    notifications as any,
  );
  return { service, store, client, redis, notifications, org };
}

const dayKeys = (store: Map<string, string>, prefix: string) =>
  [...store.keys()].filter((k) => k.startsWith(prefix));

describe('resolveCapUsd', () => {
  it('uses the default for unset / junk / negative, 0 as a hard stop, the number otherwise', () => {
    expect(resolveCapUsd(undefined, 2.5)).toBe(2.5);
    expect(resolveCapUsd('abc', 2.5)).toBe(2.5);
    expect(resolveCapUsd(0, 2.5)).toBe(0);
    expect(resolveCapUsd(-1, 2.5)).toBe(2.5);
    expect(resolveCapUsd('1.25', 2.5)).toBe(1.25);
    expect(resolveCapUsd(3, 2.5)).toBe(3);
  });
});

describe('AssistantBudgetService', () => {
  it('ignores usage that is not the AI Agent or has no cost', async () => {
    const { service, client, org } = setup();
    await service.onUsageLogged({
      organizationId: org,
      operationType: 'reply_generation',
      costUsd: 0.5,
    });
    await service.onUsageLogged({
      organizationId: org,
      operationType: 'staff_assistant',
      costUsd: 0,
    });
    await service.onUsageLogged({
      organizationId: org,
      log: { operationType: 'intent_classification', costEstimate: '0.1' },
    });
    expect(client.incrbyfloat).not.toHaveBeenCalled();
  });

  it('adds staff_assistant* costs to the org-day and member-day counters (48h TTL)', async () => {
    const { service, store, client, org } = setup();
    await service.onUsageLogged({
      organizationId: org,
      userId: USER,
      operationType: 'staff_assistant',
      costUsd: 0.01,
    });
    await service.onUsageLogged({
      organizationId: org,
      log: {
        operationType: 'staff_assistant_draft',
        costEstimate: '0.02',
        userId: USER,
      },
    });
    // No user known: only the org counter moves.
    await service.onUsageLogged({
      organizationId: org,
      operationType: 'staff_assistant_memory',
      costUsd: 0.005,
    });

    const [orgKey] = dayKeys(store, `assistant:spend:${org}:20`);
    const [userKey] = dayKeys(store, `assistant:spend:${org}:${USER}:`);
    expect(orgKey).toMatch(
      new RegExp(`^assistant:spend:${org}:\\d{4}-\\d{2}-\\d{2}$`),
    );
    expect(Number(store.get(orgKey))).toBeCloseTo(0.035, 6);
    expect(Number(store.get(userKey))).toBeCloseTo(0.03, 6);
    expect(client.expire).toHaveBeenCalledWith(orgKey, 48 * 3600);
    expect(client.expire).toHaveBeenCalledWith(userKey, 48 * 3600);
  });

  it('getStatus reports spent / cap / remaining with the defaults', async () => {
    const { service, org } = setup();
    await service.record(org, USER, 0.1);
    const s = await service.getStatus(org, USER);
    expect(s.timezone).toBe('Asia/Kolkata');
    expect(s.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(s.org).toEqual({
      spentUsd: 0.1,
      capUsd: DEFAULT_ORG_DAILY_USD,
      remainingUsd: 2.4,
      exceeded: false,
    });
    expect(s.member).toEqual({
      spentUsd: 0.1,
      capUsd: DEFAULT_MEMBER_DAILY_USD,
      remainingUsd: 0.3,
      exceeded: false,
    });
    const other = await service.getStatus(org, 'u-2');
    expect(other.member.spentUsd).toBe(0);
  });

  it('assertAllowed passes under the caps and throws the member message at the member cap', async () => {
    const { service, org, notifications } = setup({
      memberDailyBudgetUsd: 0.1,
    });
    await service.record(org, USER, 0.05);
    await expect(service.assertAllowed(org, USER)).resolves.toBeUndefined();
    await service.record(org, USER, 0.05);
    const err = await service.assertAllowed(org, USER).catch((e) => e);
    expect(err).toBeInstanceOf(AssistantBudgetExceededError);
    expect(err.level).toBe('member');
    expect(err.message).toBe(MEMBER_BUDGET_MESSAGE);
    expect(err.capUsd).toBe(0.1);
    // Another member is still fine; the org cap (default) is far away.
    await expect(service.assertAllowed(org, 'u-2')).resolves.toBeUndefined();
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('org cap: notifies owners/admins once per day and blocks every member', async () => {
    const { service, org, notifications, redis } = setup({
      assistantDailyUsd: 1,
    });
    await service.record(org, USER, 0.6);
    expect(notifications.createNotification).not.toHaveBeenCalled();
    await service.record(org, 'u-2', 0.5); // crosses 1.00
    expect(notifications.createNotification).toHaveBeenCalledTimes(
      ADMINS.length,
    );
    const [calledOrg, userId, title, , type, meta] =
      notifications.createNotification.mock.calls[0];
    expect(calledOrg).toBe(org);
    expect(userId).toBe('owner-1');
    expect(title).toBe('AI Agent daily budget reached');
    expect(type).toBe('ai_spend_cap_exceeded');
    expect(meta).toMatchObject({
      event: 'assistant_budget',
      level: 'org',
      capUsd: 1,
    });

    await service.record(org, USER, 0.1);
    const err = await service.assertAllowed(org, 'u-3').catch((e) => e);
    expect(err).toBeInstanceOf(AssistantBudgetExceededError);
    expect(err.level).toBe('org');
    expect(err.message).toBe(ORG_BUDGET_MESSAGE);
    // De-duped: still only the first batch of notifications.
    expect(notifications.createNotification).toHaveBeenCalledTimes(
      ADMINS.length,
    );
    expect(redis.setIfNotExists).toHaveBeenCalledWith(
      expect.stringMatching(`^assistant:budget:alerted:${org}:`),
      expect.any(String),
      48 * 3600,
    );
  });

  it('a cap of 0 blocks every paid call (0 = no AI work, as the settings say)', async () => {
    const { service, org } = setup({
      assistantDailyUsd: 0,
      memberDailyBudgetUsd: 0,
    });
    const s = await service.getStatus(org, USER);
    expect(s.org).toEqual({
      spentUsd: 0,
      capUsd: 0,
      remainingUsd: 0,
      exceeded: true,
    });
    expect(s.member.capUsd).toBe(0);
    await expect(service.assertAllowed(org, USER)).rejects.toMatchObject({
      name: 'AssistantBudgetExceededError',
      level: 'org',
    });
  });

  it('a negative or junk cap falls back to the default', async () => {
    const { service, org } = setup({
      assistantDailyUsd: -1,
      memberDailyBudgetUsd: 'abc',
    });
    const s = await service.getStatus(org, USER);
    expect(s.org.capUsd).toBe(DEFAULT_ORG_DAILY_USD);
    expect(s.member.capUsd).toBe(DEFAULT_MEMBER_DAILY_USD);
  });
});
