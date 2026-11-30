/**
 * @jest-environment node
 *
 * Site rules parity: the extension's copies of the backend lists are byte-identical to what the build
 * script generates from backend/src/modules/ai-employees/device/site-rules.data.ts, and the
 * extension's matching (agent/site-rules.js) gives the same answer as siteRuleFor() /
 * browserToolAllowedOnSite() in device/site-rules.util.ts.
 */
const fs = require('fs');
const path = require('path');
const { EXT, load, backendSiteRules } = require('./helpers');

load('agent/site-rules.data.js');
load('agent/site-rules.js');
const R = globalThis.VentaiqSiteRules;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const backend = require('../../../backend/src/modules/ai-employees/device/site-rules.util');

const CASES = [
  'https://netbanking.hdfcbank.com/netbanking/',
  'https://www.hdfcbank.com',
  'https://mail.google.com/mail/u/0/',
  'https://web.whatsapp.com/',
  'https://accounts.google.com/signin',
  'https://incometax.gov.in/iec/foportal/',
  'https://dashboard.razorpay.com/',
  'https://checkout.razorpay.com/v1/x',
  'https://chromewebstore.google.com/detail/x',
  'https://chrome.google.com/webstore/detail/x',
  'https://chrome.google.com/other',
  'chrome://extensions',
  'chrome-extension://abc/popup.html',
  'file:///etc/passwd',
  'about:blank',
  'http://192.168.1.1/admin',
  'http://[::1]:8080/',
  'http://localhost:4000/api',
  'http://app.localhost/',
  'not a url at all %%%',
  'https://adsmanager.facebook.com/adsmanager/manage',
  'https://business.facebook.com/adsmanager/manage/campaigns',
  'https://business.facebook.com/settings',
  'https://www.facebook.com/somepage',
  'https://facebook.com/',
  'https://m.facebook.com/home.php',
  'https://developers.facebook.com/apps/123/whatsapp-business/',
  'https://DEVELOPERS.facebook.com:443/apps',
  'https://console.anthropic.com/settings/keys',
  'https://aistudio.google.com/apikey',
  'https://app.ventaiq.ai/dashboard',
  'https://cpwd.gov.in/Contractors/activecontractorlist.aspx',
  'https://www.stonecontact.com/products',
  'http://www.stonecontact.com/products',
  'https://seller.indiamart.com/bltxn/',
  'https://notmail.google.com.evil.example/',
  'https://mail.google.com.evil.example/',
  'https://xn--80ak6aa92e.com/',
  'https://hdfcbank.com.',
  'cpwd.gov.in',
  'https://www.google.com/search?q=marble',
];

describe('site-rules copies', () => {
  it('agent/site-rules.json and agent/site-rules.data.js are the backend list', () => {
    const data = backendSiteRules();
    const json = `${JSON.stringify(data, null, 2)}\n`;
    expect(fs.readFileSync(path.join(EXT, 'agent/site-rules.json'), 'utf8')).toBe(json);
    const js = fs.readFileSync(path.join(EXT, 'agent/site-rules.data.js'), 'utf8');
    expect(js).toContain(`Object.freeze(${json.trim()})`);
    expect(globalThis.VentaiqSiteRulesData).toEqual(data);
  });

  it('local extras only add to never (never loosen a rule)', () => {
    for (const host of R.LOCAL_NEVER) expect(R.ruleFor(`https://${host}/`).rule).toBe('never');
  });
});

describe('ruleFor parity with siteRuleFor', () => {
  it.each(CASES)('%s', (url) => {
    const ours = R.ruleFor(url);
    const theirs = backend.siteRuleFor(url);
    // The extension may only be stricter (its LOCAL_NEVER extras); otherwise identical.
    if (ours.rule !== theirs.rule) {
      expect(ours.rule).toBe('never');
      expect(R.LOCAL_NEVER.some((h) => ours.host === h || ours.host.endsWith(`.${h}`))).toBe(true);
    } else {
      expect(ours.rule).toBe(theirs.rule);
    }
  });

  it('org additions can only add restrictions, the same way', () => {
    const org = { blockedOrigins: ['cpwd.gov.in'], guideOnlyOrigins: ['example.com', 'mail.google.com'] };
    for (const url of ['https://cpwd.gov.in/x', 'https://shop.example.com/', 'https://mail.google.com/']) {
      expect(R.ruleFor(url, org).rule).toBe(backend.siteRuleFor(url, org).rule);
    }
    expect(R.ruleFor('https://mail.google.com/', { guideOnlyOrigins: ['mail.google.com'] }).rule).toBe('never');
  });

  it.each([
    ['browser_click', 'https://developers.facebook.com/apps'],
    ['browser_read_page', 'https://developers.facebook.com/apps'],
    ['browser_click', 'https://www.facebook.com/'],
    ['browser_highlight', 'https://www.facebook.com/'],
    ['browser_type', 'https://app.ventaiq.ai/x'],
    ['browser_read_page', 'https://mail.google.com/'],
    ['browser_select', 'https://cpwd.gov.in/x'],
  ])('browserToolAllowedOnSite(%s, %s)', (tool, url) => {
    expect(R.browserToolAllowedOnSite(tool, url)).toEqual(backend.browserToolAllowedOnSite(tool, url));
  });

  it('LOOK_ONLY tools are the same', () => {
    expect([...R.LOOK_ONLY_BROWSER_TOOLS].sort()).toEqual([...backend.LOOK_ONLY_BROWSER_TOOLS].sort());
  });
});

describe('1.7.1 helpers keep working', () => {
  it('check / blockReason / hostBlockReason', () => {
    expect(R.check('https://www.stonecontact.com/x')).toBeNull();
    expect(R.check('https://mail.google.com/')).toMatchObject({ category: 'never' });
    expect(R.blockReason('https://adsmanager.facebook.com/')).toMatch(/only guides/);
    expect(R.blockReason('https://developers.facebook.com/apps')).toBeNull();
    expect(R.hostBlockReason('business.facebook.com')).toMatch(/only guides/);
    expect(R.hostBlockReason('cpwd.gov.in')).toBeNull();
    expect(R.hostBlockReason('bad host!')).toMatch(/never/);
  });

  it('lookup sources: fixed search pages only', () => {
    expect(R.isLookupSource('https://www.google.com/search?q=x')).toBe(true);
    expect(R.isLookupSource('https://www.google.com/maps')).toBe(false);
    expect(R.isLookupSource('http://www.google.com/search?q=x')).toBe(false);
    expect(R.isLookupSource('https://dir.indiamart.com/search.mp?ss=x')).toBe(true);
    expect(R.isLookupSource('https://www.justdial.com/Jaipur/Marble-Dealers')).toBe(true);
    expect(R.isLookupSource('http://localhost:5050/lookup.html')).toBe(false);
  });
});
