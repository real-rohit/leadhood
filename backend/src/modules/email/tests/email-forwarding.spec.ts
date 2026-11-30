import {
  detectForwardConfirmation,
  forwardLocalPart,
} from '../utils/forwarding.util';
import {
  checkSendDomainDns,
  sendAsFor,
  sendAsRecords,
} from '../services/email-forwarding.service';
import { forwardingGuides } from '../utils/forwarding-guides.util';

describe('forwarding addresses', () => {
  it('slug + random part, safe characters only', () => {
    expect(forwardLocalPart('Shree Ram Stone', 'a1b2c3d4')).toBe(
      'shree-ram-stone-a1b2c3d4',
    );
    expect(forwardLocalPart('shree-ram-stone-Palak', 'ABCDEF12')).toBe(
      'shree-ram-stone-palak-abcdef12',
    );
    expect(forwardLocalPart('', 'x1')).toBe('mail-x1');
    expect(
      forwardLocalPart('a'.repeat(60), '01234567').length,
    ).toBeLessThanOrEqual(35);
    expect(forwardLocalPart('Org')).toMatch(/^org-[0-9a-f]{8}$/);
  });
});

describe('provider confirmation mails', () => {
  it('Gmail: code from the subject, confirm link, source address', () => {
    const c = detectForwardConfirmation({
      fromAddress: 'forwarding-noreply@google.com',
      subject:
        '(#491527380) Gmail Forwarding Confirmation - Receive Mail from sales@stoneexpert.in',
      text: 'sales@stoneexpert.in has requested to automatically forward mail to your email address x@ventaiq.si.\nTo allow, click: https://mail-settings.google.com/mail/vf-%5BANGjdJ8%5D-abc\nConfirmation code: 491527380',
    });
    expect(c).toEqual(
      expect.objectContaining({
        provider: 'gmail',
        code: '491527380',
        link: 'https://mail-settings.google.com/mail/vf-%5BANGjdJ8%5D-abc',
        sourceAddress: 'sales@stoneexpert.in',
      }),
    );
  });

  it('Zoho verification mail', () => {
    const c = detectForwardConfirmation({
      fromAddress: 'noreply@zoho.in',
      subject: 'Verify your email forwarding',
      text: 'Your verification code: K7Q2M9\nOr click https://mail.zoho.in/forward/verify?t=123',
    });
    expect(c?.provider).toBe('zoho');
    expect(c?.code).toBe('K7Q2M9');
    expect(c?.link).toBe('https://mail.zoho.in/forward/verify?t=123');
  });

  it('ordinary customer mail is not a confirmation', () => {
    expect(
      detectForwardConfirmation({
        fromAddress: 'ravi@customer.test',
        subject: 'Price for granite',
        text: 'please forward the price list',
      }),
    ).toBeNull();
    expect(
      detectForwardConfirmation({
        fromAddress: 'ravi@customer.test',
        subject: 'Fwd: quotation',
        text: 'see below',
      }),
    ).toBeNull();
  });
});

describe('send as their own domain', () => {
  const key = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtest';
  const fake = (map: Record<string, string[]>) => async (name: string) => {
    if (!(name in map))
      throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
    return map[name].map((v) => [v]);
  };
  beforeAll(() => {
    process.env.EMAIL_PLATFORM_DOMAIN = 'ventaiq.si';
    process.env.EMAIL_SERVER_IPV4 = '93.127.167.73';
  });

  it('verified only when SPF includes ours and the DKIM TXT has our key', async () => {
    const ok = await checkSendDomainDns(
      'stone.in',
      'ventaiq',
      key,
      fake({
        'stone.in': [
          'v=spf1 include:_spf.google.com include:_spf.ventaiq.si ~all',
          'google-site-verification=x',
        ],
        'ventaiq._domainkey.stone.in': [`v=DKIM1; k=rsa; p=${key}`],
      }),
    );
    expect(ok).toEqual(
      expect.objectContaining({ ok: true, spf: true, dkim: true }),
    );

    const noSpf = await checkSendDomainDns(
      'stone.in',
      'ventaiq',
      key,
      fake({
        'stone.in': ['v=spf1 include:_spf.google.com ~all'],
        'ventaiq._domainkey.stone.in': [`v=DKIM1; k=rsa; p=${key}`],
      }),
    );
    expect(noSpf.ok).toBe(false);
    expect(noSpf.detail).toContain('without include:_spf.ventaiq.si');

    const twoSpf = await checkSendDomainDns(
      'stone.in',
      'ventaiq',
      key,
      fake({
        'stone.in': ['v=spf1 include:_spf.ventaiq.si ~all', 'v=spf1 -all'],
        'ventaiq._domainkey.stone.in': [`v=DKIM1; k=rsa; p=${key}`],
      }),
    );
    expect(twoSpf.ok).toBe(false);
    expect(twoSpf.detail).toContain('more than one SPF');

    const noDkim = await checkSendDomainDns(
      'stone.in',
      'ventaiq',
      key,
      fake({ 'stone.in': ['v=spf1 include:_spf.ventaiq.si ~all'] }),
    );
    expect(noDkim).toEqual(
      expect.objectContaining({ ok: false, spf: true, dkim: false }),
    );
  });

  it('records to show and which address a reply comes from', () => {
    const recs = sendAsRecords('stone.in', 'ventaiq', key);
    expect(recs[0].value).toBe('include:_spf.ventaiq.si');
    expect(recs[1].name).toBe('ventaiq._domainkey');
    expect(
      sendAsFor('sales@stone.in', [
        { domain: 'stone.in', verifiedAt: new Date() },
      ]),
    ).toBe('sales@stone.in');
    expect(
      sendAsFor('sales@stone.in', [{ domain: 'stone.in', verifiedAt: null }]),
    ).toBeNull();
    expect(sendAsFor(null, [])).toBeNull();
  });

  it('guides cover the four providers and fill in the address', () => {
    const g = forwardingGuides('acme-123@ventaiq.si');
    expect(g.map((x) => x.provider)).toEqual([
      'gmail',
      'google_workspace',
      'hostinger',
      'zoho',
      'other',
    ]);
    expect(JSON.stringify(g)).toContain('acme-123@ventaiq.si');
  });
});
