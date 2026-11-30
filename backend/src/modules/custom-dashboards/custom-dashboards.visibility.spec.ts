import { canViewDashboard, cleanGroupName } from './custom-dashboards.service.js';

const agent = (userId: string) => ({ role: 'agent', userId });

describe('canViewDashboard', () => {
  it('shows a dashboard with no limits to every member', () => {
    expect(
      canViewDashboard(agent('a1'), {
        visibleToRoles: [],
        visibleToUserIds: [],
      }),
    ).toBe(true);
  });

  it('shows a members-only dashboard to just those members', () => {
    const row = { visibleToRoles: [], visibleToUserIds: ['a1', 'a2'] };
    expect(canViewDashboard(agent('a1'), row)).toBe(true);
    expect(canViewDashboard(agent('a2'), row)).toBe(true);
    expect(canViewDashboard(agent('a3'), row)).toBe(false);
    expect(canViewDashboard({ role: 'manager', userId: 'm1' }, row)).toBe(
      false,
    );
  });

  it('lets a matching role or a chosen member in', () => {
    const row = { visibleToRoles: ['manager'], visibleToUserIds: ['a1'] };
    expect(canViewDashboard({ role: 'manager', userId: 'm1' }, row)).toBe(true);
    expect(canViewDashboard(agent('a1'), row)).toBe(true);
    expect(canViewDashboard(agent('a2'), row)).toBe(false);
  });

  it('always shows it to owners and admins', () => {
    const row = { visibleToRoles: [], visibleToUserIds: ['a1'] };
    expect(canViewDashboard({ role: 'owner', userId: 'o' }, row)).toBe(true);
    expect(canViewDashboard({ role: 'admin', userId: 'x' }, row)).toBe(true);
  });

  it('treats a missing member list (old rows) as empty', () => {
    expect(canViewDashboard(agent('a1'), { visibleToRoles: ['agent'] })).toBe(
      true,
    );
  });
});

describe('cleanGroupName', () => {
  it('trims and squeezes spaces', () => {
    expect(cleanGroupName('  Meta   Ads ')).toBe('Meta Ads');
  });
  it('treats empty as ungrouped', () => {
    expect(cleanGroupName('   ')).toBeNull();
    expect(cleanGroupName(null)).toBeNull();
    expect(cleanGroupName(undefined)).toBeNull();
  });
  it('keeps at most 60 characters', () => {
    expect(cleanGroupName('x'.repeat(80))).toHaveLength(60);
  });
});
