import { PgDialect } from 'drizzle-orm/pg-core';
import { canSeeLowStock, factoryCountsSelect, factoryOrgWide, factoryTaskWhere } from './factory-today.util.js';

const dialect = new PgDialect();

describe('factory today counts', () => {
  it('owner, admin and manager see the whole factory; a worker only their slips', () => {
    expect(factoryOrgWide('owner')).toBe(true);
    expect(factoryOrgWide('manager')).toBe(true);
    expect(factoryOrgWide('agent')).toBe(false);
    expect(factoryOrgWide(undefined)).toBe(false);
    const mine = dialect.sqlToQuery(factoryTaskWhere('org-1', 'user-1', 'agent'));
    expect(mine.params).toEqual(expect.arrayContaining(['org-1', 'user-1', 'fms', 'material']));
    const all = dialect.sqlToQuery(factoryTaskWhere('org-1', 'user-1', 'owner'));
    expect(all.params).not.toContain('user-1');
  });

  it('low stock only for owner and admin', () => {
    expect(canSeeLowStock('owner')).toBe(true);
    expect(canSeeLowStock('admin')).toBe(true);
    expect(canSeeLowStock('manager')).toBe(false);
    expect(canSeeLowStock('agent')).toBe(false);
  });

  it('counts use the org day and now', () => {
    const dayStart = new Date('2026-11-15T18:30:00.000Z');
    const dayEnd = new Date('2026-11-16T18:30:00.000Z');
    const now = new Date('2026-11-16T06:00:00.000Z');
    const sel = factoryCountsSelect({ dayStart, dayEnd }, now);
    const due = dialect.sqlToQuery(sel.dueToday);
    expect(due.params).toEqual(expect.arrayContaining([dayStart.toISOString(), dayEnd.toISOString(), 'todo', 'blocked']));
    expect(dialect.sqlToQuery(sel.late).params).toContain(now.toISOString());
    expect(dialect.sqlToQuery(sel.blocked).sql).toContain("'blocked'");
    expect(dialect.sqlToQuery(sel.doneToday).params).toContain(dayStart.toISOString());
  });
});
