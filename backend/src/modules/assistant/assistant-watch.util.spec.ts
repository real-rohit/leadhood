import {
  baseUrgency,
  DAILY_ALARM_CAP,
  DAILY_INTERJECTION_CEILING,
  dailyBudget,
  firstRunDigestLine,
  firstRunPushAllowed,
  inWorkingHours,
  isDigestSlot,
  isQuiet,
  kindAllowed,
  memberOffKinds,
  planNudge,
  QUIET_DAYS,
  resetQuiet,
  resolveWatchSettings,
  scheduleOff,
  scoreWatchItem,
  sortWatchItems,
  tierOf,
  URGENT_MAX_PUSHES,
  WARN_BEFORE_MANAGERS_MS,
  watchKindMeta,
  withFewer,
  withKindMeta,
  memberWorkRoute,
  type NudgeState,
} from './assistant-watch.util.js';
import { WATCH_KINDS } from './assistant.types.js';

const MIN = 60_000;
const settings = { escalateAfterMinutes: 60, notifyManagers: true };
const today = '2026-11-02';

describe('Agent Watch urgency', () => {
  it('climbs with age per kind', () => {
    expect(baseUrgency({ kind: 'directive', ageMin: 5 })).toBe('info');
    expect(baseUrgency({ kind: 'directive', ageMin: 60 })).toBe('important');
    expect(baseUrgency({ kind: 'directive', ageMin: 200 })).toBe('urgent');
    expect(baseUrgency({ kind: 'directive', ageMin: 200, seen: true })).toBe('info');
    expect(baseUrgency({ kind: 'hot_reply', ageMin: 16 })).toBe('urgent');
    expect(baseUrgency({ kind: 'task_overdue', ageMin: 10 })).toBe('important');
    expect(baseUrgency({ kind: 'task_overdue', ageMin: 150 })).toBe('urgent');
    expect(baseUrgency({ kind: 'task_overdue', ageMin: 20, priority: 'urgent' })).toBe('urgent');
    expect(baseUrgency({ kind: 'task_due', ageMin: -10 })).toBe('important');
    expect(baseUrgency({ kind: 'followup_due', ageMin: 10 })).toBe('info');
  });

  it('new kinds and directive priorityLevel climb as specified', () => {
    expect(baseUrgency({ kind: 'directive', ageMin: 1, priorityLevel: 'urgent' })).toBe('important');
    expect(baseUrgency({ kind: 'directive', ageMin: 31, priorityLevel: 'urgent' })).toBe('urgent');
    expect(baseUrgency({ kind: 'directive', ageMin: 181, priorityLevel: 'urgent' })).toBe('critical');
    expect(baseUrgency({ kind: 'directive', ageMin: 20, priorityLevel: 'high' })).toBe('important');
    expect(baseUrgency({ kind: 'directive', ageMin: 20, priorityLevel: 'normal' })).toBe('info');
    expect(baseUrgency({ kind: 'customer_wrote', ageMin: 2, hotReplyMinutes: 15 })).toBe('important');
    expect(baseUrgency({ kind: 'customer_wrote', ageMin: 15, hotReplyMinutes: 15 })).toBe('urgent');
    expect(baseUrgency({ kind: 'promise_due', ageMin: -30 })).toBe('info');
    expect(baseUrgency({ kind: 'promise_due', ageMin: 5 })).toBe('important');
    expect(baseUrgency({ kind: 'promise_due', ageMin: 61 })).toBe('urgent');
    expect(baseUrgency({ kind: 'quote_waiting', ageMin: 60 })).toBe('info');
    expect(baseUrgency({ kind: 'quote_waiting', ageMin: 49 * 60 })).toBe('important');
    expect(baseUrgency({ kind: 'going_cold', ageMin: 0 })).toBe('info');
    expect(baseUrgency({ kind: 'call_summary_ready', ageMin: 0 })).toBe('info');
    expect(baseUrgency({ kind: 'budget_warning', ageMin: 0 })).toBe('important');
    expect(baseUrgency({ kind: 'watch_stalled', ageMin: 0 })).toBe('urgent');
  });

  it('every kind gets a kindLabel and an iconHint; unknown kinds fall back to Attention + info', () => {
    for (const kind of WATCH_KINDS) {
      const meta = watchKindMeta(kind, 'english');
      expect(meta.kindLabel).toBeTruthy();
      expect(meta.kindLabel).not.toBe('Attention');
      expect(meta.iconHint).toBeTruthy();
    }
    expect(watchKindMeta('handoff', 'hinglish').kindLabel).toBe('Aapko diya gaya');
    expect(watchKindMeta('made_up_kind', 'english')).toEqual({ kindLabel: 'Attention', iconHint: 'info' });
    const item = withKindMeta({ key: 'handoff:x', kind: 'handoff' as const, urgency: 'important' as const, title: 't' }, 'english');
    expect(item.iconHint).toBe('handoff');
    expect(item.kindLabel).toBe('Handed to you');
  });

  it('resolves the new settings fields with defaults and clamps', () => {
    const s = resolveWatchSettings({ dailyInterjections: 9, nudges: { going_cold: false, bogus: true }, hotReplyMinutes: 20, quoteMode: 'draft' });
    expect(s.dailyInterjections).toBe(5);
    expect(s.nudges).toEqual({ going_cold: false });
    expect(s.handoffUrgentAfterMin).toBe(20);
    expect((s as Record<string, unknown>).quoteMode).toBe('draft');
    expect(resolveWatchSettings({}).dailyInterjections).toBe(3);
    expect(dailyBudget({ dailyInterjections: 3 }, null)).toBe(3);
    expect(dailyBudget({ dailyInterjections: 3 }, 1)).toBe(1);
    expect(dailyBudget({ dailyInterjections: 3 }, 9)).toBe(3);
    expect(dailyBudget({ dailyInterjections: 9 }, 9)).toBe(DAILY_INTERJECTION_CEILING);
  });

  it('quiet map: Fewer like this = 7 days, weekly reset drops expired entries, handoff never hidden', () => {
    const now = Date.UTC(2026, 10, 2, 6, 0);
    const map = withFewer(null, 'going_cold', now);
    expect(new Date(map.going_cold!.until).getTime()).toBe(now + QUIET_DAYS * 24 * 3600_000);
    expect(isQuiet(map, 'going_cold', now + 1000)).toBe(true);
    expect(isQuiet(map, 'going_cold', now + 8 * 24 * 3600_000)).toBe(false);
    expect(isQuiet(map, 'other', now)).toBe(false);
    expect(isQuiet({ going_cold: { until: 'garbage' } }, 'going_cold', now)).toBe(false);
    const later = withFewer(map, 'quote_waiting', now + 3 * 24 * 3600_000);
    expect(Object.keys(resetQuiet(later, now + 7 * 24 * 3600_000 + 1))).toEqual(['quote_waiting']);
    const s = resolveWatchSettings({ nudges: { visit_tomorrow: false } });
    expect(kindAllowed('visit_tomorrow', s, null, now)).toBe(false);
    expect(kindAllowed('going_cold', s, map, now)).toBe(false);
    expect(kindAllowed('going_cold', s, map, now + 8 * 24 * 3600_000)).toBe(true);
    expect(kindAllowed('handoff', s, withFewer(null, 'handoff', now), now)).toBe(true);
    expect(kindAllowed('task_overdue', s, null, now)).toBe(true);
  });

  it('scores: alerts above suggestions at the same urgency, quiet kinds lowest', () => {
    const now = Date.UTC(2026, 10, 2, 6, 0);
    const alert = { key: 'a', kind: 'promise_due' as const, urgency: 'important' as const, title: 'a', since: new Date(now - 60_000).toISOString() };
    const sugg = { key: 's', kind: 'quote_waiting' as const, urgency: 'important' as const, title: 's', since: new Date(now - 60_000).toISOString() };
    expect(scoreWatchItem(alert, now)).toBeGreaterThan(scoreWatchItem(sugg, now));
    expect(scoreWatchItem(sugg, now, { quiet: true })).toBeLessThan(scoreWatchItem(sugg, now));
    expect(sortWatchItems([sugg, alert], now).map((i) => i.key)).toEqual(['a', 's']);
  });

  it('sorts most urgent first', () => {
    const items = sortWatchItems([
      { key: 'a', kind: 'directive', urgency: 'info', title: 'a' },
      { key: 'b', kind: 'hot_reply', urgency: 'urgent', title: 'b' },
      { key: 'c', kind: 'task_due', urgency: 'important', title: 'c' },
    ]);
    expect(items.map((i) => i.key)).toEqual(['b', 'c', 'a']);
  });

  it('working hours and digest slots', () => {
    const s = resolveWatchSettings({});
    expect([s.startHour, s.endHour, s.enabled]).toEqual([9, 21, true]);
    expect(inWorkingHours(8, s)).toBe(false);
    expect(inWorkingHours(9, s)).toBe(true);
    expect(inWorkingHours(21, s)).toBe(false);
    expect(inWorkingHours(23, { ...s, startHour: 22, endHour: 6 })).toBe(true);
    expect(isDigestSlot(10, 2)).toBe(true);
    expect(isDigestSlot(10, 7)).toBe(false);
    expect(isDigestSlot(11, 0)).toBe(false);
  });

  it('AI Agent daily budgets: defaults, 0 allowed, bad values fall back', () => {
    const d = resolveWatchSettings({});
    expect([d.assistantDailyUsd, d.memberDailyBudgetUsd]).toEqual([2.5, 0.4]);
    const s = resolveWatchSettings({ assistantDailyUsd: 0, memberDailyBudgetUsd: '1.2567' });
    expect(s.assistantDailyUsd).toBe(0);
    expect(s.memberDailyBudgetUsd).toBe(1.26);
    const bad = resolveWatchSettings({ assistantDailyUsd: -1, memberDailyBudgetUsd: 'abc' });
    expect([bad.assistantDailyUsd, bad.memberDailyBudgetUsd]).toEqual([2.5, 0.4]);
    expect(resolveWatchSettings({ assistantDailyUsd: 99999 }).assistantDailyUsd).toBe(1000);
  });
});

describe('Agent Watch ladder', () => {
  const t0 = Date.UTC(2026, 10, 2, 6, 0);

  it('info: in-app once, nothing else', () => {
    const a = planNudge('info', null, t0, settings, today);
    expect(a.actions).toEqual(['in_app']);
    const b = planNudge('info', a.state, t0 + 5 * MIN, settings, today);
    expect(b.actions).toEqual([]);
  });

  it('important: waits for the digest, then pushes once', () => {
    const a = planNudge('important', null, t0, settings, today, { digestNow: false });
    expect(a.actions).toEqual(['in_app']);
    const b = planNudge('important', a.state, t0 + 5 * MIN, settings, today, { digestNow: true });
    expect(b.actions).toEqual(['push_alert']);
    const c = planNudge('important', b.state, t0 + 10 * MIN, settings, today, { digestNow: true });
    expect(c.actions).toEqual([]);
  });

  it('urgent: alarm now, repeats every 15 min, max 3', () => {
    let state: NudgeState | null = null;
    const pushes: number[] = [];
    for (let m = 0; m <= 55; m += 5) {
      const step = planNudge('urgent', state, t0 + m * MIN, { ...settings, escalateAfterMinutes: 600 }, today);
      if (step.actions.includes('push_urgent')) pushes.push(m);
      state = step.state;
    }
    expect(pushes).toEqual([0, 15, 30]);
    expect(pushes.length).toBe(URGENT_MAX_PUSHES);
  });

  it('respects the daily interjection budget; only critical bypasses it', () => {
    const step = planNudge('urgent', null, t0, settings, today, { budgetLeft: 0 });
    expect(step.actions).toEqual(['in_app']);
    expect(step.spent).toBe(0);
    // old option name still works
    expect(planNudge('urgent', null, t0, settings, today, { alarmBudgetLeft: 0 }).actions).toEqual(['in_app']);
    expect(DAILY_ALARM_CAP).toBe(3);
    const crit = planNudge('critical', null, t0, settings, today, { budgetLeft: 0 });
    expect(crit.actions).toContain('push_urgent');
    expect(crit.spent).toBe(1);
    // an important item with no budget left: in-app only, and it does not retry the digest push later
    const imp = planNudge('important', null, t0, settings, today, { budgetLeft: 0, digestNow: true });
    expect(imp.actions).toEqual(['in_app']);
    expect(imp.state.pushedImportant).toBe(true);
  });

  it('handoff: important without a push, urgent after hotReplyMinutes untouched, critical at the SLA', () => {
    expect(baseUrgency({ kind: 'handoff', ageMin: 1, handoffUrgentAfterMin: 15, slaMinutes: 60 })).toBe('important');
    expect(baseUrgency({ kind: 'handoff', ageMin: 16, handoffUrgentAfterMin: 15, slaMinutes: 60 })).toBe('urgent');
    expect(baseUrgency({ kind: 'handoff', ageMin: 61, handoffUrgentAfterMin: 15, slaMinutes: 60 })).toBe('critical');
    // the escalation card already pinged the phone: no digest push at important
    const a = planNudge('important', null, t0, settings, today, { digestNow: true, silentImportant: true });
    expect(a.actions).toEqual(['in_app']);
    expect(a.spent).toBe(0);
    // first interjection only once it turns urgent
    const b = planNudge('urgent', a.state, t0 + 16 * MIN, settings, today, { silentImportant: true });
    expect(b.actions).toEqual(['in_app', 'push_urgent']);
    expect(b.spent).toBe(1);
  });

  it('acted-on items stop pushing; a reminder re-announces in-app once', () => {
    const touched: NudgeState = { level: 'urgent', urgentSince: t0, touchedAt: t0 };
    expect(planNudge('urgent', touched, t0 + 20 * MIN, settings, today).actions).toEqual([]);
    const remind: NudgeState = { level: 'important', remindAt: t0 };
    const r = planNudge('important', remind, t0, settings, today, { digestNow: false });
    expect(r.actions).toEqual(['in_app']);
    expect(r.state.remindAt).toBeUndefined();
    expect(planNudge('important', r.state, t0 + MIN, settings, today, { digestNow: false }).actions).toEqual([]);
  });

  it('suggestions never push', () => {
    const s = planNudge('important', null, t0, settings, today, { digestNow: true, tier: 'suggestion' });
    expect(s.actions).toEqual(['in_app']);
    expect(tierOf('quote_waiting')).toBe('suggestion');
    expect(tierOf('handoff')).toBe('alert');
    expect(tierOf('something_new')).toBe('suggestion');
  });

  it('critical: warns the member first, tells managers 15 min later, once a day', () => {
    const start: NudgeState = { level: 'urgent', urgentSince: t0, urgentPushes: 3, lastUrgentPushAt: t0 };
    const at60 = planNudge('urgent', start, t0 + 60 * MIN, settings, today);
    expect(at60.urgency).toBe('critical');
    expect(at60.actions).toEqual(['in_app', 'warn_member']);
    const at65 = planNudge('urgent', at60.state, t0 + 65 * MIN, settings, today);
    expect(at65.actions).toEqual([]);
    const later = planNudge('urgent', at65.state, t0 + 60 * MIN + WARN_BEFORE_MANAGERS_MS, settings, today);
    expect(later.actions).toEqual(['tell_managers']);
    const again = planNudge('urgent', later.state, t0 + 120 * MIN, settings, today);
    expect(again.actions).toEqual([]);
    const nextDay = planNudge('urgent', later.state, t0 + 24 * 60 * MIN, settings, '2026-11-03');
    expect(nextDay.actions).toEqual(['tell_managers']);
  });

  it('no manager alerts when the owner switched them off', () => {
    const start: NudgeState = { level: 'critical', urgentSince: t0, urgentPushes: 3, warnedAt: t0 };
    const step = planNudge('urgent', start, t0 + 120 * MIN, { ...settings, notifyManagers: false }, today);
    expect(step.actions).toEqual([]);
  });
});

describe('member schedule overrides', () => {
  const now = Date.parse('2026-11-03T10:00:00Z');
  it('scheduleOff: only an explicit on:false counts; a passed until ends it', () => {
    expect(scheduleOff({ coachPrecompute: { on: false } }, 'coachPrecompute', now)).toBe(true);
    expect(scheduleOff({ coachPrecompute: { on: true } }, 'coachPrecompute', now)).toBe(false);
    expect(scheduleOff({ coachPrecompute: { on: false, until: '2026-11-02T00:00:00Z' } }, 'coachPrecompute', now)).toBe(false);
    expect(scheduleOff({ coachPrecompute: { on: false, until: '2026-11-04T00:00:00Z' } }, 'coachPrecompute', now)).toBe(true);
    expect(scheduleOff(null, 'coachPrecompute', now)).toBe(false);
    expect(scheduleOff(['x'], 'coachPrecompute', now)).toBe(false);
  });
  it('memberOffKinds + kindAllowed: a member override hides the kind, like the org switch', () => {
    const off = memberOffKinds({ 'nudge.going_cold': { on: false }, 'nudge.handoff': { on: false }, edition: { on: false } }, now);
    expect([...off].sort()).toEqual(['going_cold', 'handoff']);
    expect(kindAllowed('going_cold', { nudges: {} } as never, {}, now, off)).toBe(false);
    expect(kindAllowed('handoff', { nudges: {} } as never, {}, now, off)).toBe(false);
    expect(kindAllowed('task', { nudges: {} } as never, {}, now, off)).toBe(true);
    expect(kindAllowed('going_cold', { nudges: {} } as never, {}, now)).toBe(true);
  });
});

describe('first run after deploy', () => {
  it('holds every push but critical', () => {
    expect(firstRunPushAllowed(true, 'urgent')).toBe(false);
    expect(firstRunPushAllowed(true, 'important')).toBe(false);
    expect(firstRunPushAllowed(true, 'critical')).toBe(true);
    expect(firstRunPushAllowed(false, 'urgent')).toBe(true);
  });
  it('one digest line: count + top 3 titles by urgency', () => {
    const mk = (key: string, urgency: 'info' | 'important' | 'urgent' | 'critical', title: string) =>
      ({ key, kind: 'task', urgency, title, since: '2026-11-03T08:00:00Z' }) as never;
    const line = firstRunDigestLine([mk('a', 'info', 'A'), mk('b', 'critical', 'B'), mk('c', 'urgent', 'C'), mk('d', 'important', 'D')], 'english');
    expect(line).toBe('4 things are waiting for you: B · C · D');
    expect(firstRunDigestLine([], 'english')).toBeNull();
  });
});

describe('manager alert tap target', () => {
  it("opens the member's own work page with their name", () => {
    expect(memberWorkRoute('u-1', 'Ajay Ji')).toBe('/performance/compare/agent/u-1?name=Ajay%20Ji');
  });
  it('works without a name', () => {
    expect(memberWorkRoute('u-1', '  ')).toBe('/performance/compare/agent/u-1');
  });
});
