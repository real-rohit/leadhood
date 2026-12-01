jest.mock('bcrypt', () => ({
  compare: jest.fn(async () => true),
  hash: jest.fn(async () => 'h'),
}));
jest.mock('../organizations/org-phone-hide.util.js', () => ({
  ...jest.requireActual('../organizations/org-phone-hide.util.js'),
  hideOrgPhoneContactsSafe: jest.fn(async () => ({
    conversations: 0,
    leads: 0,
  })),
}));

import { BadRequestException } from '@nestjs/common';
import { TeamService, phoneInviteText } from './team.service.js';

const ORG = 'org-1';

/** A drizzle-like chain: every select/insert answers the next queued rows. */
function fakeDb(selects: unknown[][]) {
  const inserted: any[] = [];
  const chain = (rows: () => unknown[]) => {
    const c: any = {};
    for (const m of ['from', 'where', 'innerJoin', 'leftJoin', 'orderBy']) c[m] = () => c;
    c.limit = async () => rows();
    c.then = (ok: any, bad: any) => Promise.resolve(rows()).then(ok, bad);
    return c;
  };
  const insert = () => ({
    values: (v: any) => {
      inserted.push(v);
      const p: any = Promise.resolve(undefined);
      p.returning = async () => [{ id: `row-${inserted.length}`, ...v }];
      return p;
    },
  });
  const db: any = {
    select: () => chain(() => selects.shift() ?? []),
    insert,
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  };
  db.transaction = (fn: any) => fn(db);
  return { db, inserted };
}

function service(selects: unknown[][], queue?: any) {
  const { db, inserted } = fakeDb(selects);
  const config = { get: () => 'https://app.example.com' };
  const svc = new TeamService(
    { db } as any,
    config as any,
    undefined,
    undefined,
    queue,
  );
  return { svc, inserted };
}

describe('TeamService.inviteUser by phone', () => {
  it('rejects a bad number, and email + phone together', async () => {
    const { svc } = service([]);
    await expect(
      svc.inviteUser(ORG, 'owner-1', { phone: '12345', role: 'agent' } as any),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.inviteUser(ORG, 'owner-1', {
        phone: '9876543210',
        email: 'a@b.in',
        role: 'agent',
      } as any),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.inviteUser(ORG, 'owner-1', { role: 'agent' } as any),
    ).rejects.toThrow(BadRequestException);
  });

  it('saves the phone invite and sends the link from the connected QR number', async () => {
    const queue = { add: jest.fn(async () => undefined) };
    // membership by phone login, user by phone, org name, connected number
    const { svc, inserted } = service(
      [
        [],
        [],
        [{ companyName: 'Shree Marbles', slug: 'shree' }],
        [
          {
            providerInstanceId: 'org_1_x',
            provider: 'evolution',
            metadata: {},
          },
        ],
      ],
      queue,
    );
    const res: any = await svc.inviteUser(ORG, 'owner-1', {
      phone: '98765 43210',
      name: 'Ravi',
      role: 'agent',
    } as any);
    expect(inserted[0]).toMatchObject({
      email: null,
      phone: '919876543210',
      name: 'Ravi',
      role: 'agent',
    });
    expect(res.whatsapp).toBe('queued');
    expect(res.inviteUrl).toMatch(/^https:\/\/app\.example\.com\/invite\//);
    expect(queue.add).toHaveBeenCalledTimes(1);
    const [, job] = queue.add.mock.calls[0] as any[];
    expect(job).toMatchObject({
      to: '919876543210',
      isDirectInvite: true,
      providerInstanceId: 'org_1_x',
    });
    expect(job.text).toContain('Shree Marbles');
    expect(job.text).toContain(res.inviteUrl);
    expect(res.shareUrl).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  });

  it('without a QR number returns a WhatsApp share link instead', async () => {
    const queue = { add: jest.fn() };
    const { svc } = service([[], [], [{ companyName: 'Shree Marbles', slug: 'shree' }], []], queue);
    const res: any = await svc.inviteUser(ORG, 'owner-1', {
      phone: '9876543210',
      role: 'agent',
    } as any);
    expect(res.whatsapp).toBe('no_number');
    expect(queue.add).not.toHaveBeenCalled();
    expect(decodeURIComponent(res.shareUrl)).toContain(res.inviteUrl);
  });

  it('refuses a number that is already in the team', async () => {
    const { svc } = service([
      [{ userId: 'u-1', email: '919876543210@phone.ventaiq.invalid' }],
    ]);
    await expect(
      svc.inviteUser(ORG, 'owner-1', {
        phone: '9876543210',
        role: 'agent',
      } as any),
    ).rejects.toThrow('already part');
  });

  it('keeps email invites as before (no WhatsApp)', async () => {
    const queue = { add: jest.fn() };
    const { svc, inserted } = service([[]], queue);
    const res: any = await svc.inviteUser(ORG, 'owner-1', {
      email: 'Ravi@Shop.in',
      role: 'agent',
    } as any);
    expect(inserted[0]).toMatchObject({ email: 'ravi@shop.in', phone: null });
    expect(res.whatsapp).toBeUndefined();
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('TeamService.acceptInvite for a phone invite', () => {
  const invitation = {
    id: 'inv-1',
    token: 't',
    status: 'pending',
    email: null,
    phone: '919876543210',
    role: 'agent',
    organizationId: ORG,
    invitedBy: 'owner-1',
    expiresAt: new Date(Date.now() + 86_400_000),
  };

  it('creates a phone login (placeholder email + their number) and returns it to log in with', async () => {
    // invitation, user by phone (none), existing membership (none)
    const { svc, inserted } = service([[invitation], [], []]);
    const res: any = await svc.acceptInvite({
      token: 't',
      name: 'Ravi',
      password: 'secret123',
    });
    const user = inserted.find((v) => v.passwordHash);
    expect(user).toMatchObject({
      email: '919876543210@phone.ventaiq.invalid',
      name: 'Ravi',
      profile: { whatsappNumber: '919876543210' },
    });
    expect(res.email).toBe('919876543210@phone.ventaiq.invalid');
    expect(res.phone).toBe('919876543210');
  });
});

describe('phoneInviteText', () => {
  it('names the person, the business and the link', () => {
    const text = phoneInviteText({
      name: 'Ravi',
      organizationName: 'Shree Marbles',
      inviteUrl: 'https://x/invite/abc',
    });
    expect(text).toContain('Hi Ravi');
    expect(text).toContain('*Shree Marbles*');
    expect(text).toContain('https://x/invite/abc');
  });
});
