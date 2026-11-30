import { groupHandoffOrgIds, groupHasOwnAction } from './group-handoff.util';

const SELF = '238a3f44-07f2-4ae6-9ff9-79faa14f0271';
const STONE = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';

describe('groupHandoffOrgIds', () => {
  it('reads the org list and drops itself, repeats and junk', () => {
    expect(
      groupHandoffOrgIds(
        { whatsappGroupHandoff: { orgIds: [STONE, SELF, STONE, 'x', null] } },
        SELF,
      ),
    ).toEqual([STONE]);
  });

  it('is empty when not set', () => {
    expect(groupHandoffOrgIds(null, SELF)).toEqual([]);
    expect(groupHandoffOrgIds({}, SELF)).toEqual([]);
    expect(groupHandoffOrgIds({ whatsappGroupHandoff: {} }, SELF)).toEqual([]);
  });
});

describe('groupHasOwnAction', () => {
  it('keeps groups that have a job', () => {
    expect(groupHasOwnAction({ type: 'provide_support' })).toBe(true);
    expect(groupHasOwnAction({ type: 'none' })).toBe(false);
    expect(groupHasOwnAction({})).toBe(false);
    expect(groupHasOwnAction(null)).toBe(false);
  });
});
