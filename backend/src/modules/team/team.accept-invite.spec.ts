jest.mock('../organizations/org-phone-hide.util.js', () => ({
  ...jest.requireActual('../organizations/org-phone-hide.util.js'),
  hideOrgPhoneContactsSafe: jest.fn(async () => ({ conversations: 1, leads: 1 })),
}));
jest.mock('bcrypt', () => ({ compare: jest.fn(async () => true), hash: jest.fn(async () => 'h') }));

import { hideOrgPhoneContactsSafe } from '../organizations/org-phone-hide.util.js';
import { TeamService } from './team.service.js';

const ORG = 'org-1';
const invitation = {
  id: 'inv-1',
  token: 't',
  status: 'pending',
  email: 'a@b.c',
  role: 'agent',
  organizationId: ORG,
  invitedBy: 'owner-1',
  expiresAt: new Date(Date.now() + 86_400_000),
};

/** Select results in call order: invitation, user, existing membership. */
function service(user: any, alreadyMember: any) {
  const selects = [[invitation], [user], alreadyMember ? [alreadyMember] : []];
  const chain = (rows: unknown[]) => {
    const c: any = { from: () => c, where: () => c, limit: async () => rows };
    return c;
  };
  const tx: any = {
    select: () => chain(selects.shift() ?? []),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
    insert: () => ({
      values: () => ({ returning: async () => [{ id: 'm-1', userId: user.id, organizationId: ORG }] }),
    }),
  };
  const db: any = {
    select: () => chain(selects.shift() ?? []),
    transaction: (fn: any) => fn(tx),
  };
  return new TeamService({ db } as any, {} as any);
}

describe('TeamService.acceptInvite org phone hide', () => {
  beforeEach(() => (hideOrgPhoneContactsSafe as jest.Mock).mockClear());

  it('hides old chats of the numbers an existing login brings', async () => {
    const user = { id: 'u-1', name: 'Old', email: 'a@b.c', passwordHash: 'x', profile: { whatsappNumber: '+91 98765 43210' } };
    const res = await service(user, null).acceptInvite({ token: 't', password: 'secret123' } as any);
    expect(hideOrgPhoneContactsSafe).toHaveBeenCalledTimes(1);
    const [, org, phones, opts] = (hideOrgPhoneContactsSafe as jest.Mock).mock.calls[0];
    expect(org).toBe(ORG);
    expect(phones).toHaveLength(1);
    expect(opts.performedById).toBe('owner-1');
    expect(res).not.toHaveProperty('joinedProfile');
  });

  it('does nothing when the login was already a member or has no number', async () => {
    const user = { id: 'u-1', name: 'Old', email: 'a@b.c', passwordHash: 'x', profile: { whatsappNumber: '+91 98765 43210' } };
    await service(user, { id: 'm-0' }).acceptInvite({ token: 't', password: 'secret123' } as any);
    await service({ ...user, profile: {} }, null).acceptInvite({ token: 't', password: 'secret123' } as any);
    expect(hideOrgPhoneContactsSafe).not.toHaveBeenCalled();
  });
});
