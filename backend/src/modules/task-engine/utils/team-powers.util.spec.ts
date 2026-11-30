import { loadTeamPowers, taskInPeople } from './team-powers.util.js';

/** Fake db: first select() resolves to teams, second to roles. */
function fakeDb(teams: unknown[], roles: unknown[]) {
  const results = [teams, roles];
  let i = 0;
  const chain: any = {
    select: () => {
      const rows = results[i++];
      const q: any = { from: () => q, where: () => Promise.resolve(rows) };
      return q;
    },
  };
  return chain;
}

const roles = [
  { key: 'worker', sees: false, reassign: false, decide: false, fill: false },
  { key: 'supervisor', sees: true, reassign: true, decide: true, fill: true },
  { key: 'pc', sees: true, reassign: false, decide: true, fill: false },
];

describe('loadTeamPowers', () => {
  it('gives a supervisor every member of their team', async () => {
    const db = fakeDb(
      [{ members: ['sup', 'w1', 'w2'], roles: { sup: 'supervisor' } }],
      roles,
    );
    const p = await loadTeamPowers(db, 'org', 'sup');
    expect(p.seeIds.sort()).toEqual(['sup', 'w1', 'w2']);
    expect(p.reassignIds).toHaveLength(3);
  });

  it('gives a worker nothing', async () => {
    const db = fakeDb([{ members: ['sup', 'w1'], roles: { sup: 'supervisor' } }], roles);
    const p = await loadTeamPowers(db, 'org', 'w1');
    expect(p.seeIds).toEqual([]);
  });

  it('PC sees and decides, but cannot reassign', async () => {
    const db = fakeDb([{ members: ['pc1', 'w1'], roles: { pc1: 'pc' } }], roles);
    const p = await loadTeamPowers(db, 'org', 'pc1');
    expect(p.decideIds).toContain('w1');
    expect(p.reassignIds).toEqual([]);
  });

  it('ignores teams the person is not in', async () => {
    const db = fakeDb([{ members: ['w1'], roles: {} }], roles);
    const p = await loadTeamPowers(db, 'org', 'sup');
    expect(p.seeIds).toEqual([]);
  });
});

describe('taskInPeople', () => {
  it('matches assignee or candidates', () => {
    expect(taskInPeople({ assignedToId: 'a', candidateUserIds: null }, ['a'])).toBe(true);
    expect(taskInPeople({ assignedToId: null, candidateUserIds: ['b'] }, ['b'])).toBe(true);
    expect(taskInPeople({ assignedToId: 'c', candidateUserIds: [] }, ['a'])).toBe(false);
  });
});
