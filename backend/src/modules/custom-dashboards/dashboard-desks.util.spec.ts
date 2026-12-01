import { matchByName, nameKey, presetDesks } from './dashboard-desks.util.js';
import { canSeeDesk, parseDesk } from './dashboard-desks.service.js';

const dash = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, ...extra });

describe('dashboard desks', () => {
  const all = [
    dash('a', 'Block Arrival'),
    dash('b', '🧱 Block cost and recovery'),
    dash('c', 'Chemical Stock (daily)'),
    dash('d', 'Calling Team'),
    dash('e', 'Follow up & Bot'),
    dash('f', 'Sales overview', { pinned: true }),
    dash('g', 'Leads by city', { updatedAt: '2026-11-15T00:00:00Z' }),
  ];

  it('normalises names (case, &, punctuation)', () => {
    expect(nameKey('Follow-up & Bot')).toBe(nameKey('follow up and bot'));
  });

  it('matches preset dashboards by name and skips missing ones, in preset order', () => {
    expect(matchByName(all, ['Block Arrival', 'Block Cost & Recovery', 'Cutting Main Forma', 'Chemical Stock'])).toEqual(['a', 'b', 'c']);
  });

  it('builds Owner, Factory and Calling desks', () => {
    const [owner, factory, calling] = presetDesks(all);
    expect(factory.dashboardIds).toEqual(['a', 'b', 'c']);
    expect(calling.dashboardIds).toEqual(['d', 'e']);
    // Owner: pinned first, then the newest, never one already on another desk.
    expect(owner.dashboardIds).toEqual(['f', 'g']);
    expect(owner.widgets.map((w) => w.kind)).toContain('today');
  });

  it('shows a desk by role, by name or when given; owner / admin see all', () => {
    const desk = { id: 'x', roles: ['manager'], userIds: ['u2'] };
    expect(canSeeDesk({ role: 'owner', userId: 'u1' }, desk, [])).toBe(true);
    expect(canSeeDesk({ role: 'manager', userId: 'u1' }, desk, [])).toBe(true);
    expect(canSeeDesk({ role: 'agent', userId: 'u2' }, desk, [])).toBe(true);
    expect(canSeeDesk({ role: 'agent', userId: 'u3' }, desk, ['x'])).toBe(true);
    expect(canSeeDesk({ role: 'agent', userId: 'u3' }, desk, [])).toBe(false);
  });

  it('drops unknown roles and widget kinds', () => {
    const d = parseDesk({ name: ' Yard ', roles: ['agent', 'boss'], widgets: [{ kind: 'tasks', size: 'huge' }, { kind: 'note' }] });
    expect(d.name).toBe('Yard');
    expect(d.roles).toEqual(['agent']);
    expect(d.widgets).toEqual([{ kind: 'tasks', size: 'small' }]);
    expect(() => parseDesk({ name: '' })).toThrow('Desk name is required');
  });
});
