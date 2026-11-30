import {
  anyCapOn,
  buildTaskLoadPatch,
  capFor,
  capFull,
  DEFAULT_TASK_LOAD,
  fallbackAssignee,
  leavesFrom,
  onLeave,
  orderOverflowCandidates,
  resolveTaskLoadSettings,
  skipReason,
  taskLoadWindowStart,
  withinWorkingHours,
  type OverflowCandidate,
} from './task-load.util.js';

const agent = (
  userId: string,
  o: Partial<OverflowCandidate> = {},
): OverflowCandidate => ({
  userId,
  assignedToday: 0,
  openToday: 0,
  cap: 20,
  activeRecently: true,
  blocked: false,
  onLeave: false,
  inHours: true,
  ...o,
});

describe('task load (audit R8)', () => {
  describe('cap', () => {
    it('org default with a per-member override; 0 / null = no cap', () => {
      const s = resolveTaskLoadSettings({
        taskLoad: {
          dailyCap: 25,
          members: { u1: { dailyCap: 40 }, u2: { dailyCap: 0 } },
        },
      });
      expect(capFor(s, 'u1')).toBe(40);
      expect(capFor(s, 'u3')).toBe(25);
      expect(capFor(s, 'u2')).toBeNull(); // 0 on a member = no limit for them
      expect(capFor(resolveTaskLoadSettings({}), 'u1')).toBeNull();
    });

    it('boundary: the agent gets tasks up to the cap, the next one overflows', () => {
      expect(capFull(19, 20)).toBe(false);
      expect(capFull(20, 20)).toBe(true);
      expect(capFull(46, null)).toBe(false);
    });

    it('patch merges members by id and validates', () => {
      const cur = resolveTaskLoadSettings({
        taskLoad: {
          dailyCap: 25,
          members: { a: { dailyCap: 30 }, b: { dailyCap: 10 } },
        },
      });
      const next = buildTaskLoadPatch(
        { members: { a: { workStart: '09:30', workEnd: '19:00' }, b: null } },
        cur,
      );
      expect(next.dailyCap).toBe(25);
      expect(next.members).toEqual({
        a: { dailyCap: 30, workStart: '09:30', workEnd: '19:00' },
      });
      expect(() => buildTaskLoadPatch({ dailyCap: -1 }, cur)).toThrow(
        /dailyCap/,
      );
      expect(() => buildTaskLoadPatch({ workStart: '9am' }, cur)).toThrow(
        /HH:MM/,
      );
      expect(() =>
        buildTaskLoadPatch(
          { members: { x: { dailyCap: 5 } } },
          cur,
          new Set(['a']),
        ),
      ).toThrow(/not a member/);
    });
  });

  describe('overflow order', () => {
    it('active agents first, then fewest open today, then round robin on ties', () => {
      const list = [
        agent('a', { openToday: 1, activeRecently: false }),
        agent('b', { openToday: 5 }),
        agent('c', { openToday: 2 }),
        agent('d', { openToday: 2 }),
      ];
      expect(orderOverflowCandidates(list, null)).toEqual(['c', 'd', 'b', 'a']);
      // c got the last one: d is next among the equals.
      expect(orderOverflowCandidates(list, 'c')).toEqual(['d', 'c', 'b', 'a']);
    });

    it('never picks the full agent itself', () => {
      expect(
        orderOverflowCandidates([agent('full'), agent('x')], null, ['full']),
      ).toEqual(['x']);
    });
  });

  describe('skip rules', () => {
    it('skips blocked, on leave, outside hours and at-cap agents', () => {
      const list = [
        agent('blocked', { blocked: true }),
        agent('leave', { onLeave: true }),
        agent('night', { inHours: false }),
        agent('full', { assignedToday: 20, cap: 20 }),
        agent('ok'),
      ];
      expect(list.map(skipReason)).toEqual([
        'blocked',
        'on_leave',
        'outside_hours',
        'cap_full',
        null,
      ]);
      expect(orderOverflowCandidates(list, null)).toEqual(['ok']);
      expect(orderOverflowCandidates(list.slice(0, 4), null)).toEqual([]);
    });

    it('working hours in the org timezone, overnight shifts wrap midnight', () => {
      const s = resolveTaskLoadSettings({
        taskLoad: {
          workStart: '09:30',
          workEnd: '19:00',
          members: { n: { workStart: '22:00', workEnd: '06:00' } },
        },
      });
      const ist = (hhmm: string) => new Date(`2026-11-11T${hhmm}:00+05:30`);
      expect(withinWorkingHours(s, 'a', ist('09:29'), 'Asia/Kolkata')).toBe(
        false,
      );
      expect(withinWorkingHours(s, 'a', ist('09:30'), 'Asia/Kolkata')).toBe(
        true,
      );
      expect(withinWorkingHours(s, 'a', ist('19:00'), 'Asia/Kolkata')).toBe(
        false,
      );
      expect(withinWorkingHours(s, 'n', ist('23:00'), 'Asia/Kolkata')).toBe(
        true,
      );
      expect(withinWorkingHours(s, 'n', ist('12:00'), 'Asia/Kolkata')).toBe(
        false,
      );
      expect(
        withinWorkingHours(
          DEFAULT_TASK_LOAD,
          'a',
          ist('03:00'),
          'Asia/Kolkata',
        ),
      ).toBe(true);
    });

    it('leave from Task Engine settings, inclusive dates', () => {
      const leaves = leavesFrom({
        taskEngine: {
          leaves: [
            { userId: 'u', from: '2026-11-10', to: '2026-11-11' },
            { userId: 'bad' },
          ],
        },
      });
      expect(leaves).toHaveLength(1);
      expect(onLeave(leaves, 'u', '2026-11-11')).toBe(true);
      expect(onLeave(leaves, 'u', '2026-11-12')).toBe(false);
    });
  });

  describe('fallback for unassigned tasks', () => {
    it('routing rule agent → overflow agent → default notifier → owner', () => {
      expect(
        fallbackAssignee({
          routingRuleAgent: 'r',
          overflowAgent: 'o',
          defaultNotifier: 'n',
          owner: 'w',
        }),
      ).toEqual({ userId: 'r', via: 'routing_rule' });
      expect(
        fallbackAssignee({
          overflowAgent: 'o',
          defaultNotifier: 'n',
          owner: 'w',
        }),
      ).toEqual({ userId: 'o', via: 'overflow' });
      expect(fallbackAssignee({ defaultNotifier: 'n', owner: 'w' })).toEqual({
        userId: 'n',
        via: 'default_notifier',
      });
      expect(fallbackAssignee({ owner: 'w' })).toEqual({
        userId: 'w',
        via: 'owner',
      });
    });
  });
});

describe('task load window (audit R8 fix, prod 2026-11-11)', () => {
  const midnight = new Date('2026-11-10T18:30:00.000Z'); // 00:00 IST on 11 Nov

  it('counts from local midnight when the cap was on before today', () => {
    expect(
      taskLoadWindowStart(midnight, '2026-11-09T10:00:00.000Z').toISOString(),
    ).toBe(midnight.toISOString());
    expect(taskLoadWindowStart(midnight, null).toISOString()).toBe(
      midnight.toISOString(),
    );
  });

  it('counts only tasks after the cap was switched on later today (the pre-cap backlog never counts)', () => {
    const on = '2026-11-10T20:22:00.000Z'; // 01:52 IST
    expect(taskLoadWindowStart(midnight, on).toISOString()).toBe(on);
    expect(taskLoadWindowStart(midnight, 'not a date').toISOString()).toBe(
      midnight.toISOString(),
    );
  });

  it('switching a cap on records capSince; editing keeps it; switching all caps off clears it', () => {
    const t1 = new Date('2026-11-10T20:22:00.000Z');
    const on = buildTaskLoadPatch(
      { dailyCap: 40 },
      DEFAULT_TASK_LOAD,
      undefined,
      t1,
    );
    expect(on.capSince).toBe(t1.toISOString());
    const edited = buildTaskLoadPatch(
      { dailyCap: 30, members: { a: { dailyCap: 50 } } },
      on,
      undefined,
      new Date('2026-11-11T05:00:00.000Z'),
    );
    expect(edited.capSince).toBe(t1.toISOString());
    const off = buildTaskLoadPatch(
      { dailyCap: 0, members: { a: null } },
      edited,
    );
    expect(off.capSince).toBeNull();
    expect(anyCapOn(off)).toBe(false);
    // A member-only cap also counts as on.
    const memberOnly = buildTaskLoadPatch(
      { members: { b: { dailyCap: 10 } } },
      DEFAULT_TASK_LOAD,
      undefined,
      t1,
    );
    expect(memberOnly.capSince).toBe(t1.toISOString());
    expect(resolveTaskLoadSettings({ taskLoad: memberOnly }).capSince).toBe(
      t1.toISOString(),
    );
  });
});
