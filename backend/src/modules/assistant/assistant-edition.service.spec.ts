jest.mock('../notifications/fcm-push.service.js', () => ({ FcmPushService: class FcmPushService {} }));
jest.mock('../work-targets/work-targets.service.js', () => ({ WorkTargetsService: class WorkTargetsService {} }));
jest.mock('./assistant-autopilot.service.js', () => ({ AssistantAutopilotService: class {}, EDITION_PLAN_TTL: 16 * 3600 }));
jest.mock('./assistant-briefing.service.js', () => ({ AssistantBriefingService: class {} }));
jest.mock('./assistant-prep.service.js', () => ({ AssistantPrepService: class {} }));
jest.mock('./assistant-coaching.service.js', () => ({ AssistantCoachingService: class {} }));

import { AssistantEditionService } from './assistant-edition.service.js';

const L = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup(opts: { tick?: boolean; todayLine?: boolean; role?: string; overrides?: Record<string, unknown>; brief?: unknown; briefs?: Record<string, unknown> } = {}) {
  const keys = new Set<string>();
  const redis = {
    setIfNotExists: jest.fn(async (k: string) => {
      if (keys.has(k)) return false;
      keys.add(k);
      return true;
    }),
  };
  const executeResults: unknown[][] = [];
  const db = {
    execute: jest.fn(async () => executeResults.shift() ?? []),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
  };
  const context = {
    members: jest.fn(async () => [{ userId: 'u1', name: 'Rahul', role: opts.role ?? 'owner', aiAgent: true, blocked: false, reportsToUserId: null }]),
    openTasks: jest.fn(async () => [{ id: 't1', title: 'Call back Sharma', leadId: L(3), overdue: true, dueAt: '2026-11-02T05:00:00Z', kind: 'lead' }]),
    waitingReplies: jest.fn(async () => [{ leadId: L(2), conversationId: 'c2', since: '2026-11-03T03:00:00Z' }]),
    leadCards: jest.fn(async (_o: string, ids: string[], reasons: Record<string, string> = {}) =>
      ids.map((id) => ({ id, name: id, displayName: `Lead ${id.slice(-2)}`, phone: '+91', reason: reasons[id] ?? null })),
    ),
    languageOf: jest.fn(async () => 'english'),
  };
  const briefing = {
    briefing: jest.fn(async () => ({
      userName: 'Rahul Verma',
      language: 'english',
      canDirect: (opts.role ?? 'owner') === 'owner',
      directives: [],
      counts: { tasksToday: 1, overdue: 1, directiveLeads: 0, unreadChats: 0 },
      tasks: [],
      chips: ["Autopilot: let me prepare today's work"],
    })),
  };
  // Brain → Schedules member overrides (same rule as AssistantWatchService.scheduleOn / scheduleOff).
  const watch = {
    getSettings: jest.fn(async () => ({ startHour: 9, endHour: 20, hotReplyMinutes: 15 })),
    scheduleOn: jest.fn(async (_o: string, _u: string, key: string) => {
      const o = (opts.overrides || {})[key] as { on?: boolean; until?: string } | undefined;
      if (!o || o.on !== false) return true;
      return !!o.until && new Date(o.until).getTime() <= Date.now();
    }),
  };
  const autopilot = { plan: jest.fn(async () => ({ planId: 'p', summary: 'ready', items: [{ id: '1', kind: 'reply' }] })) };
  const directives: Record<string, unknown> = {};
  const tick = jest.fn(async () => undefined);
  if (opts.tick !== false) directives.tick = tick;
  const prep = { runOrg: jest.fn(async () => 1), preparedToday: jest.fn(async () => [L(9)]) };
  const coaching = { deliverWeekly: jest.fn(async () => 1), editionLine: jest.fn(async () => 'Try calling around 17:00 — more people pick up then') };
  const todayLine = {
    todayLine: jest.fn(async () => ({
      line: 'First: …',
      items: [
        { leadId: L(1), displayName: 'A', reason: 'quote waiting 2 d' },
        { leadId: L(2), displayName: 'B', reason: 'replied' },
      ],
    })),
  };
  // Morning Brief setup per member (AssistantBriefService): none unless the test gives one.
  const briefs = {
    bindPreview: jest.fn(),
    savedBrief: jest.fn(async () => opts.brief ?? null),
    savedBriefs: jest.fn(async () => new Map(Object.entries(opts.briefs ?? {}))),
    customBlocks: jest.fn(async (_v: unknown, r: any) =>
      Object.fromEntries(r.custom.filter((c: any) => r.on[`custom:${c.id}`] !== false).map((c: any) => [`custom:${c.id}`, { type: 'recap', title: c.title, done: 0, pending: 0, lines: ['x'] }])),
    ),
  };
  const service = new AssistantEditionService(
    { db } as any,
    context as any,
    briefing as any,
    watch as any,
    redis as any,
    { sendToUser: jest.fn(async () => undefined) } as any,
    autopilot as any,
    {} as any,
    directives as any,
    prep as any,
    coaching as any,
    briefs as any,
    opts.todayLine === false ? undefined : (todayLine as any),
  );
  const s = service as any;
  jest.spyOn(s, 'todayFollowups').mockResolvedValue([]);
  jest.spyOn(s, 'yesterday').mockResolvedValue({ type: 'recap', title: 'Yesterday', done: 2, pending: 1, lines: ['2 done'] });
  jest.spyOn(s, 'todayTarget').mockResolvedValue(null);
  jest.spyOn(s, 'teamYesterday').mockResolvedValue([]);
  jest.spyOn(s, 'weekReview').mockResolvedValue(null);
  jest.spyOn(s, 'handedOver').mockResolvedValue([{ leadId: L(4), reason: 'Handed over: wants a site visit' }]);
  jest.spyOn(s, 'instructionLines').mockResolvedValue(['Call UAE leads: 5/8 touched · Rahul 3, Priya 2']);
  jest.spyOn(s, 'dontLoseRows').mockResolvedValue([
    { leadId: L(1), kind: 'quote', days: 3, at: 1 },
    { leadId: L(5), kind: 'quote', days: 4, at: 0 },
  ]);
  return { service, db, executeResults, tick, prep, coaching, autopilot, todayLine, context, briefing, redis, briefs, watch };
}

describe('AssistantEditionService.build', () => {
  it('orders the sections: masthead → Top 3 → Handed to you → instructions → Autopilot → plan → Don’t lose → recap → coach → chips', async () => {
    const { service } = setup();
    const { blocks } = await (service as any).build({ organizationId: 'org', userId: 'u1', role: 'owner' }, '2026-11-03', 'Asia/Kolkata');
    const labels = blocks.map((b: any) => (b.type === 'leads' || b.type === 'recap' || b.type === 'plan' ? `${b.type}:${b.title}` : b.type));
    expect(labels).toEqual([
      'edition',
      'leads:Top 3 today',
      'leads:Handed to you',
      'recap:Your instructions today',
      'autopilot',
      "plan:Today's plan",
      "leads:Don't lose these",
      'recap:Yesterday',
      'recap:Coach',
      'chips',
    ]);
  });

  it('Top 3 comes from the shared today-line scorer; leads shown above never repeat in Waiting / Don’t lose', async () => {
    const { service, todayLine } = setup();
    const { blocks } = await (service as any).build({ organizationId: 'org', userId: 'u1', role: 'owner' }, '2026-11-03', 'Asia/Kolkata');
    expect(todayLine.todayLine).toHaveBeenCalled();
    const top = blocks.find((b: any) => b.type === 'leads' && b.title === 'Top 3 today');
    expect(top.leads.map((l: any) => l.id)).toEqual([L(1), L(2)]);
    expect(top.leads[0].reason).toBe('quote waiting 2 d');
    expect(blocks.find((b: any) => b.type === 'leads' && b.title === 'Waiting for your reply')).toBeUndefined();
    const dont = blocks.find((b: any) => b.type === 'leads' && b.title === "Don't lose these");
    expect(dont.leads.map((l: any) => l.id)).toEqual([L(5)]);
  });

  it('Autopilot runs in the background (count 0) and the chips offer prep + Power Hour + coaching', async () => {
    const { service, autopilot } = setup();
    const { blocks } = await (service as any).build({ organizationId: 'org', userId: 'u1', role: 'owner' }, '2026-11-03', 'Asia/Kolkata');
    expect((autopilot.plan.mock.calls[0] as any[])[1]).toMatchObject({ background: true });
    const chips = blocks.find((b: any) => b.type === 'chips').items;
    expect(chips[0]).toBe('Prep my first call');
    expect(chips).toContain('Start a Power Hour');
    expect(chips).toContain('How did my week go?');
    const coach = blocks.find((b: any) => b.type === 'recap' && b.title === 'Coach');
    expect(coach.lines).toEqual(['Try calling around 17:00 — more people pick up then', 'I prepared 1 calls for today — tap a lead for its prep']);
  });

  it('an agent gets no instruction-progress section', async () => {
    const { service } = setup({ role: 'agent' });
    const { blocks } = await (service as any).build({ organizationId: 'org', userId: 'u1', role: 'agent' }, '2026-11-03', 'Asia/Kolkata');
    expect(blocks.some((b: any) => b.type === 'recap' && b.title === 'Your instructions today')).toBe(false);
  });
});

describe('AssistantEditionService loop', () => {
  it('instruction pass: every org with open instructions, tick once per org per claim window', async () => {
    const { service, executeResults, tick } = setup();
    executeResults.push([{ organization_id: 'o1' }, { organization_id: 'o2' }]);
    expect(await service.directivePass()).toBe(2);
    expect(tick).toHaveBeenCalledTimes(2);
    executeResults.push([{ organization_id: 'o1' }]);
    expect(await service.directivePass()).toBe(0);
  });

  it('member override off skips the Morning Edition and the wrap-up push; a past until or no override sends them', async () => {
    const off = setup({ overrides: { edition: { on: false }, wrapup: { on: false, until: '2999-01-01T00:00:00Z' } } });
    const ensure = jest.spyOn(off.service as any, 'ensureToday').mockResolvedValue(undefined);
    expect(await (off.service as any).morningPush('org', '2026-11-03')).toBe(0);
    expect(ensure).not.toHaveBeenCalled();
    expect(await (off.service as any).wrapUp('org', '2026-11-03')).toBe(0);
    expect(off.briefing.briefing).not.toHaveBeenCalled();
    expect(off.redis.setIfNotExists).not.toHaveBeenCalled();

    const past = setup({ overrides: { edition: { on: false, until: '2020-01-01T00:00:00Z' } } });
    jest.spyOn(past.service as any, 'ensureToday').mockResolvedValue(undefined);
    jest.spyOn(past.service as any, 'todayRow').mockResolvedValue({ row: { text: 'Good morning', blocks: [] } });
    expect(await (past.service as any).morningPush('org', '2026-11-03')).toBe(1);

    const none = setup();
    jest.spyOn(none.service as any, 'ensureToday').mockResolvedValue(undefined);
    jest.spyOn(none.service as any, 'todayRow').mockResolvedValue({ row: { text: 'Good morning', blocks: [] } });
    expect(await (none.service as any).morningPush('org', '2026-11-03')).toBe(1);
  });

  it('instruction pass is a no-op until WS-K adds tick()', async () => {
    const { service, db } = setup({ tick: false });
    expect(await service.directivePass()).toBe(0);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('runs the nightly prep at startHour − 2 and the coaching digest on Monday morning', async () => {
    // 2026-11-02 is a Monday. 07:10 IST = 01:40 UTC; 09:10 IST = 03:40 UTC.
    const prepRun = setup();
    prepRun.executeResults.push([], [{ organization_id: 'org' }]);
    jest.spyOn(prepRun.service as any, 'morningPush').mockResolvedValue(0);
    await prepRun.service.morningRun(new Date('2026-11-02T01:40:00Z'));
    expect(prepRun.prep.runOrg).toHaveBeenCalledWith('org', '2026-11-02');
    expect(prepRun.coaching.deliverWeekly).not.toHaveBeenCalled();

    const monday = setup();
    monday.executeResults.push([], [{ organization_id: 'org' }]);
    const push = jest.spyOn(monday.service as any, 'morningPush').mockResolvedValue(1);
    expect(await monday.service.morningRun(new Date('2026-11-02T03:40:00Z'))).toBe(1);
    expect(monday.coaching.deliverWeekly).toHaveBeenCalledWith('org', '2026-11-02');
    expect(push).toHaveBeenCalled();
    expect(monday.prep.runOrg).not.toHaveBeenCalled();
  });
});

describe('AssistantEditionService with a Morning Brief setup', () => {
  const V = { organizationId: 'org', userId: 'u1', role: 'owner' };
  const labels = (blocks: any[]) => blocks.map((b) => (b.type === 'leads' || b.type === 'recap' || b.type === 'plan' ? `${b.type}:${b.title}` : b.type));

  it('hidden sections run no query; the rest follows the setup\'s order with the note on top and owner sections in place', async () => {
    const { service, autopilot, todayLine, coaching, context } = setup({
      brief: {
        note: 'Focus on Gujarat builders this week',
        sections: [
          { id: 'plan', on: true },
          { id: 'custom:gujarat', on: true },
          { id: 'recap', on: true },
          { id: 'top3', on: false },
          { id: 'handoff', on: false },
          { id: 'instructions', on: false },
          { id: 'autopilot', on: false },
          { id: 'waiting', on: false },
          { id: 'dontLose', on: false },
          { id: 'coach', on: false },
          { id: 'chips', on: false },
        ],
        custom: [{ id: 'gujarat', title: 'Gujarat builders', kind: 'text', text: 'x' }],
      },
    });
    const s = service as any;
    const { blocks } = await s.build(V, '2026-11-03', 'Asia/Kolkata');
    expect(labels(blocks)).toEqual(['edition', 'recap:Note for you', "plan:Today's plan", 'recap:Gujarat builders', 'recap:Yesterday']);
    expect(todayLine.todayLine).not.toHaveBeenCalled();
    expect(s.handedOver).not.toHaveBeenCalled();
    expect(s.instructionLines).not.toHaveBeenCalled();
    expect(autopilot.plan).not.toHaveBeenCalled();
    expect(context.waitingReplies).not.toHaveBeenCalled();
    expect(s.dontLoseRows).not.toHaveBeenCalled();
    expect(coaching.editionLine).not.toHaveBeenCalled();
  });

  it('short keeps 3 per list and leaves out recap and coach; a size on a section wins', async () => {
    const { service, context } = setup({ brief: { length: 'short', sections: [{ id: 'plan', on: true, size: 2 }] } });
    context.openTasks.mockResolvedValue(
      [1, 2, 3, 4, 5].map((n) => ({ id: `t${n}`, title: `Task ${n}`, leadId: L(n + 20), overdue: true, dueAt: `2026-11-0${n}T05:00:00Z`, kind: 'lead' })) as any,
    );
    const { blocks } = await (service as any).build(V, '2026-11-03', 'Asia/Kolkata');
    expect(blocks.find((b: any) => b.type === 'plan').items).toHaveLength(2);
    expect(blocks.some((b: any) => b.type === 'recap' && (b.title === 'Yesterday' || b.title === 'Coach'))).toBe(false);
    expect((service as any).yesterday).not.toHaveBeenCalled();
    expect((context.waitingReplies.mock.calls[0] as any[])[3]).toBe(3);
  });

  it('preview builds a draft without the first-run digest or a new Autopilot plan, and writes nothing', async () => {
    const { service, autopilot, briefs, db } = setup();
    const s = service as any;
    jest.spyOn(s, 'todayRow').mockResolvedValue({ row: { blocks: [{ type: 'edition' }, { type: 'autopilot', planId: 'today', summary: 's', items: [] }] }, day: '2026-11-03', tz: 'Asia/Kolkata' });
    const firstRun = jest.spyOn(s, 'firstRunDigest');
    (db as any).insert = jest.fn();
    (db as any).update = jest.fn();
    expect(briefs.bindPreview).toHaveBeenCalled();
    const { blocks } = await service.previewBuild(V, { sections: [{ id: 'autopilot', on: true }, { id: 'top3', on: true }], note: 'Draft' });
    const got = labels(blocks);
    expect(got.slice(0, 3)).toEqual(['edition', 'recap:Note for you', 'autopilot']);
    expect(got.indexOf('leads:Top 3 today')).toBeGreaterThan(got.indexOf('autopilot'));
    expect((blocks as any[]).find((b) => b.type === 'autopilot').planId).toBe('today');
    expect(autopilot.plan).not.toHaveBeenCalled();
    expect(firstRun).not.toHaveBeenCalled();
    expect(briefs.savedBrief).not.toHaveBeenCalled();
    expect((db as any).insert).not.toHaveBeenCalled();
    expect((db as any).update).not.toHaveBeenCalled();
  });

  it('writes each member\'s edition at their own time on their own days; members without a setup keep the org window', async () => {
    const members = [
      { userId: 'early', name: 'Early', role: 'agent', aiAgent: true, blocked: false, reportsToUserId: null },
      { userId: 'plain', name: 'Plain', role: 'agent', aiAgent: true, blocked: false, reportsToUserId: null },
      { userId: 'weekday', name: 'Weekday', role: 'agent', aiAgent: true, blocked: false, reportsToUserId: null },
    ];
    const run = async (iso: string) => {
      const t = setup({ briefs: { early: { time: '07:00' }, weekday: { days: ['mon', 'tue', 'wed', 'thu', 'fri'] } } });
      t.context.members.mockResolvedValue(members as any);
      t.executeResults.push([], [{ organization_id: 'org' }]);
      const written: string[] = [];
      jest.spyOn(t.service as any, 'ensureToday').mockImplementation(async (v: any) => void written.push(v.userId));
      jest.spyOn(t.service as any, 'todayRow').mockResolvedValue({ row: { text: 'Good morning', blocks: [] } });
      await t.service.morningRun(new Date(iso));
      return written;
    };
    // Tuesday 2026-11-03. 07:10 IST: only the member whose brief is ready at 07:00.
    expect(await run('2026-11-03T01:40:00Z')).toEqual(['early']);
    // 09:10 IST: the org window opens for everyone else; the early one is still inside their 3 hours.
    expect(await run('2026-11-03T03:40:00Z')).toEqual(['early', 'plain', 'weekday']);
    // 10:10 IST: the early member's three hours are over.
    expect(await run('2026-11-03T04:40:00Z')).toEqual(['plain', 'weekday']);
    // Sunday 2026-11-08 09:10 IST: a saved setup without days rests on Sunday, so does Mon–Fri; no setup = every day.
    expect(await run('2026-11-08T03:40:00Z')).toEqual(['plain']);
  });
});
