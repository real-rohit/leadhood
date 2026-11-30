import { ForbiddenException } from '@nestjs/common';
import { AssistantCoachingService } from './assistant-coaching.service.js';
import { coachingBlock, coachingLines, lastFullWeek, weekRange, weekStartDay, type CoachingStats } from './assistant-coaching.util.js';

const stats = (over: Partial<CoachingStats> = {}): CoachingStats => ({
  calls: 20,
  callsPrev: 16,
  connected: 6,
  avgFirstReplyMin: 12,
  replies: 9,
  followupsDue: 10,
  followupsOnTime: 8,
  bestHour: 17,
  ...over,
});

describe('coaching weeks', () => {
  it('maps ISO weeks to their Monday and the last full week', () => {
    expect(weekStartDay('2026-W45')).toBe('2026-11-02');
    expect(weekStartDay('2026-W53')).toBe('2026-12-28');
    expect(weekRange('2026-W45')).toEqual({ startDay: '2026-11-02', endDay: '2026-11-09', prevStartDay: '2026-10-26' });
    expect(lastFullWeek('2026-11-09')).toBe('2026-W45');
    expect(lastFullWeek('2026-11-03')).toBe('2026-W44');
  });
});

describe('coachingLines', () => {
  it('writes the lines in order and one tip for the weakest habit (pick-up first)', () => {
    const out = coachingLines(stats(), 'english');
    expect(out.lines).toEqual([
      'Calls: 20 (+25% vs last week)',
      '30% of your calls connected',
      'First reply in 12 min on average',
      '80% of follow-ups done on time',
      'Your best hour to call: 17:00',
    ]);
    expect(out.tip).toBe('Try calling around 17:00 — more people pick up then');
  });

  it('reply speed, then follow-ups, when pick-up is fine', () => {
    expect(coachingLines(stats({ connected: 15, avgFirstReplyMin: 45 }), 'english').tip).toMatch(/wait 45 min/);
    expect(coachingLines(stats({ connected: 15, followupsOnTime: 3 }), 'english').tip).toBe('Close follow-ups on the day they are due');
    expect(coachingLines(stats({ connected: 15 }), 'english').tip).toBeNull();
  });

  it('too little data → no digest', () => {
    const quiet = stats({ calls: 1, callsPrev: 0, replies: 0, followupsDue: 1, avgFirstReplyMin: null, bestHour: null });
    expect(coachingLines(quiet, 'english').enough).toBe(false);
    expect(coachingBlock('2026-W45', quiet, 'english')).toBeNull();
  });

  it('the block is private and carries the tip last', () => {
    const b = coachingBlock('2026-W45', stats(), 'hinglish')!;
    expect(b).toMatchObject({ type: 'coaching', period: '2026-W45', private: true });
    expect(b.lines[b.lines.length - 1]).toMatch(/17:00/);
  });
});

describe('AssistantCoachingService.share (opt-in)', () => {
  function setup(members: any[]) {
    const store = new Map<string, string>();
    const redis = {
      get: jest.fn(async (k: string) => store.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      }),
    };
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
      execute: jest.fn(async () => [{ app: { aiAgentCoaching: true } }]),
    };
    const context = { languageOf: jest.fn(async () => 'english'), members: jest.fn(async () => members) };
    const notifications = { createNotification: jest.fn(async () => undefined) };
    const service = new AssistantCoachingService({ db } as any, redis as any, context as any, notifications as any);
    jest.spyOn(service, 'stats').mockResolvedValue(stats());
    return { service, notifications };
  }
  const m = (userId: string, role: string, reportsToUserId: string | null = null) => ({ userId, name: userId.toUpperCase(), role, aiAgent: true, blocked: false, reportsToUserId });

  it('goes to the reports-to manager only', async () => {
    const { service, notifications } = setup([m('u1', 'agent', 'mgr'), m('mgr', 'manager'), m('own', 'owner')]);
    const res = await service.share({ organizationId: 'org', userId: 'u1', role: 'agent' }, '2026-W45');
    expect(res).toEqual({ sharedWith: 1, week: '2026-W45' });
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect((notifications.createNotification.mock.calls[0] as any[])[1]).toBe('mgr');
    expect((notifications.createNotification.mock.calls[0] as any[])[5]).toMatchObject({ event: 'assistant_coaching_shared', userId: 'u1' });
  });

  it('without a manager it goes to owner / admins, never back to the member', async () => {
    const { service, notifications } = setup([m('u1', 'admin'), m('own', 'owner'), m('a2', 'agent')]);
    const res = await service.share({ organizationId: 'org', userId: 'u1', role: 'admin' }, '2026-W45');
    expect(res.sharedWith).toBe(1);
    expect((notifications.createNotification.mock.calls[0] as any[])[1]).toBe('own');
  });

  it('nothing to share → refused', async () => {
    const { service } = setup([m('u1', 'agent')]);
    jest.spyOn(service, 'stats').mockResolvedValue(stats({ calls: 0, callsPrev: 0, replies: 0, followupsDue: 0, avgFirstReplyMin: null, bestHour: null }));
    await expect(service.share({ organizationId: 'org', userId: 'u1', role: 'agent' }, '2026-W44')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
