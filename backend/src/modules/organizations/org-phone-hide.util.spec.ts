import {
  hideForNewInstancePhone,
  hideOrgPhoneContacts,
  hideOrgPhoneContactsSafe,
  newMemberPhoneKeys,
  newOrgPhoneKeys,
  orgPhoneKeys,
  orgPhoneKeysMatch,
  removedMemberPhoneKeys,
  resetOrgPhoneHideMemory,
} from './org-phone-hide.util.js';

/** A db whose selects resolve to `rows`; any write fails the test. */
function readOnlyDb(rows: unknown[] = []) {
  const chain: any = {
    from: () => chain,
    where: () => Promise.resolve(rows),
  };
  return {
    select: jest.fn(() => chain),
    update: jest.fn(() => {
      throw new Error('write');
    }),
    transaction: jest.fn(() => {
      throw new Error('write');
    }),
  };
}

describe('org phone hide helpers', () => {
  beforeEach(() => resetOrgPhoneHideMemory());

  it('keys keep the country code, deduped; trunk 0 dropped; short, long and all-zero numbers ignored', () => {
    expect(
      orgPhoneKeys(['+91 98111 11111', '919811111111', '12345', '+10000000000', null, '', '09822222222', '9833333333']),
    ).toEqual(['919811111111', '9822222222', '9833333333']);
    expect(orgPhoneKeys(['12345678901234'])).toEqual([]);
  });

  it('a different country code is a different number; a bare 10-digit number matches any', () => {
    // +91 91755 51234 (member) vs +1 917-555-1234 (US export buyer): same last 10, not the same person.
    expect(orgPhoneKeysMatch('919175551234', '19175551234')).toBe(false);
    expect(orgPhoneKeysMatch('919175551234', '919175551234')).toBe(true);
    expect(orgPhoneKeysMatch('9175551234', '19175551234')).toBe(true);
    expect(orgPhoneKeysMatch('919175551234', '9175551234')).toBe(true);
    expect(orgPhoneKeysMatch('919175551234', '919175551235')).toBe(false);
  });

  it('only numbers new on the member count; removed ones are listed for restore', () => {
    expect(
      newMemberPhoneKeys(
        { whatsappNumber: '919811111111' },
        { whatsappNumber: '+91 98111 11111', extraWhatsappNumbers: ['919844444444'] },
      ),
    ).toEqual(['919844444444']);
    expect(newMemberPhoneKeys({ whatsappNumber: '919811111111' }, { whatsappNumber: '919811111111' })).toEqual([]);
    expect(newOrgPhoneKeys([null], ['919822222222'])).toEqual(['919822222222']);
    expect(
      removedMemberPhoneKeys(
        { whatsappNumber: '919811111111', extraWhatsappNumbers: ['919844444444'] },
        { whatsappNumber: '919811111111' },
      ),
    ).toEqual(['919844444444']);
  });

  it('dryRun only reads', async () => {
    const db = readOnlyDb([{ id: 'c1', phone: '919811111111' }]);
    const res = await hideOrgPhoneContacts(db, 'org-1', ['919811111111'], { dryRun: true });
    expect(res.conversations).toBe(1);
    // Dry run and real run share one plan, so the confirm counts match the toast.
    expect(db.select).toHaveBeenCalledTimes(2);
    expect(db.update).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('no usable numbers: no query at all', async () => {
    const db = readOnlyDb();
    expect(await hideOrgPhoneContacts(db, 'org-1', ['123'])).toEqual({ conversations: 0, leads: 0 });
    expect(db.select).not.toHaveBeenCalled();
  });

  it('instance phone: playground dummy and an unchanged phone never hide', async () => {
    const db = readOnlyDb();
    await hideForNewInstancePhone(
      db,
      { organizationId: 'org-1', providerInstanceId: 'playground_instance_org-1', phoneNumber: null },
      '919811111111',
    );
    await hideForNewInstancePhone(
      db,
      { organizationId: 'org-1', providerInstanceId: 'org_1', phoneNumber: '+91 98111 11111' },
      '919811111111',
    );
    expect(db.select).not.toHaveBeenCalled();
  });

  it('a failing hide never throws (the save that triggered it still succeeds)', async () => {
    const db = { select: () => { throw new Error('db down'); } };
    const logger = { warn: jest.fn() };
    await expect(hideOrgPhoneContactsSafe(db, 'org-1', ['919811111111'], { logger })).resolves.toEqual({
      conversations: 0,
      leads: 0,
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('overlapping hides of the same numbers share one run', async () => {
    let release: (v: unknown) => void = () => undefined;
    const db = {
      transaction: jest.fn(
        () => new Promise((r) => (release = () => r({ convIds: ['c1'], leadIds: [] }))),
      ),
    };
    const a = hideOrgPhoneContacts(db, 'org-1', ['919811111111']);
    const b = hideOrgPhoneContacts(db, 'org-1', ['+91 98111 11111']);
    release(undefined);
    expect(await a).toEqual({ conversations: 1, leads: 0 });
    expect(await b).toEqual({ conversations: 1, leads: 0 });
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('the same new instance phone seen by several syncs runs once', async () => {
    const db = { transaction: jest.fn(async () => ({ convIds: [], leadIds: [] })) };
    const inst = { organizationId: 'org-1', providerInstanceId: 'org_1', phoneNumber: null };
    await hideForNewInstancePhone(db, inst, '919811111111');
    await hideForNewInstancePhone(db, inst, '919811111111');
    await hideForNewInstancePhone(db, { ...inst, organizationId: 'org-2' }, '919811111111');
    expect(db.transaction).toHaveBeenCalledTimes(2);
  });
});
