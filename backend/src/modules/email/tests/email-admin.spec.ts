import {
  buildDnsRecords,
  canManageOrgMail,
  defaultDkimSelector,
  generateDkimKeyPair,
} from '../services/email-admin.service';
import {
  emailNormalizedId,
  threadKeyFor,
} from '../services/email-inbound.service';

describe('email admin rules', () => {
  const org = 'org-1';
  it('only the org owner or a super admin manages addresses', () => {
    expect(
      canManageOrgMail(
        { userId: 'u', organizationId: org, role: 'owner' },
        org,
      ),
    ).toBe(true);
    expect(
      canManageOrgMail(
        { userId: 'u', organizationId: org, role: 'admin' },
        org,
      ),
    ).toBe(false);
    expect(
      canManageOrgMail(
        { userId: 'u', organizationId: org, role: 'agent' },
        org,
      ),
    ).toBe(false);
    expect(
      canManageOrgMail(
        { userId: 'u', organizationId: 'other', role: 'owner' },
        org,
      ),
    ).toBe(false);
    expect(
      canManageOrgMail(
        { userId: 'u', organizationId: null, isSuperAdmin: true },
        org,
      ),
    ).toBe(true);
  });

  it('DNS records for the switch', () => {
    process.env.EMAIL_SERVER_IPV4 = '93.127.167.73';
    process.env.EMAIL_SERVER_IPV6 = '2a02:4780:12:36ae::1';
    process.env.EMAIL_MX_HOST = 'mail.ventaiq.si';
    const recs = buildDnsRecords('ventaiq.si', 'v202610', 'PUBKEY');
    expect(recs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'A',
          name: 'mail',
          value: '93.127.167.73',
        }),
        expect.objectContaining({
          type: 'AAAA',
          name: 'mail',
          value: '2a02:4780:12:36ae::1',
        }),
        expect.objectContaining({
          type: 'MX',
          name: '@',
          value: 'mail.ventaiq.si',
          priority: 10,
        }),
        expect.objectContaining({
          type: 'TXT',
          name: '@',
          value: 'v=spf1 ip4:93.127.167.73 ip6:2a02:4780:12:36ae::1 ~all',
        }),
        expect.objectContaining({
          type: 'TXT',
          name: 'v202610._domainkey',
          value: 'v=DKIM1; k=rsa; p=PUBKEY',
        }),
        expect.objectContaining({ type: 'TXT', name: '_dmarc' }),
      ]),
    );
    // Another domain served by the same MX gets no A record of its own.
    expect(
      buildDnsRecords('stoneexpert.in', 's1', 'K').some((r) => r.type === 'A'),
    ).toBe(false);
    delete process.env.EMAIL_SERVER_IPV6;
  });

  it('DKIM key + selector', () => {
    const k = generateDkimKeyPair();
    expect(k.privateKey).toContain('BEGIN PRIVATE KEY');
    expect(Buffer.from(k.publicKey, 'base64').length).toBeGreaterThan(250);
    expect(defaultDkimSelector(new Date('2026-10-28T00:00:00Z'))).toBe(
      'v202610',
    );
  });

  it('thread ids are org-scoped and stable', () => {
    expect(emailNormalizedId('e062021f-560c', '<abc@x.y>')).toBe(
      'email:e062021f:abc@x.y',
    );
    expect(threadKeyFor('Re: Price', 'A@B.c')).toBe(
      threadKeyFor('Price', 'a@b.c'),
    );
  });
});

describe('official (super admin only) addresses', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { canManageAddress } = require('../services/email-admin.service');
  const org = 'org-1';
  it('only super admins manage an official box; the org owner still manages normal ones', () => {
    const owner = { userId: 'u', organizationId: org, role: 'owner' };
    const sa = { userId: 's', organizationId: null, isSuperAdmin: true };
    expect(
      canManageAddress(owner, { organizationId: org, adminOnly: true }),
    ).toBe(false);
    expect(canManageAddress(sa, { organizationId: org, adminOnly: true })).toBe(
      true,
    );
    expect(
      canManageAddress(owner, { organizationId: org, adminOnly: false }),
    ).toBe(true);
  });

  it('only super admins can open an official mailbox', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { MailboxService } = require('../services/mailbox.service');
    const svc = new MailboxService({} as any, {} as any, {} as any);
    const box = {
      mailboxEnabled: true,
      adminOnly: true,
      userId: null,
      assignedUserId: 'u',
      organizationId: org,
    };
    expect(
      svc.canOpen({ userId: 'u', organizationId: org, role: 'owner' }, box),
    ).toBe(false);
    expect(
      svc.canOpen(
        { userId: 's', organizationId: null, isSuperAdmin: true },
        box,
      ),
    ).toBe(true);
    expect(
      svc.canOpen(
        { userId: 'u', organizationId: org, role: 'owner' },
        { ...box, adminOnly: false },
      ),
    ).toBe(true);
  });
});
