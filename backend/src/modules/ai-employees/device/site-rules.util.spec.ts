import {
  LOOKUP_SOURCES,
  browserToolAllowedOnSite,
  siteRuleFor,
} from './site-rules.util.js';

describe('siteRuleFor', () => {
  it.each([
    ['https://netbanking.hdfcbank.com/netbanking/', 'never'],
    ['https://www.hdfcbank.com', 'never'],
    ['https://mail.google.com/mail/u/0/', 'never'],
    ['https://web.whatsapp.com/', 'never'],
    ['https://accounts.google.com/signin', 'never'],
    ['https://incometax.gov.in/iec/foportal/', 'never'],
    ['https://dashboard.razorpay.com/', 'never'],
    ['https://chromewebstore.google.com/detail/x', 'never'],
    ['https://chrome.google.com/webstore/detail/x', 'never'],
    ['chrome://extensions', 'never'],
    ['file:///etc/passwd', 'never'],
    ['http://192.168.1.1/admin', 'never'],
    ['http://[::1]:8080/', 'never'],
    ['http://localhost:4000/api', 'never'],
    ['not a url at all %%%', 'never'],
    ['https://adsmanager.facebook.com/adsmanager/manage', 'guide_only'],
    ['https://business.facebook.com/adsmanager/manage/campaigns', 'guide_only'],
    ['https://www.facebook.com/somepage', 'guide_only'],
    ['https://console.anthropic.com/settings/keys', 'guide_only'],
    ['https://aistudio.google.com/apikey', 'guide_only'],
    [
      'https://developers.facebook.com/apps/123/whatsapp-business/',
      'approve_every_step',
    ],
    ['https://app.ventaiq.ai/dashboard', 'own_app'],
    ['https://cpwd.gov.in/Contractors/activecontractorlist.aspx', 'normal'],
    ['https://www.stonecontact.com/products', 'normal'],
    ['https://business.facebook.com/settings', 'normal'],
    ['https://facebook.com/', 'guide_only'],
    ['https://mbasic.facebook.com/home.php', 'guide_only'],
    ['https://notmail.google.com.evil.example/', 'normal'],
    ['cpwd.gov.in', 'normal'],
    ['http://cpwd.gov.in:8443/x', 'normal'],
  ])('%s → %s', (url, rule) => {
    expect(siteRuleFor(url).rule).toBe(rule);
  });

  it('reads punycode hosts the same way', () => {
    expect(siteRuleFor('https://WWW.HDFCBANK.COM./x').rule).toBe('never');
    expect(siteRuleFor('https://bücher.example/').host).toBe(
      'xn--bcher-kva.example',
    );
  });

  it('org additions can only add restrictions', () => {
    expect(
      siteRuleFor('https://cpwd.gov.in/x', { blockedOrigins: ['cpwd.gov.in'] })
        .rule,
    ).toBe('never');
    expect(
      siteRuleFor('https://portal.example.com/a', {
        guideOnlyOrigins: ['example.com'],
      }).rule,
    ).toBe('guide_only');
    // An org cannot loosen a built-in rule.
    expect(
      siteRuleFor('https://mail.google.com/', {
        guideOnlyOrigins: ['mail.google.com'],
      }).rule,
    ).toBe('never');
  });

  it('lists lookup sources', () => {
    expect(LOOKUP_SOURCES).toContain('www.justdial.com');
  });
});

describe('browserToolAllowedOnSite', () => {
  it('never-touch refuses every tool, reads included', () => {
    expect(
      browserToolAllowedOnSite(
        'browser_read_page',
        'https://web.whatsapp.com/',
      ),
    ).toMatchObject({ allowed: false, reason: 'blocked_origin' });
  });
  it('guide-only allows look-only tools and refuses acting ones', () => {
    expect(
      browserToolAllowedOnSite(
        'browser_highlight',
        'https://adsmanager.facebook.com/',
      ),
    ).toMatchObject({ allowed: true, mustAsk: false });
    expect(
      browserToolAllowedOnSite(
        'browser_click',
        'https://adsmanager.facebook.com/',
      ),
    ).toMatchObject({ allowed: false, reason: 'guide_only' });
  });
  it('developers.facebook.com: acting steps always ask, reads do not', () => {
    expect(
      browserToolAllowedOnSite(
        'browser_type',
        'https://developers.facebook.com/apps/',
      ),
    ).toMatchObject({ allowed: true, mustAsk: true });
    expect(
      browserToolAllowedOnSite(
        'browser_read_page',
        'https://developers.facebook.com/apps/',
      ),
    ).toMatchObject({ allowed: true, mustAsk: false });
  });
  it('a normal site allows the tool without a forced ask', () => {
    expect(
      browserToolAllowedOnSite('browser_click', 'https://cpwd.gov.in/'),
    ).toMatchObject({ allowed: true, mustAsk: false, rule: 'normal' });
  });
});
