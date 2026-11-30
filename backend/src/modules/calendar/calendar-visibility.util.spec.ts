import { calendarVisibility, employeeLinkedUserIds } from './calendar-visibility.util.js';

const members = [
  { userId: 'owner', role: 'owner', reportsToUserId: null },
  { userId: 'admin', role: 'admin', reportsToUserId: null },
  { userId: 'mgr', role: 'manager', reportsToUserId: null },
  { userId: 'a1', role: 'agent', reportsToUserId: 'mgr' },
  { userId: 'a2', role: 'agent', reportsToUserId: 'mgr' },
  { userId: 'a3', role: 'agent', reportsToUserId: null },
];
const teams = [{ id: 'team-x', memberUserIds: ['a3'] }];
const employees = [
  // Reports to the manager.
  { id: 'ai-boss', reportsTo: ['mgr'], sponsorUserId: null, watches: { userIds: [], teamIds: [] } },
  // Acts as agent a1.
  { id: 'ai-sponsor', reportsTo: ['owner'], sponsorUserId: 'a1', watches: null },
  // Looks after a team that has a3.
  { id: 'ai-team', reportsTo: ['owner'], sponsorUserId: null, watches: { userIds: [], teamIds: ['team-x'] } },
  // Only the owner's.
  { id: 'ai-owner', reportsTo: ['owner'], sponsorUserId: null, watches: { userIds: ['owner'], teamIds: [] } },
];
const vis = (userId: string, role: string) => calendarVisibility({ viewer: { userId, role }, members, employees, teams });

describe('calendarVisibility', () => {
  it('owner and admin see every member and every AI employee', () => {
    for (const [id, role] of [['owner', 'owner'], ['admin', 'admin']]) {
      const v = vis(id, role);
      expect(v.orgWide).toBe(true);
      expect([...v.memberIds].sort()).toEqual(members.map((m) => m.userId).sort());
      expect([...v.employeeIds].sort()).toEqual(['ai-boss', 'ai-owner', 'ai-sponsor', 'ai-team']);
    }
    expect([...vis('owner', 'owner').myEmployeeIds].sort()).toEqual(['ai-owner', 'ai-sponsor', 'ai-team']);
  });

  it('a manager sees their team and the AI employees linked to anyone in it', () => {
    const v = vis('mgr', 'manager');
    expect(v.orgWide).toBe(false);
    expect([...v.memberIds].sort()).toEqual(['a1', 'a2', 'mgr']);
    // ai-boss reports to them; ai-sponsor acts as a1 (their agent). Not ai-team (a3 is not theirs).
    expect([...v.employeeIds].sort()).toEqual(['ai-boss', 'ai-sponsor']);
    expect([...v.myEmployeeIds]).toEqual(['ai-boss']);
  });

  it('an agent sees only themself plus the AI employees that work for them', () => {
    expect([...vis('a1', 'agent').memberIds]).toEqual(['a1']);
    expect([...vis('a1', 'agent').employeeIds]).toEqual(['ai-sponsor']);
    // Looked after through a team.
    expect([...vis('a3', 'agent').employeeIds]).toEqual(['ai-team']);
    // Nothing linked.
    expect([...vis('a2', 'agent').employeeIds]).toEqual([]);
  });

  it('expands teams in watches', () => {
    expect([...employeeLinkedUserIds(employees[2], teams)].sort()).toEqual(['a3', 'owner']);
  });
});
