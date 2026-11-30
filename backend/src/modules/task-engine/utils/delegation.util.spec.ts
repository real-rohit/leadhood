import { normalizeTaskEngineSettings } from '../task-engine-settings.service.js';
import {
  delegationColour,
  delegationTally,
  matchMember,
  overdueByDoer,
  sensibleDue,
} from './delegation.util.js';

const rules = normalizeTaskEngineSettings({}).delegation;
const now = new Date('2026-10-15T06:00:00.000Z');
const later = new Date('2026-10-16T06:00:00.000Z');
const earlier = new Date('2026-10-14T06:00:00.000Z');
const open = (dueAt: Date | null, n = 0) => ({
  status: 'todo',
  dueAt,
  completedAt: null,
  dueChangeCount: n,
});

describe('delegationColour (defaults: Yellow 1, Red 2, overdue Red, freeze)', () => {
  it('Green / Yellow / Red by date changes, as in the design', () => {
    expect(delegationColour(open(later, 0), rules, now)).toBe('green');
    expect(delegationColour(open(later, 1), rules, now)).toBe('yellow');
    expect(delegationColour(open(later, 2), rules, now)).toBe('red');
  });

  it('overdue is Red unless the rule is off', () => {
    expect(delegationColour(open(earlier), rules, now)).toBe('red');
    expect(
      delegationColour(open(earlier), { ...rules, overdueIsRed: false }, now),
    ).toBe('green');
  });

  it('done late stays Red when frozen; Green when not', () => {
    const doneLate = {
      status: 'done',
      dueAt: earlier,
      completedAt: now,
      dueChangeCount: 0,
    };
    const doneOnTime = { ...doneLate, dueAt: later };
    expect(delegationColour(doneLate, rules, later)).toBe('red');
    expect(delegationColour(doneOnTime, rules, later)).toBe('green');
    expect(
      delegationColour(doneLate, { ...rules, freezeOnDone: false }, later),
    ).toBe('green');
  });

  it('follows owner thresholds', () => {
    const strict = { ...rules, yellowAfterChanges: 2, redAfterChanges: 3 };
    expect(delegationColour(open(later, 1), strict, now)).toBe('green');
    expect(delegationColour(open(later, 2), strict, now)).toBe('yellow');
  });
});

describe('matchMember', () => {
  const team = [
    { id: 's', name: 'Saurabh Sharma' },
    { id: 'm', name: 'Mohsin Khan' },
    { id: 'r1', name: 'Rakesh Kumar' },
    { id: 'r2', name: 'Rakesh Jain' },
  ];
  it('matches full and first names, ignoring "ji"', () => {
    expect(matchMember('Saurabh', team)).toBe('s');
    expect(matchMember('mohsin ji', team)).toBe('m');
    expect(matchMember('Rakesh Jain', team)).toBe('r2');
  });
  it('returns null when two people share the name, or nobody matches', () => {
    expect(matchMember('Rakesh', team)).toBeNull();
    expect(matchMember('Suresh', team)).toBeNull();
    expect(matchMember('', team)).toBeNull();
  });
});

describe('sensibleDue', () => {
  it('keeps a real future time and drops junk / far past / far future', () => {
    expect(sensibleDue('2026-10-15T12:30:00.000Z', now)?.toISOString()).toBe(
      '2026-10-15T12:30:00.000Z',
    );
    expect(sensibleDue('kal', now)).toBeNull();
    expect(sensibleDue('2026-10-01T00:00:00Z', now)).toBeNull();
    expect(sensibleDue('2029-01-01T00:00:00Z', now)).toBeNull();
    expect(sensibleDue(null, now)).toBeNull();
  });
});

describe('delegationTally', () => {
  it('splits done on time / late and counts colours', () => {
    const t = delegationTally(
      [
        open(later, 0),
        open(earlier, 0),
        { status: 'done', dueAt: later, completedAt: now, dueChangeCount: 0 },
        { status: 'done', dueAt: earlier, completedAt: now, dueChangeCount: 1 },
        { status: 'done', dueAt: null, completedAt: now, dueChangeCount: 0 },
      ],
      rules,
      now,
    );
    expect(t).toEqual({
      total: 5,
      open: 2,
      done: 3,
      doneOnTime: 2,
      doneLate: 1,
      red: 2,
      yellow: 0,
      green: 3,
    });
  });
});

describe('overdueByDoer', () => {
  it('one group per doer, most tasks first, oldest first, shared left out', () => {
    const rows = [
      { id: 'a', assignedToId: 'p', dueAt: now },
      { id: 'b', assignedToId: 's', dueAt: now },
      { id: 'c', assignedToId: 's', dueAt: earlier },
      { id: 'd', assignedToId: null, dueAt: earlier },
    ];
    expect(
      overdueByDoer(rows).map((g) => [g.userId, g.tasks.map((t) => t.id)]),
    ).toEqual([
      ['s', ['c', 'b']],
      ['p', ['a']],
    ]);
  });
});
