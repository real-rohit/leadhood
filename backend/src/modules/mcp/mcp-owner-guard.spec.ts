import { ForbiddenException } from '@nestjs/common';
import {
  assertOwnerChangeAllowed,
  ownerChanges,
  ownerGuardMessage,
  type OwnedRecord,
} from './mcp-owner-guard';

const iliyasLead: OwnedRecord = {
  id: 'l1',
  name: 'Ajeng Gonmei',
  ownerId: 'iliyas',
  ownerName: 'iliyas',
};
const freeLead: OwnedRecord = {
  id: 'l2',
  name: 'New buyer',
  ownerId: null,
  ownerName: null,
};

/** Fake drizzle chain: every select resolves to the given rows. */
function fakeDb(rows: OwnedRecord[]) {
  const chain: any = {
    select: () => chain,
    from: () => chain,
    leftJoin: () => chain,
    where: () =>
      Object.assign(Promise.resolve(rows), {
        limit: () => Promise.resolve(rows),
      }),
  };
  return chain;
}

describe('MCP owner guard', () => {
  it('flags only leads whose existing owner would change', () => {
    expect(ownerChanges([iliyasLead, freeLead], 'priyanka')).toEqual([
      iliyasLead,
    ]);
    expect(ownerChanges([iliyasLead], 'iliyas')).toEqual([]);
    expect(ownerChanges([iliyasLead], null)).toEqual([iliyasLead]);
    expect(ownerChanges([freeLead], 'priyanka')).toEqual([]);
  });

  it('names the lead and current owner in English', () => {
    const msg = ownerGuardMessage('assign_lead', [iliyasLead]);
    expect(msg).toContain('"Ajeng Gonmei" (now with iliyas)');
    expect(msg).toContain('confirm=true');
  });

  it('blocks moving an owned lead without confirm', async () => {
    await expect(
      assertOwnerChangeAllowed(
        fakeDb([iliyasLead]),
        'org',
        'assign_lead',
        {},
        {
          leadIds: ['l1'],
          userId: 'priyanka',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets an unowned lead or a confirmed move through', async () => {
    await expect(
      assertOwnerChangeAllowed(
        fakeDb([freeLead]),
        'org',
        'assign_lead',
        {},
        {
          leadIds: ['l2'],
          userId: 'priyanka',
        },
      ),
    ).resolves.toBeUndefined();
    await expect(
      assertOwnerChangeAllowed(
        fakeDb([iliyasLead]),
        'org',
        'assign_lead',
        { confirm: true },
        {
          leadIds: ['l1'],
          userId: 'priyanka',
        },
      ),
    ).resolves.toBeUndefined();
  });

  it('guards bulk moves by current owner and chats too', async () => {
    await expect(
      assertOwnerChangeAllowed(
        fakeDb([iliyasLead]),
        'org',
        'bulk_reassign_leads',
        {},
        {
          fromUserId: 'iliyas',
          userId: 'priyanka',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      assertOwnerChangeAllowed(
        fakeDb([iliyasLead]),
        'org',
        'assign_conversation',
        {},
        {
          conversationId: 'c1',
          userId: 'priyanka',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
