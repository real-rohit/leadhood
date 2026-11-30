import {
  filterOwnLooks,
  isOwnLookVisible,
  isPaidSharedConnection,
  isSharedConnection,
  loadAvatarOwners,
  lookGroupId,
  type AvatarOwnerSets,
} from './heygen-avatar-owners.js';

const sets = (): AvatarOwnerSets => ({
  mine: { looks: new Set(['look-mine']), groups: new Set(['group-mine']) },
  others: { looks: new Set(['look-other']), groups: new Set(['group-other']) },
});

describe('HeyGen avatar owners', () => {
  it('reads the group of a look from either spelling', () => {
    expect(lookGroupId({ group_id: 'g1' })).toBe('g1');
    expect(lookGroupId({ avatar_group_id: 'g2' })).toBe('g2');
    expect(lookGroupId({ id: 'x' })).toBeNull();
  });

  it('knows a platform-shared connection', () => {
    expect(isSharedConnection({ organizationId: 'a' }, 'b')).toBe(true);
    expect(isSharedConnection({ organizationId: 'a' }, 'a')).toBe(false);
    expect(isSharedConnection(null, 'a')).toBe(false);
    expect(isSharedConnection({}, 'a')).toBe(false);
    // A sister org's connection (same owner) still hides its avatars, but is paid by its own plan.
    expect(isSharedConnection({ organizationId: 'a', sister: true }, 'b')).toBe(true);
    expect(isPaidSharedConnection({ organizationId: 'a', sister: true }, 'b')).toBe(false);
    expect(isPaidSharedConnection({ organizationId: 'a' }, 'b')).toBe(true);
    expect(isPaidSharedConnection({ organizationId: 'a' }, 'a')).toBe(false);
  });

  it('counts only the avatars a sister org (same owner) shares as its own', async () => {
    // Each db query answers with the next result: registrations, this org's owners, their other orgs, those orgs' settings.
    const fakeDb = (answers: unknown[][]) => {
      const queue = [...answers];
      const chain: any = {
        from: () => chain,
        where: () => chain,
        innerJoin: () => chain,
        then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(queue.shift() ?? []).then(ok, bad),
      };
      return { select: () => chain };
    };
    const regs = [
      { organizationId: 'stone', groupId: 'g-ankit', lookId: 'l-ankit' },
      { organizationId: 'stone', groupId: 'g-jatin', lookId: 'l-jatin' },
      { organizationId: 'other', groupId: 'g-x', lookId: 'l-x' },
    ];
    const stoneShares = [{ id: 'stone', settings: { heygenSharedAvatarGroups: ['g-ankit'] } }];
    const sets = await loadAvatarOwners(fakeDb([regs, [{ userId: 'u-ankit' }], [{ organizationId: 'stone' }], stoneShares]), 'ventaiq');
    expect(sets.mine.groups.has('g-ankit')).toBe(true);
    expect(sets.others.groups.has('g-jatin')).toBe(true);
    expect(sets.others.groups.has('g-x')).toBe(true);
    const nothingShared = await loadAvatarOwners(
      fakeDb([regs, [{ userId: 'u-ankit' }], [{ organizationId: 'stone' }], [{ id: 'stone', settings: {} }]]),
      'ventaiq',
    );
    expect(nothingShared.mine.groups.size).toBe(0);
    const alone = await loadAvatarOwners(fakeDb([regs, [{ userId: 'u-other' }], []]), 'ventaiq');
    expect(alone.mine.groups.size).toBe(0);
    expect(alone.others.groups.has('g-ankit')).toBe(true);
  });

  it('shows an org its own avatars by look id or by group', () => {
    expect(isOwnLookVisible({ id: 'look-mine' }, sets(), true)).toBe(true);
    expect(isOwnLookVisible({ id: 'new-look', group_id: 'group-mine' }, sets(), true)).toBe(true);
  });

  it('hides another org avatar, shared or not', () => {
    expect(isOwnLookVisible({ id: 'look-other' }, sets(), true)).toBe(false);
    expect(isOwnLookVisible({ id: 'z', avatar_group_id: 'group-other' }, sets(), false)).toBe(false);
  });

  it('hides an unregistered private avatar on a shared account only', () => {
    expect(isOwnLookVisible({ id: 'unknown' }, sets(), true)).toBe(false);
    expect(isOwnLookVisible({ id: 'unknown' }, sets(), false)).toBe(true);
  });

  it('filters a list', () => {
    const looks = [{ id: 'look-mine' }, { id: 'look-other' }, { id: 'unknown' }];
    expect(filterOwnLooks(looks, sets(), true).map((l) => l.id)).toEqual(['look-mine']);
    expect(filterOwnLooks(looks, sets(), false).map((l) => l.id)).toEqual(['look-mine', 'unknown']);
  });
});
