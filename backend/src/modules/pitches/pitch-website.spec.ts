import {
  buildPitchSitePrompt,
  cleanAccent,
  cleanGeneratedHtml,
  extractSiteFacts,
  normalizeSiteUrl,
  pickPitchLinks,
} from './pitch-website.js';

const HOME = `<html><head><title>Acme</title>
<meta name="description" content="We build things"><meta name="theme-color" content="#0A66C2">
<meta property="og:site_name" content="Acme Builders"></head><body>
<a href="/about-us">About</a><a href="/services/roads">Roads</a><a href="/contact">Contact</a>
<a href="/privacy-policy">Privacy</a><a href="https://other.com/about">Elsewhere</a><a href="/blog/x">Blog</a>
<a href="tel:+911234567890">Call</a><a href="mailto:Hi@Acme.com?subject=x">Mail</a>
<a href="https://wa.me/911234567890?text=hi">WA</a></body></html>`;

describe('pitch-website', () => {
  it('normalizes site addresses', () => {
    expect(normalizeSiteUrl('acme.com')).toBe('https://acme.com/');
    expect(normalizeSiteUrl(' http://acme.com/a#x ')).toBe('http://acme.com/a');
    expect(normalizeSiteUrl('not a url')).toBeNull();
    expect(normalizeSiteUrl('localhost')).toBeNull();
    expect(normalizeSiteUrl('ftp://acme.com')).toBeNull();
    expect(normalizeSiteUrl('')).toBeNull();
  });

  it('picks same-site pages worth reading, best first, skipping policy and other sites', () => {
    const links = pickPitchLinks(HOME, 'https://acme.com/');
    expect(links).toEqual(['https://acme.com/about-us', 'https://acme.com/services/roads', 'https://acme.com/contact']);
  });

  it('reads contact facts and look from the markup', () => {
    const f = extractSiteFacts(HOME, 'https://acme.com/');
    expect(f.siteName).toBe('Acme Builders');
    expect(f.accent).toBe('#0a66c2');
    expect(f.phones).toEqual(['+911234567890']);
    expect(f.emails).toEqual(['hi@acme.com']);
    expect(f.whatsapp).toEqual(['911234567890']);
  });

  it('accepts only complete HTML pages from the AI', () => {
    expect(cleanGeneratedHtml('```html\n<html><body>x</body></html>\n```')).toMatch(/^<!doctype html>/);
    expect(() => cleanGeneratedHtml('<html><body>cut')).toThrow();
    expect(() => cleanGeneratedHtml('')).toThrow();
  });

  it('cleans the accent colour', () => {
    expect(cleanAccent('#ABCDEF')).toBe('#abcdef');
    expect(cleanAccent('red', '#112233')).toBe('#112233');
    expect(cleanAccent('red', 'blue')).toBeUndefined();
  });

  it('puts the site text and page rules in the prompt', () => {
    const p = buildPitchSitePrompt({
      siteUrl: 'https://acme.com/',
      pages: [{ url: 'https://acme.com/', title: 'Acme', text: 'We build roads since 1999' }],
      facts: extractSiteFacts(HOME, 'https://acme.com/'),
      seller: { name: 'Leadhood' },
      offer: 'WhatsApp CRM',
    });
    expect(p).toContain('We build roads since 1999');
    expect(p).toContain('What to pitch: WhatsApp CRM');
    expect(p).toContain('data-pitch-section');
  });
});
