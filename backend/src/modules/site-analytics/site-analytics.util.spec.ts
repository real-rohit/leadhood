import { cleanContext, cleanEvents, cleanPath, cleanTag, referrerDomain } from './site-analytics.util.js';

describe('site analytics cleaning', () => {
  const own = ['ventaiq.ai', 'localhost'];

  it('keeps only the referrer host, drops our own site', () => {
    expect(referrerDomain('https://www.google.com/search?q=crm', own)).toBe('google.com');
    expect(referrerDomain('https://app.ventaiq.ai/dashboard', own)).toBeNull();
    expect(referrerDomain('not a url', own)).toBeNull();
  });

  it('drops the query string from paths', () => {
    expect(cleanPath('/pricing?phone=999#x')).toBe('/pricing');
    expect(cleanPath('https://evil.com')).toBeNull();
  });

  it('normalises UTM tags', () => {
    expect(cleanTag(' Facebook Ads ')).toBe('facebook_ads');
    expect(cleanTag('<script>')).toBe('script');
  });

  it('needs valid visitor and visit ids', () => {
    expect(cleanContext({ visitorId: 'short', sessionId: 'abcdefgh12' }, own)).toBeNull();
    const ctx = cleanContext(
      { visitorId: 'v_abcdefgh12', sessionId: 's_abcdefgh12', device: 'phone', lang: 'hi', utmSource: 'IG' },
      own,
    );
    expect(ctx).toMatchObject({ device: 'phone', lang: 'hi', utmSource: 'ig', referrerDomain: null });
  });

  it('keeps known events only, with capped values', () => {
    const out = cleanEvents([
      { type: 'pageview' },
      { type: 'section', name: 'pricing', value: 99_999_999 },
      { type: 'section', name: 'nope', value: 10 },
      { type: 'click', name: 'signup', detail: 'growth', section: 'pricing' },
      { type: 'click', name: 'hack', detail: 'x' },
      { type: 'scroll', value: 140 },
      { type: 'demo_submit' },
    ]);
    expect(out.map((e) => e.type)).toEqual(['pageview', 'section', 'click', 'scroll']);
    expect(out[1].value).toBe(30 * 60_000);
    expect(out[2]).toMatchObject({ name: 'signup', detail: 'growth', section: 'pricing' });
    expect(out[3].value).toBe(100);
  });
});
