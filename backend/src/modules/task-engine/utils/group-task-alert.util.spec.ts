import { groupReminderDue, groupTaskLines } from './group-task-alert.util.js';

const rules = {
  remindBeforeMinutes: 60,
  remindLateEveryHours: 24,
  remindNoDateEveryDays: 2,
};
const H = 60 * 60 * 1000;
const now = new Date('2026-11-30T12:00:00Z');
const created = new Date(now.getTime() - 5 * H);

describe('groupReminderDue', () => {
  it('reminds once within the hour before the due time', () => {
    const dueAt = new Date(now.getTime() + 30 * 60 * 1000);
    expect(
      groupReminderDue({ dueAt, createdAt: created, last: {} }, rules, now),
    ).toBe('soon');
    expect(
      groupReminderDue(
        { dueAt, createdAt: created, last: { soon: now.toISOString() } },
        rules,
        now,
      ),
    ).toBeNull();
  });

  it('says nothing when the due time is far away', () => {
    const dueAt = new Date(now.getTime() + 3 * H);
    expect(
      groupReminderDue({ dueAt, createdAt: created, last: {} }, rules, now),
    ).toBeNull();
  });

  it('reminds when late, then every 24 hours', () => {
    const dueAt = new Date(now.getTime() - H);
    expect(
      groupReminderDue({ dueAt, createdAt: created, last: {} }, rules, now),
    ).toBe('late');
    const recent = new Date(now.getTime() - 2 * H).toISOString();
    // A reminder from before the due time (date moved) does not count.
    expect(
      groupReminderDue(
        { dueAt, createdAt: created, last: { late: recent } },
        rules,
        now,
      ),
    ).toBe('late');
    const afterDue = new Date(now.getTime() - 0.5 * H).toISOString();
    expect(
      groupReminderDue(
        { dueAt, createdAt: created, last: { late: afterDue } },
        rules,
        now,
      ),
    ).toBeNull();
    const oldDue = new Date(now.getTime() - 30 * H);
    const dayAgo = new Date(now.getTime() - 25 * H).toISOString();
    expect(
      groupReminderDue(
        { dueAt: oldDue, createdAt: created, last: { late: dayAgo } },
        rules,
        now,
      ),
    ).toBe('late');
  });

  it('reminds no-date work every 2 days', () => {
    expect(
      groupReminderDue(
        { dueAt: null, createdAt: created, last: {} },
        rules,
        now,
      ),
    ).toBeNull();
    const old = new Date(now.getTime() - 49 * H);
    expect(
      groupReminderDue({ dueAt: null, createdAt: old, last: {} }, rules, now),
    ).toBe('open');
  });

  it('0 switches a kind off', () => {
    const off = {
      remindBeforeMinutes: 0,
      remindLateEveryHours: 0,
      remindNoDateEveryDays: 0,
    };
    expect(
      groupReminderDue(
        {
          dueAt: new Date(now.getTime() + 60000),
          createdAt: created,
          last: {},
        },
        off,
        now,
      ),
    ).toBeNull();
    expect(
      groupReminderDue(
        { dueAt: new Date(now.getTime() - H), createdAt: created, last: {} },
        off,
        now,
      ),
    ).toBeNull();
    expect(
      groupReminderDue(
        { dueAt: null, createdAt: new Date(0), last: {} },
        off,
        now,
      ),
    ).toBeNull();
  });
});

describe('groupTaskLines', () => {
  it('names the work, the doer, the giver, who gets it done and by when', () => {
    expect(
      groupTaskLines('english', {
        title: 'Arrange labour for loading',
        doerName: 'Vikram',
        giverName: 'Ankit',
        alsoTellNames: ['Saurabh'],
        dueText: '1 Dec, 6:00 pm',
      }),
    ).toEqual([
      'Arrange labour for loading',
      'Who does it: Vikram',
      'Given by Ankit',
      'Gets it done: Saurabh',
      'Due: 1 Dec, 6:00 pm',
    ]);
  });
});
