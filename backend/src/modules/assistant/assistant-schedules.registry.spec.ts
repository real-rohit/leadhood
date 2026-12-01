import { DEFAULT_WATCH } from './assistant-watch.util.js';
import {
  MEMBER_OVERRIDE_KEYS,
  nextAtHour,
  resolveSchedules,
  scheduleCounts,
  scheduleWritePath,
  type ScheduleInput,
} from './assistant-schedules.registry.js';

const now = new Date('2026-11-03T06:30:00Z'); // 12:00 IST

const base = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  org: { ...DEFAULT_WATCH },
  meta: { enabled: { byUserId: 'owner', at: '2026-11-01T05:00:00Z' } },
  member: {},
  memberMeta: null,
  viewer: { userId: 'owner', role: 'owner', targetUserId: 'a1', inSet: false },
  runtime: { now, timezone: 'Asia/Kolkata', lang: 'english', names: new Map([['owner', 'Local Admin'], ['mgr', 'Manager One']]) },
  ...over,
});

describe('resolveSchedules', () => {
  it('lists every row with labels, groups and the org switch', () => {
    const rows = resolveSchedules(base());
    const keys = rows.map((r) => r.key);
    expect(keys).toEqual(expect.arrayContaining(['edition', 'wrapup', 'watch', 'nudge.handoff', 'interjections', 'autopilot', 'nightlyPrep', 'powerHour', 'coachPrecompute', 'callSummary', 'memoryFold', 'quietHours', 'budget', 'sounds', 'motion', 'voice']));
    expect(rows.find((r) => r.key === 'watch')?.label).toBe('AI Watch');
    expect(rows.find((r) => r.key === 'nudge.handoff')?.label).toMatch(/Nudge: /);
    expect(rows.every((r) => ['daily', 'nudges', 'assist', 'quiet'].includes(r.group))).toBe(true);
    expect(rows.find((r) => r.key === 'edition')?.setBy).toEqual({ name: 'Local Admin', at: '2026-11-01T05:00:00Z' });
  });

  it('org off × member override × quiet-until → effective', () => {
    const off = resolveSchedules(base({ org: { ...DEFAULT_WATCH, enabled: false } }));
    expect(off.find((r) => r.key === 'edition')?.effective).toBe(false);
    expect(off.find((r) => r.key === 'nudge.handoff')?.effective).toBe(false);

    const overridden = resolveSchedules(base({ member: { aiAgentSchedules: { edition: { on: false } } } }));
    const edition = overridden.find((r) => r.key === 'edition')!;
    expect(edition.on).toBe(true);
    expect(edition.override).toEqual({ on: false, until: null, setBy: null });
    expect(edition.effective).toBe(false);

    const quiet = resolveSchedules(base({ member: { aiAgentQuiet: { handoff: { until: '2026-11-05T00:00:00Z' } } } }));
    const handoff = quiet.find((r) => r.key === 'nudge.handoff')!;
    expect(handoff.effective).toBe(false);
    expect(handoff.override?.until).toBe('2026-11-05T00:00:00.000Z');
    const expired = resolveSchedules(base({ member: { aiAgentQuiet: { handoff: { until: '2026-11-01T00:00:00Z' } } } }));
    expect(expired.find((r) => r.key === 'nudge.handoff')?.effective).toBe(true);

    const nudgeOff = resolveSchedules(base({ org: { ...DEFAULT_WATCH, nudges: { handoff: false } } }));
    expect(nudgeOff.find((r) => r.key === 'nudge.handoff')?.on).toBe(false);
    expect(nudgeOff.find((r) => r.key === 'nudge.going_cold')?.on).toBe(true);
  });

  it('next / last runs follow the org clock', () => {
    const rows = resolveSchedules(base({ runtime: { ...base().runtime, lastWatchTickAt: '2026-11-03T06:20:00Z', summarizedUntil: '2026-11-03T00:00:00Z' } }));
    // 12:00 IST now → edition (09:00) is tomorrow 03:30Z, wrap-up (20:00) today 14:30Z.
    expect(rows.find((r) => r.key === 'edition')?.nextRunAt).toBe('2026-11-04T03:30:00.000Z');
    expect(rows.find((r) => r.key === 'wrapup')?.nextRunAt).toBe('2026-11-03T14:30:00.000Z');
    expect(rows.find((r) => r.key === 'watch')?.lastRunAt).toBe('2026-11-03T06:20:00.000Z');
    expect(rows.find((r) => r.key === 'memoryFold')?.lastRunAt).toBe('2026-11-03T00:00:00.000Z');
    expect(nextAtHour(now, 'Asia/Kolkata', 7)).toBe('2026-11-04T01:30:00.000Z');
  });

  it('editableBy follows the viewer role', () => {
    const owner = resolveSchedules(base());
    expect(owner.find((r) => r.key === 'watch')?.editableBy).toBe('owner');
    expect(owner.find((r) => r.key === 'edition')?.editableBy).toBe('owner');
    expect(owner.find((r) => r.key === 'sounds')?.editableBy).toBe('none'); // another member's self row

    const mgrIn = resolveSchedules(base({ viewer: { userId: 'mgr', role: 'manager', targetUserId: 'a1', inSet: true } }));
    expect(mgrIn.find((r) => r.key === 'edition')?.editableBy).toBe('manager');
    expect(mgrIn.find((r) => r.key === 'watch')?.editableBy).toBe('none');
    const mgrOut = resolveSchedules(base({ viewer: { userId: 'mgr', role: 'manager', targetUserId: 'a9', inSet: false } }));
    expect(mgrOut.find((r) => r.key === 'edition')?.editableBy).toBe('none');

    const self = resolveSchedules(base({ viewer: { userId: 'a1', role: 'agent', targetUserId: 'a1', inSet: false } }));
    expect(self.find((r) => r.key === 'edition')?.editableBy).toBe('none');
    expect(self.find((r) => r.key === 'nudge.handoff')?.editableBy).toBe('member'); // 7-day quiet only
    expect(self.find((r) => r.key === 'sounds')?.editableBy).toBe('member');
    expect(self.find((r) => r.key === 'autopilot')?.editableBy).toBe('none');
  });

  it('write paths are exactly org / member / self / quiet', () => {
    const owner = { userId: 'owner', role: 'owner', targetUserId: 'a1', inSet: false };
    expect(scheduleWritePath('watch', owner)).toBe('org');
    expect(scheduleWritePath('edition', owner)).toBe('member');
    expect(scheduleWritePath('sounds', owner)).toBeNull();
    const mgr = { userId: 'mgr', role: 'manager', targetUserId: 'a1', inSet: true };
    expect(scheduleWritePath('nudge.handoff', mgr)).toBe('member');
    expect(scheduleWritePath('watch', mgr)).toBeNull();
    const agent = { userId: 'a1', role: 'agent', targetUserId: 'a1', inSet: false };
    expect(scheduleWritePath('nudge.handoff', agent)).toBe('quiet');
    expect(scheduleWritePath('edition', agent)).toBeNull();
    expect(scheduleWritePath('motion', agent)).toBe('self');
    expect(scheduleWritePath('bogus', owner)).toBeNull();
    expect(MEMBER_OVERRIDE_KEYS).toContain('nudge.visit_tomorrow');
  });

  it('counts switchable rows for the strip', () => {
    const c = scheduleCounts(resolveSchedules(base({ member: { aiAgentSchedules: { edition: { on: false } }, aiAgentSounds: false } })));
    expect(c.total).toBeGreaterThan(10);
    expect(c.on).toBe(c.total - 2);
  });
});
