import {
  isDoneLate,
  scoreColour,
  weekScore,
  weekStart,
  type ScoreRow,
} from './score.util.js';

const IST = 'Asia/Kolkata';
const allKinds = {
  fms: true,
  checklist: true,
  delegation: true,
  material: true,
  lead: true,
  decision: true,
};
const rules = { kinds: allKinds, graceMinutes: 0 };
const from = new Date('2026-10-05T18:30:00.000Z'); // Mon 6 Oct 00:00 IST
const until = new Date('2026-10-12T18:29:59.000Z'); // Sun 12 Oct 23:59 IST
const due = new Date('2026-10-08T05:00:00.000Z');
const onTime = new Date('2026-10-08T04:00:00.000Z');
const lateDone = new Date('2026-10-09T04:00:00.000Z');

function rows(
  kind: string,
  plan: number,
  done: number,
  late: number,
): ScoreRow[] {
  return Array.from({ length: plan }, (_, i) => ({
    workKind: kind,
    status: i < done ? 'done' : 'todo',
    dueAt: due,
    completedAt: i < late ? lateDone : i < done ? onTime : null,
  }));
}

describe('weekStart', () => {
  it('goes back to Monday in the org timezone', () => {
    // Wed 15 Oct 2026, 01:00 IST (still Tuesday in UTC)
    const w = weekStart(new Date('2026-10-14T19:30:00.000Z'), IST, 1);
    expect(w.key).toBe('2026-10-12');
    expect(w.at.toISOString()).toBe('2026-10-11T18:30:00.000Z');
  });

  it('is today when today is the first day', () => {
    const w = weekStart(new Date('2026-10-12T06:00:00.000Z'), IST, 1);
    expect(w.key).toBe('2026-10-12');
  });

  it('follows a Sunday week start', () => {
    const w = weekStart(new Date('2026-10-14T06:00:00.000Z'), IST, 0);
    expect(w.key).toBe('2026-10-11');
  });
});

describe('weekScore', () => {
  it('reproduces the design (screen 4): 42 plan, 38 hue, 5 late → −10% / −13%', () => {
    const list = [
      ...rows('checklist', 30, 28, 3),
      ...rows('fms', 8, 7, 2),
      ...rows('delegation', 4, 3, 0),
    ];
    const s = weekScore(list, rules, from, until);
    expect([s.plan, s.done, s.late]).toEqual([42, 38, 5]);
    expect(s.notDonePct).toBe(-10);
    expect(s.latePct).toBe(-13);
    expect(s.byKind.checklist).toEqual({
      plan: 30,
      done: 28,
      doneInPlan: 28,
      late: 3,
    });
    expect(s.byKind.fms).toEqual({ plan: 8, done: 7, doneInPlan: 7, late: 2 });
  });

  it('reproduces screen 6 rows (Sunita 30/24/6 → −20% / −25%)', () => {
    const s = weekScore(rows('checklist', 30, 24, 6), rules, from, until);
    expect(s.notDonePct).toBe(-20);
    expect(s.latePct).toBe(-25);
  });

  it('leaves out kinds switched off and tasks without a due time', () => {
    const list = [
      ...rows('lead', 5, 0, 0),
      {
        workKind: 'delegation',
        status: 'todo',
        dueAt: null,
        completedAt: null,
      },
      { workKind: null, status: 'todo', dueAt: due, completedAt: null },
      ...rows('fms', 2, 2, 0),
    ];
    const s = weekScore(
      list,
      { ...rules, kinds: { ...allKinds, lead: false } },
      from,
      until,
    );
    expect(s.plan).toBe(2);
    expect(s.notDonePct).toBe(0);
  });

  it('applies grace minutes before calling it late', () => {
    const tenMin = new Date(due.getTime() + 10 * 60_000);
    const list: ScoreRow[] = [
      {
        workKind: 'checklist',
        status: 'done',
        dueAt: due,
        completedAt: tenMin,
      },
    ];
    expect(weekScore(list, rules, from, until).late).toBe(1);
    expect(
      weekScore(list, { ...rules, graceMinutes: 15 }, from, until).late,
    ).toBe(0);
  });

  it('keeps a pending "Not required" in the plan, drops an approved one', () => {
    const skipped = (nr: string | null): ScoreRow => ({
      workKind: 'fms',
      status: 'skipped',
      dueAt: due,
      completedAt: onTime,
      notRequired: nr,
    });
    const s = weekScore(
      [
        skipped('pending'),
        skipped('approved'),
        skipped(null),
        skipped('rejected'),
      ],
      rules,
      from,
      until,
    );
    expect(s.plan).toBe(2); // pending + rejected
    expect(s.notDonePct).toBe(-100);
  });

  it('keeps a missed checklist item in the plan as not done', () => {
    const missed: ScoreRow = {
      workKind: 'checklist',
      status: 'skipped',
      dueAt: due,
      completedAt: onTime,
      completedReason: 'missed',
    };
    const s = weekScore(
      [missed, ...rows('checklist', 1, 1, 0)],
      rules,
      from,
      until,
    );
    expect(s.plan).toBe(2);
    expect(s.notDonePct).toBe(-50);
  });

  it("uses a checklist's own grace over the org's", () => {
    const tenMin = new Date(due.getTime() + 10 * 60_000);
    const row: ScoreRow = {
      workKind: 'checklist',
      status: 'done',
      dueAt: due,
      completedAt: tenMin,
      graceMinutes: 30,
    };
    expect(weekScore([row], rules, from, until).late).toBe(0);
  });

  it('counts last week’s task finished this week as done-late here, not in plan', () => {
    const lastWeek = new Date('2026-10-01T05:00:00.000Z');
    const list: ScoreRow[] = [
      ...rows('checklist', 4, 4, 0),
      {
        workKind: 'checklist',
        status: 'done',
        dueAt: lastWeek,
        completedAt: onTime,
      },
    ];
    const s = weekScore(list, rules, from, until);
    expect(s.plan).toBe(4);
    expect(s.done).toBe(5);
    expect(s.late).toBe(1);
    expect(s.notDonePct).toBe(0);
    expect(s.latePct).toBe(-20);
  });

  it('ignores work done after `until` and returns null with no plan', () => {
    const s = weekScore([], rules, from, until);
    expect(s.notDonePct).toBeNull();
    expect(s.latePct).toBeNull();
    const after: ScoreRow = {
      workKind: 'fms',
      status: 'done',
      dueAt: due,
      completedAt: new Date(until.getTime() + 1000),
    };
    expect(weekScore([after], rules, from, until).done).toBe(0);
  });
});

describe('weekScore — sales tasks the system closed', () => {
  const lead = (completedAt: Date, completedReason: string): ScoreRow => ({
    workKind: 'lead',
    status: 'done',
    dueAt: due,
    completedAt,
    completedReason,
  });

  it('drops a follow-up the system closed before its due time', () => {
    const s = weekScore(
      [lead(onTime, 'lead_reassigned'), lead(onTime, 'agent_replied')],
      rules,
      from,
      until,
    );
    expect(s.plan).toBe(1);
    expect(s.doneInPlan).toBe(1);
    expect(s.notDonePct).toBe(0);
  });

  it('keeps it as not done when it was already overdue', () => {
    const s = weekScore([lead(lateDone, 'lead_lost')], rules, from, until);
    expect(s.plan).toBe(1);
    expect(s.doneInPlan).toBe(0);
    expect(s.late).toBe(0);
    expect(s.notDonePct).toBe(-100);
  });
});

describe('isDoneLate / scoreColour', () => {
  it('is never late without both times', () => {
    expect(isDoneLate(null, lateDone, 0)).toBe(false);
    expect(isDoneLate(due, null, 0)).toBe(false);
  });

  it('uses the owner thresholds', () => {
    const t = { greenMin: -10, yellowMin: -20 };
    expect(scoreColour(-10, t)).toBe('green');
    expect(scoreColour(-11, t)).toBe('yellow');
    expect(scoreColour(-20, t)).toBe('yellow');
    expect(scoreColour(-21, t)).toBe('red');
    expect(scoreColour(null, t)).toBeNull();
  });
});
