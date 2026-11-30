import {
  audienceIncludes,
  audienceIsEmpty,
  matchNames,
  normalizeAudience,
  resolveAudienceUserIds,
  teamIdsOf,
} from './assistant-audience.util.js';

const members = [
  { userId: 'owner1', role: 'owner' },
  { userId: 'ankit', role: 'agent' },
  { userId: 'saurabh', role: 'agent' },
  { userId: 'mgr', role: 'manager' },
];
const teams = [
  { id: 'uae', memberUserIds: ['ankit'], leadUserId: 'mgr' },
  { id: 'fms', memberUserIds: ['saurabh'], leadUserId: null },
];

describe('AI Agent directive audience', () => {
  it('everyone', () => {
    expect(resolveAudienceUserIds({ all: true }, members, teams)).toEqual(['owner1', 'ankit', 'saurabh', 'mgr']);
  });

  it('named members only', () => {
    expect(resolveAudienceUserIds({ userIds: ['ankit'] }, members, teams)).toEqual(['ankit']);
  });

  it('a team reaches its members and its lead', () => {
    expect(resolveAudienceUserIds({ teamIds: ['uae'] }, members, teams)).toEqual(['ankit', 'mgr']);
    expect(teamIdsOf('mgr', teams)).toEqual(['uae']);
  });

  it('roles, case-insensitive; unknown roles dropped', () => {
    expect(resolveAudienceUserIds({ roles: ['AGENT', 'ghost'] }, members, teams)).toEqual(['ankit', 'saurabh']);
    expect(normalizeAudience({ roles: ['ghost'] })).toEqual({});
  });

  it('a mix matches any part, once', () => {
    expect(resolveAudienceUserIds({ userIds: ['ankit'], teamIds: ['fms'], roles: ['manager'] }, members, teams)).toEqual([
      'ankit',
      'saurabh',
      'mgr',
    ]);
  });

  it('empty audience reaches nobody', () => {
    expect(audienceIsEmpty(normalizeAudience({}))).toBe(true);
    expect(audienceIsEmpty(normalizeAudience({ all: false, userIds: [] }))).toBe(true);
    expect(resolveAudienceUserIds({}, members, teams)).toEqual([]);
    expect(audienceIncludes({}, { userId: 'ankit', role: 'agent' }, ['uae'])).toBe(false);
  });

  it('junk in stored audience is ignored', () => {
    expect(normalizeAudience({ all: 'yes', userIds: [1, '', ' ankit ', 'ankit'], teamIds: 'uae' })).toEqual({ userIds: ['ankit'] });
  });

  it('matches names the model wrote; ambiguous or unknown names come back', () => {
    const rows = [
      { id: '1', name: 'Ankit Sharma' },
      { id: '2', name: 'Ankita Jain' },
      { id: '3', name: 'Saurabh' },
    ];
    expect(matchNames(['saurabh'], rows)).toEqual({ ids: ['3'], unknown: [] });
    expect(matchNames(['Ankit Sharma'], rows)).toEqual({ ids: ['1'], unknown: [] });
    expect(matchNames(['ankit'], rows).unknown).toEqual(['ankit']);
    expect(matchNames(['Rahul'], rows)).toEqual({ ids: [], unknown: ['Rahul'] });
  });
});
