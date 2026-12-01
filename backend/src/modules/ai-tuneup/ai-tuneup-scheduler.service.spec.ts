import { AiTuneupSchedulerService } from './ai-tuneup-scheduler.service.js';

const ORG = { id: 'org-1', name: 'Stone eXpert', settings: { timezone: 'Asia/Kolkata' } };

function build(opts: { run?: Record<string, unknown>; progress?: Record<string, number>; redisFirst?: boolean } = {}) {
  const run = { id: 'run-1', weekStart: '2026-11-02', weekNo: 1, notifiedAt: null, remindedAt: null, ...(opts.run || {}) };
  const tuneup = {
    ensureCurrentRun: jest.fn(async () => ({ run, tasks: [] })),
    progress: jest.fn(async () => ({ total: 6, closed: 2, passed: 2, needDecision: 4, share: 2 / 6, ...(opts.progress || {}) })),
    markNotified: jest.fn(async (_id: string, field: string, at: Date) => {
      (run as any)[field] = at;
    }),
    applyNightlySnapshot: jest.fn(async () => run),
    memberUserIds: jest.fn(async (_org: string, ids: string[]) => new Set(ids.filter((id) => id !== 'u-gone'))),
  };
  const health = { computeNightly: jest.fn(async () => ({ usage: { computedAt: 'x' } })) };
  const notifications = { createNotification: jest.fn(async () => ({})) };
  const redis = { setIfNotExists: jest.fn(async () => opts.redisFirst ?? true), get: jest.fn(), set: jest.fn() };
  const database = { db: {} };
  const service = new AiTuneupSchedulerService(database as any, redis as any, tuneup as any, health as any, notifications as any, undefined);
  jest.spyOn(service, 'recipients').mockResolvedValue(['u-owner', 'u-admin']);
  return { service, tuneup, health, notifications, redis, run };
}

describe('AiTuneupSchedulerService', () => {
  const envBefore = { ...process.env };
  afterEach(() => {
    process.env = { ...envBefore };
  });

  it('does not start its timer under DISABLE_BACKGROUND_WORKERS or in tests', () => {
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    const { service } = build();
    service.onModuleInit();
    expect((service as any).timer).toBeUndefined();
    delete process.env.DISABLE_BACKGROUND_WORKERS;
    process.env.NODE_ENV = 'test';
    service.onModuleInit();
    expect((service as any).timer).toBeUndefined();
  });

  it('notifies owners + admins once per run when the weekday/hour has passed', async () => {
    const { service, notifications, tuneup, run } = build();
    // Monday 2026-11-02 08:30 IST → not yet.
    const early = await service.processOrg(ORG, new Date('2026-11-02T03:00:00.000Z'));
    expect(early.notified).toBe(false);
    expect(notifications.createNotification).not.toHaveBeenCalled();
    // Monday 09:10 IST → notify both, in-app type ai_tuneup_due with the page link.
    const due = await service.processOrg(ORG, new Date('2026-11-02T03:40:00.000Z'));
    expect(due.notified).toBe(true);
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    expect(notifications.createNotification).toHaveBeenCalledWith(
      'org-1',
      'u-owner',
      'AI Tune-up week 1 is ready',
      '2 checks passed, 4 need your decision',
      'ai_tuneup_due',
      expect.objectContaining({ href: '/dashboard/ai-tuneup', weekNo: 1, weekLabel: 'Money & cache' }),
    );
    expect(tuneup.markNotified).toHaveBeenCalledWith('run-1', 'notifiedAt', expect.any(Date));
    expect(run.notifiedAt).toBeTruthy();
    // Same week again: already notified, nothing more.
    const again = await service.processOrg(ORG, new Date('2026-11-02T05:00:00.000Z'));
    expect(again.notified).toBe(false);
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
  });

  it('a run created after its due instant (first tick after a deploy, mid-week org) is stamped silently', async () => {
    const createdAt = new Date('2026-11-04T09:00:00.000Z'); // Wednesday, long after Monday 09:00 IST
    const { service, notifications, tuneup, run } = build({ run: { createdAt } });
    const out = await service.processOrg(ORG, new Date('2026-11-04T09:05:00.000Z'));
    expect(out.notified).toBe(false);
    expect(notifications.createNotification).not.toHaveBeenCalled();
    expect(tuneup.markNotified).toHaveBeenCalledWith('run-1', 'notifiedAt', expect.any(Date));
    expect(run.notifiedAt).toBeTruthy();
    // A run that existed before the due instant announces the week as usual.
    const { service: s2, notifications: n2 } = build({ run: { createdAt: new Date('2026-11-01T20:00:00.000Z') } });
    expect((await s2.processOrg(ORG, new Date('2026-11-02T03:40:00.000Z'))).notified).toBe(true);
    expect(n2.createNotification).toHaveBeenCalledTimes(2);
  });

  it('reminds once 3 days later only when less than half the cards are closed', async () => {
    const notifiedAt = new Date('2026-11-02T03:30:00.000Z');
    const late = new Date('2026-11-05T04:00:00.000Z'); // 3 days + 30 min later
    const { service: s1, notifications: n1, run: r1 } = build({ run: { notifiedAt }, progress: { closed: 2, share: 2 / 6 } });
    const out = await s1.processOrg(ORG, late);
    expect(out.reminded).toBe(true);
    expect(n1.createNotification).toHaveBeenCalledWith('org-1', 'u-owner', expect.stringMatching(/4 cards still open/), expect.any(String), 'ai_tuneup_due', expect.anything());
    expect(r1.remindedAt).toBeTruthy();
    // Second tick: reminded already → silent.
    await s1.processOrg(ORG, new Date(late.getTime() + 600_000));
    expect(n1.createNotification).toHaveBeenCalledTimes(2);

    const { service: s2, notifications: n2, run: r2 } = build({ run: { notifiedAt }, progress: { closed: 3, share: 0.5 } });
    const out2 = await s2.processOrg(ORG, late);
    expect(out2.reminded).toBe(false);
    expect(n2.createNotification).not.toHaveBeenCalled();
    expect(r2.remindedAt).toBeTruthy(); // marked so it is not re-evaluated every tick

    const { service: s3, notifications: n3 } = build({ run: { notifiedAt }, progress: { closed: 0, share: 0 } });
    await s3.processOrg(ORG, new Date('2026-11-04T04:00:00.000Z')); // only 2 days later
    expect(n3.createNotification).not.toHaveBeenCalled();

    const { service: s4, notifications: n4 } = build({ run: { notifiedAt }, progress: { closed: 0, share: 0 } });
    await s4.processOrg({ ...ORG, settings: { ...ORG.settings, aiTuneup: { reminder: false } } }, late);
    expect(n4.createNotification).not.toHaveBeenCalled();
  });

  it('runs the nightly compute once per org per night at 03:00 org time and writes the snapshot', async () => {
    const { service, health, tuneup, redis } = build({ run: { notifiedAt: new Date('2026-11-02T03:30:00.000Z') } });
    // 03:20 IST on 2026-11-04 = 21:50 UTC on 11-03.
    const night = new Date('2026-11-03T21:50:00.000Z');
    const out = await service.processOrg(ORG, night);
    expect(out.nightly).toBe(true);
    expect(redis.setIfNotExists).toHaveBeenCalledWith('ai:tuneup:nightly:org-1:2026-11-04', '1', 36 * 3600);
    expect(health.computeNightly).toHaveBeenCalledWith('org-1', night);
    expect(tuneup.applyNightlySnapshot).toHaveBeenCalledWith('org-1', { usage: { computedAt: 'x' } }, night);
    // Lock already taken (another replica / same night) → no second compute.
    redis.setIfNotExists.mockResolvedValueOnce(false);
    const again = await service.processOrg(ORG, new Date(night.getTime() + 600_000));
    expect(again.nightly).toBe(false);
    expect(health.computeNightly).toHaveBeenCalledTimes(1);
    // Outside the 03:00 hour nothing runs.
    const day = await service.processOrg(ORG, new Date('2026-11-04T06:00:00.000Z'));
    expect(day.nightly).toBe(false);
  });

  it('skips disabled orgs and respects an explicit recipient list', async () => {
    const { service, notifications, tuneup } = build();
    const off = await service.processOrg({ ...ORG, settings: { ...ORG.settings, aiTuneup: { enabled: false } } }, new Date('2026-11-02T03:40:00.000Z'));
    expect(off).toEqual({ nightly: false, notified: false, reminded: false });
    expect(tuneup.ensureCurrentRun).not.toHaveBeenCalled();
    (service.recipients as jest.Mock).mockRestore();
    // The explicit list is re-filtered through the org's current memberships: a removed member
    // (or another org's user id) is dropped before any notification or WhatsApp text.
    const list = await service.recipients('org-1', { recipients: ['u9', 'u-gone'] } as any);
    expect(list).toEqual(['u9']);
    expect(tuneup.memberUserIds).toHaveBeenCalledWith('org-1', ['u9', 'u-gone']);
    expect(await service.recipients('org-1', { recipients: [] } as any)).toEqual([]);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });
});
