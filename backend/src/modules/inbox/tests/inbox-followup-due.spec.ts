import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  followupDueCondition,
  parseFollowupDue,
} from '../utils/inbox-latest-task.util.js';

const dialect = new PgDialect();
const dayStart = new Date('2026-10-27T18:30:00.000Z'); // 28 Oct 00:00 IST
const nextDayStart = new Date('2026-10-28T18:30:00.000Z');

function render(due: Parameters<typeof followupDueCondition>[2]) {
  return dialect.sqlToQuery(
    followupDueCondition('org-1', sql`c.active_lead_id`, due, dayStart, nextDayStart),
  );
}

describe('inbox follow-up due filter', () => {
  it('accepts only the known values', () => {
    expect(parseFollowupDue('Today')).toBe('today');
    expect(parseFollowupDue(' overdue ')).toBe('overdue');
    expect(parseFollowupDue('')).toBeNull();
    expect(parseFollowupDue('tomorrow')).toBeNull();
    expect(parseFollowupDue(undefined)).toBeNull();
  });

  it('today is the org day of the earliest upcoming follow-up', () => {
    const q = render('today');
    expect(q.sql).toContain('min(lf.due_at)');
    expect(q.sql).toContain('lf.status::text IN');
    expect(q.params).toEqual(
      expect.arrayContaining([
        'org-1',
        'scheduled',
        'snoozed',
        dayStart.toISOString(),
        nextDayStart.toISOString(),
      ]),
    );
  });

  it('overdue and later use one boundary each, none checks for no follow-up', () => {
    expect(render('overdue').params).toContain(dayStart.toISOString());
    expect(render('overdue').params).not.toContain(nextDayStart.toISOString());
    expect(render('due').params).toContain(nextDayStart.toISOString());
    expect(render('later').sql).toContain('>=');
    expect(render('none').sql).toContain('IS NULL');
  });
});
