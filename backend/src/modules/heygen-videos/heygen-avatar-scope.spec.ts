import {
  claimOwnerLooks,
  isLookUsable,
  ownerRegistrations,
  type AvatarOwnerSets,
} from './heygen-avatar-owners.js';

const sets = (): AvatarOwnerSets => ({
  mine: { looks: new Set(['look-mine']), groups: new Set(['group-mine']) },
  others: { looks: new Set(['look-other']), groups: new Set(['group-other']) },
});

const privateLooks = [
  { id: 'look-mine' },
  { id: 'look-other' },
  { id: 'look-in-other-group', group_id: 'group-other' },
  { id: 'look-free' },
];

describe('HeyGen look usage (start of a clip)', () => {
  it('never lets an org use a look registered to another org', () => {
    expect(isLookUsable('look-other', privateLooks, sets(), false)).toBe(false);
    expect(isLookUsable('look-other', privateLooks, sets(), true)).toBe(false);
    expect(isLookUsable('look-in-other-group', privateLooks, sets(), false)).toBe(false);
  });

  it('on a shared account an unregistered private look is refused, like in the list', () => {
    expect(isLookUsable('look-free', privateLooks, sets(), true)).toBe(false);
    expect(isLookUsable('look-free', privateLooks, sets(), false)).toBe(true);
  });

  it('own and public looks are allowed', () => {
    expect(isLookUsable('look-mine', privateLooks, sets(), true)).toBe(true);
    expect(isLookUsable('stock-anna', privateLooks, sets(), true)).toBe(true);
    expect(isLookUsable('', privateLooks, sets(), true)).toBe(false);
  });
});

describe('connection owner claims its unregistered avatars', () => {
  it('registers one row per group and per loose look, skipping known ones', () => {
    const rows = ownerRegistrations(
      [
        { id: 'look-mine' },
        { id: 'look-other' },
        { id: 'a1', group_id: 'g-new', name: 'Ankit' },
        { id: 'a2', group_id: 'g-new' },
        { id: 'a3', group_id: 'group-other' },
        { id: 'solo' },
      ],
      sets(),
    );
    expect(rows).toEqual([
      { groupId: 'g-new', lookId: 'a1', name: 'Ankit' },
      { groupId: null, lookId: 'solo', name: 'HeyGen avatar' },
    ]);
  });

  it('saves them and updates the sets; a failing insert never throws', async () => {
    const values: any[] = [];
    const db = {
      insert: () => ({
        values: (v: any) => {
          values.push(v);
          return { onConflictDoNothing: async () => (v.lookId === 'bad' ? Promise.reject(new Error('x')) : undefined) };
        },
      }),
    };
    const s = sets();
    const n = await claimOwnerLooks(db, 'org-1', [{ id: 'new-1' }, { id: 'bad' }], s);
    expect(n).toBe(1);
    expect(values.map((v) => v.organizationId)).toEqual(['org-1', 'org-1']);
    expect(s.mine.looks.has('new-1')).toBe(true);
    expect(s.mine.looks.has('bad')).toBe(false);
  });
});
