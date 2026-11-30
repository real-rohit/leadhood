import {
  appBaseUrl,
  appDomainToken,
  appTxtHost,
  appTxtName,
  checkAppDns,
  corsAllows,
  hostOf,
  mergeBrand,
  normalizeColor,
  normalizeImageUrl,
} from './app-domain.util.js';
import type { DnsResolver } from '../sites/site-domain.util.js';
import { loginOtpMail } from '../email/services/login-otp.service.js';

const resolver = (rec: {
  cname?: Record<string, string[]>;
  a?: Record<string, string[]>;
  txt?: Record<string, string[]>;
}): DnsResolver => ({
  cname: (h) => Promise.resolve(rec.cname?.[h] ?? []),
  a: (h) => Promise.resolve(rec.a?.[h] ?? []),
  txt: (h) => Promise.resolve(rec.txt?.[h] ?? []),
});

const ORG = '11111111-2222-3333-4444-555555555555';
const TOKEN = appDomainToken(ORG);
const TARGET = 'app.ventaiq.ai';

describe('White-label CRM domain helpers', () => {
  it('gives every org its own stable token and TXT record', () => {
    expect(TOKEN).toMatch(/^[0-9a-f]{32}$/);
    expect(appDomainToken(ORG)).toBe(TOKEN);
    expect(appDomainToken('other')).not.toBe(TOKEN);
    expect(appTxtName('crm.co.in')).toBe('_ventaiq-app.crm.co.in');
    expect(appTxtHost('@')).toBe('_ventaiq-app');
    expect(appTxtHost('crm')).toBe('_ventaiq-app.crm');
  });

  it('needs the TXT code as well as the CNAME (one app address serves every business)', async () => {
    const cnameOnly = await checkAppDns(
      'crm.co.in',
      TARGET,
      TOKEN,
      resolver({ cname: { 'crm.co.in': ['app.ventaiq.ai.'] } }),
    );
    expect(cnameOnly).toEqual({
      ok: false,
      problem: expect.stringContaining('_ventaiq-app.crm.co.in'),
    });
    const both = await checkAppDns(
      'crm.co.in',
      TARGET,
      TOKEN,
      resolver({
        cname: { 'crm.co.in': ['APP.ventaiq.ai'] },
        txt: { '_ventaiq-app.crm.co.in': [` ${TOKEN} `] },
      }),
    );
    expect(both).toEqual({ ok: true, via: 'cname' });
  });

  it('takes an A record to the same server plus TXT for a main domain', async () => {
    const out = await checkAppDns(
      'company.in',
      TARGET,
      TOKEN,
      resolver({
        a: { [TARGET]: ['1.2.3.4'], 'company.in': ['1.2.3.4'] },
        txt: { '_ventaiq-app.company.in': [TOKEN] },
      }),
    );
    expect(out).toEqual({ ok: true, via: 'txt' });
  });

  it('explains what is wrong in plain words', async () => {
    const wrongCname = await checkAppDns(
      'crm.co.in',
      TARGET,
      TOKEN,
      resolver({ cname: { 'crm.co.in': ['other.host.com'] } }),
    );
    expect(wrongCname).toMatchObject({ problem: expect.stringContaining('other.host.com') });
    const otherServer = await checkAppDns(
      'crm.co.in',
      TARGET,
      TOKEN,
      resolver({ a: { [TARGET]: ['1.2.3.4'], 'crm.co.in': ['9.9.9.9'] } }),
    );
    expect(otherServer).toMatchObject({ problem: expect.stringContaining('Cloudflare') });
    const txtOnly = await checkAppDns(
      'crm.company.in',
      TARGET,
      TOKEN,
      resolver({ txt: { '_ventaiq-app.crm.company.in': [TOKEN] } }),
    );
    expect(txtOnly).toMatchObject({ problem: expect.stringContaining('CNAME record') });
    // company.co.in is a main domain: it takes an A record.
    const apexTxtOnly = await checkAppDns(
      'company.co.in',
      TARGET,
      TOKEN,
      resolver({ txt: { '_ventaiq-app.company.co.in': [TOKEN] } }),
    );
    expect(apexTxtOnly).toMatchObject({ problem: expect.stringContaining('A record') });
    const nothing = await checkAppDns('crm.co.in', TARGET, TOKEN, resolver({}));
    expect(nothing).toMatchObject({ problem: expect.stringContaining('No DNS record') });
  });

  it('cleans colours and image addresses', () => {
    expect(normalizeColor('#1A73E8')).toBe('#1a73e8');
    expect(normalizeColor('#AbC')).toBe('#aabbcc');
    expect(normalizeColor('blue')).toBeNull();
    expect(normalizeColor('#12345')).toBeNull();
    expect(normalizeImageUrl('https://cdn.co/logo.png')).toBe('https://cdn.co/logo.png');
    expect(normalizeImageUrl('/api/media/file/x.png')).toBe('/api/media/file/x.png');
    expect(normalizeImageUrl('http://cdn.co/logo.png')).toBeNull();
    expect(normalizeImageUrl('javascript:alert(1)')).toBeNull();
  });

  it('merges a branding change: undefined keeps, empty clears, bad values say why', () => {
    const prev = { name: 'Stone Expert', primaryColor: '#111111', logoUrl: 'https://a.co/l.png' };
    expect(mergeBrand(prev, { primaryColor: '#F00' })).toEqual({
      brand: { ...prev, primaryColor: '#ff0000' },
    });
    expect(mergeBrand(prev, { name: '', logoUrl: null })).toEqual({
      brand: { primaryColor: '#111111' },
    });
    expect(mergeBrand(prev, { name: '  Shree   Ram  ' })).toEqual({
      brand: { ...prev, name: 'Shree Ram' },
    });
    expect(mergeBrand(prev, { primaryColor: 'red' })).toEqual({
      error: 'Use a colour like #1a73e8',
    });
    expect(mergeBrand(prev, { faviconUrl: 'http://x.co/f.ico' })).toEqual({
      error: 'Image addresses must start with https://',
    });
    expect(mergeBrand(prev, { name: 'x'.repeat(61) })).toHaveProperty('error');
  });

  it('reads the host of an Origin or Host header', () => {
    expect(hostOf('https://CRM.Company.in:443')).toBe('crm.company.in');
    expect(hostOf('crm.company.in.')).toBe('crm.company.in');
    expect(hostOf('http://localhost:3000/path')).toBe('localhost');
    expect(hostOf(undefined)).toBe('');
  });

  it('allows CORS for the app, its sites and verified app domains only in strict mode', async () => {
    const opts = {
      strict: true,
      fixed: ['https://app.ventaiq.ai'],
      roots: ['ventaiq.si'],
      isAppDomain: async (h: string) => h === 'crm.company.in',
    };
    expect(await corsAllows(undefined, opts)).toBe(true);
    expect(await corsAllows('https://app.ventaiq.ai', opts)).toBe(true);
    expect(await corsAllows('https://shop.ventaiq.si', opts)).toBe(true);
    expect(await corsAllows('https://crm.company.in', opts)).toBe(true);
    expect(await corsAllows('https://evil.example.com', opts)).toBe(false);
    expect(
      await corsAllows('https://x.co', {
        ...opts,
        isAppDomain: () => Promise.reject(new Error('db down')),
      }),
    ).toBe(false);
    expect(await corsAllows('https://evil.example.com', { ...opts, strict: false })).toBe(true);
  });

  it('builds links on the live app domain, else on the Leadhood address', () => {
    expect(appBaseUrl('crm.company.in', 'https://app.ventaiq.ai/')).toBe('https://crm.company.in');
    expect(appBaseUrl(null, 'https://app.ventaiq.ai/')).toBe('https://app.ventaiq.ai');
  });

  it('puts the business name and its login address in the login code mail', () => {
    const mail = loginOtpMail('123456', 'Stone <Expert>', 'https://crm.company.in/login');
    expect(mail.subject).toBe('123456 is your Stone <Expert> login code');
    expect(mail.text).toContain('Log in at https://crm.company.in/login');
    expect(mail.html).toContain('Stone &lt;Expert&gt;');
    const plain = loginOtpMail('123456', 'Leadhood', null);
    expect(plain.subject).toBe('123456 is your Leadhood login code');
    expect(plain.text).not.toContain('Log in at');
  });
});
