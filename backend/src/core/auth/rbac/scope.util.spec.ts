import { buildTeamDataScope } from './scope.util.js';

describe('buildTeamDataScope', () => {
  const members = [
    { userId: 'owner-1', role: 'owner', reportsToUserId: null, canSeeUnassigned: false },
    { userId: 'admin-a', role: 'admin', reportsToUserId: null, canSeeUnassigned: false },
    { userId: 'admin-b', role: 'admin', reportsToUserId: null, canSeeUnassigned: true },
    { userId: 'mgr-1', role: 'manager', reportsToUserId: 'admin-a', canSeeUnassigned: false },
    { userId: 'mgr-2', role: 'manager', reportsToUserId: 'admin-b', canSeeUnassigned: false },
    { userId: 'mgr-orphan', role: 'manager', reportsToUserId: null, canSeeUnassigned: false },
    { userId: 'sourabh', role: 'agent', reportsToUserId: 'mgr-1', canSeeUnassigned: false },
    { userId: 'priyanka', role: 'agent', reportsToUserId: 'mgr-1', canSeeUnassigned: false },
    { userId: 'other-agent', role: 'agent', reportsToUserId: 'mgr-2', canSeeUnassigned: false },
    { userId: 'orphan-agent', role: 'agent', reportsToUserId: null, canSeeUnassigned: false },
  ];

  it('gives owners unrestricted access including unassigned', () => {
    const scope = buildTeamDataScope(members, { userId: 'owner-1', role: 'owner' });
    expect(scope.unrestricted).toBe(true);
    expect(scope.includeUnassigned).toBe(true);
  });

  it('limits a manager to self plus their agents, never unassigned', () => {
    const scope = buildTeamDataScope(members, { userId: 'mgr-1', role: 'manager' });
    expect(scope.unrestricted).toBe(false);
    expect(scope.includeUnassigned).toBe(false);
    expect(scope.assignedUserIds.sort()).toEqual(
      ['mgr-1', 'priyanka', 'sourabh'].sort(),
    );
  });

  it('does not show orphan agents to a manager', () => {
    const scope = buildTeamDataScope(members, { userId: 'mgr-1', role: 'manager' });
    expect(scope.assignedUserIds).not.toContain('orphan-agent');
    expect(scope.assignedUserIds).not.toContain('other-agent');
  });

  it('gives admins unrestricted access including unassigned', () => {
    const scope = buildTeamDataScope(members, { userId: 'admin-a', role: 'admin' });
    expect(scope.unrestricted).toBe(true);
    expect(scope.includeUnassigned).toBe(true);
  });

  it('scopes agents to themselves', () => {
    const scope = buildTeamDataScope(members, { userId: 'sourabh', role: 'agent' });
    expect(scope).toEqual({
      unrestricted: false,
      assignedUserIds: ['sourabh'],
      includeUnassigned: false,
    });
  });
});
