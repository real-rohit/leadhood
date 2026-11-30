// VentaIQ Capture — sites the extension never touches, and sites where it only guides.
// Loaded by background.js (importScripts), popup.html and sidepanel.html (<script>), after
// agent/site-rules.data.js, so the same list is checked everywhere: detail fetches, the Next click,
// recipe content scripts, Teach / Allow / test in the popup, and every browser-hands command.
//
// The lists come from the backend (backend/src/modules/ai-employees/device/site-rules.data.ts),
// copied into agent/site-rules.data.js and agent/site-rules.json by scripts/build-capture-extension.mjs.
// The matching below is the same as siteRuleFor() in device/site-rules.util.ts (a parity spec keeps
// the two equal). The extension's "never" wins over the server: organisations can only add
// restrictions, never remove these.
//
// An entry is a domain (it covers the domain and every subdomain), "=domain" (that host only) or
// "domain/path" (that path and everything under it).
//   never: banking, payments / UPI, mail, WhatsApp Web, password managers, government ID and tax,
//          Google sign-in, the Chrome Web Store, any page that is not http(s) (chrome://, extension
//          pages, file://…) and any IP-address or localhost page. The extension does nothing there.
//   guide_only: ads and admin consoles and the Facebook feed. The extension may highlight and explain,
//          but it does not fetch, type or click there, and no recipe runs there.
//   approve_every_step: developers.facebook.com: each acting step waits for a person's Approve.
//   own_app: the VentaIQ app itself (look and highlight only; VentaIQ's own tools do the work).

(() => {
  const DATA = globalThis.VentaiqSiteRulesData || {
    never: [],
    guide_only: [],
    approve_every_step: [],
    own_app: [],
    lookup_sources: [],
  };

  // Restrictions the 1.7.1 extension had that the backend list does not have yet. They only add to
  // "never" (they can never loosen a rule). Each one goes away once it is in site-rules.data.ts.
  const LOCAL_NEVER = [
    'hdfc.bank.in',
    'icici.bank.in',
    'onlinesbi.com',
    'sbi.bank.in',
    'yonobusiness.sbi',
    'axis.bank.in',
    'kotak811.com',
    'kotak.bank.in',
    'yes.bank.in',
    'pnb.bank.in',
    'bobibanking.com',
    'bankofbaroda.bank.in',
    'idfcfirst.bank.in',
    'indusind.bank.in',
    'unionbankonline.co.in',
    'canarabank.in',
    'bankofindia.co.in',
    'centralbankofindia.co.in',
    'indianbank.in',
    'iob.in',
    'ucobank.com',
    'idbibank.in',
    'paytm.in',
    'paypal.me',
    'payumoney.com',
    'mobikwik.com',
    'inbox.google.com',
    'mail.zoho.com',
    'mail.zoho.in',
    'mail.proton.me',
    '1password.eu',
    'keepersecurity.com',
    'passwords.google.com',
    'ewaybillgst.gov.in',
    'onlineservices.nsdl.com',
    'tin-nsdl.com',
    'protean-tinpan.com',
    'utiitsl.com',
    'mca.gov.in',
    'myaccount.google.com',
  ];

  // A dev build (scripts/build-capture-extension.mjs --dev) may use the local test pages
  // (extensions/ventaiq-capture/test/eval-pages on http://localhost:5050). Never in a release build.
  function isDevBuild() {
    try {
      const hosts = globalThis.chrome?.runtime?.getManifest?.()?.host_permissions || [];
      return hosts.includes('http://localhost:4000/*');
    } catch {
      return false;
    }
  }
  const DEV = isDevBuild();
  const DEV_LOOKUP_SOURCES = ['localhost/lookup.html', 'localhost/challenge.html'];

  function parseEntry(raw) {
    let s = String(raw || '')
      .trim()
      .toLowerCase();
    const exact = s.startsWith('=');
    if (exact) s = s.slice(1);
    s = s.replace(/^https?:\/\//, '').replace(/^\*\./, '');
    if (!s) return null;
    const slash = s.indexOf('/');
    const host = (slash < 0 ? s : s.slice(0, slash)).replace(/:\d+$/, '').replace(/\.$/, '');
    const path = slash < 0 ? '' : s.slice(slash);
    if (!host) return null;
    let ascii = host;
    try {
      ascii = new URL(`https://${host}/`).hostname;
    } catch {
      return null;
    }
    return { host: ascii, path, raw: String(raw), exact };
  }

  const toEntries = (list) => (Array.isArray(list) ? list : []).map((r) => parseEntry(String(r))).filter(Boolean);

  const BUILT_IN = {
    never: toEntries([...DATA.never, ...LOCAL_NEVER]),
    guide_only: toEntries(DATA.guide_only),
    approve_every_step: toEntries(DATA.approve_every_step),
    own_app: toEntries(DATA.own_app),
    lookup_sources: toEntries([...DATA.lookup_sources, ...(DEV ? DEV_LOOKUP_SOURCES : [])]),
  };

  const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
  const hostMatches = (host, entryHost) => host === entryHost || host.endsWith(`.${entryHost}`);
  const find = (host, pathname, entries) =>
    entries.find((e) => (e.exact ? host === e.host : hostMatches(host, e.host)) && (!e.path || pathname.startsWith(e.path)));
  // Whole-host checks (a recipe's hosts, a site permission): an entry with a path still counts.
  const findHost = (host, entries) => entries.find((e) => (e.exact ? host === e.host : hostMatches(host, e.host)));

  function parseUrl(urlOrOrigin) {
    try {
      const raw = String(urlOrOrigin || '').trim();
      return new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return null;
    }
  }

  const isLocalHost = (host) => host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local');

  /** never for anything that is not an http(s) page with a real domain name (dev: localhost too is allowed). */
  function hostIsNever(url, host) {
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !host) return true;
    if (DEV && host === 'localhost') return false;
    if (IPV4.test(host) || host.startsWith('[') || host.includes(':')) return true;
    return isLocalHost(host);
  }

  /**
   * The rule for a page address or origin: { rule, host, matched? }. Stricter wins:
   * never > guide_only > approve_every_step > own_app > normal. org = { blockedOrigins,
   * guideOnlyOrigins, approveEveryStepOrigins } (additions only).
   */
  function ruleFor(urlOrOrigin, org = {}) {
    const url = parseUrl(urlOrOrigin);
    if (!url) return { rule: 'never', host: '' };
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (hostIsNever(url, host)) return { rule: 'never', host };
    const pathname = url.pathname.toLowerCase();
    const neverHit = find(host, pathname, [...BUILT_IN.never, ...toEntries(org.blockedOrigins)]);
    if (neverHit) return { rule: 'never', host, matched: neverHit.raw };
    const guideHit = find(host, pathname, [...BUILT_IN.guide_only, ...toEntries(org.guideOnlyOrigins)]);
    if (guideHit) return { rule: 'guide_only', host, matched: guideHit.raw };
    const askHit = find(host, pathname, [...BUILT_IN.approve_every_step, ...toEntries(org.approveEveryStepOrigins)]);
    if (askHit) return { rule: 'approve_every_step', host, matched: askHit.raw };
    const ownHit = find(host, pathname, BUILT_IN.own_app);
    if (ownHit) return { rule: 'own_app', host, matched: ownHit.raw };
    return { rule: 'normal', host };
  }

  /** The strictest rule of a whole host (any path). */
  function ruleForHost(rawHost, org = {}) {
    const host = String(rawHost || '').toLowerCase().trim().replace(/\.$/, '');
    if (!host || !/^[a-z0-9.-]+$/.test(host)) return { rule: 'never', host };
    const url = parseUrl(`https://${host}/`);
    if (!url || hostIsNever(url, url.hostname)) return { rule: 'never', host };
    const order = [
      ['never', [...BUILT_IN.never, ...toEntries(org.blockedOrigins)]],
      ['guide_only', [...BUILT_IN.guide_only, ...toEntries(org.guideOnlyOrigins)]],
      ['approve_every_step', [...BUILT_IN.approve_every_step, ...toEntries(org.approveEveryStepOrigins)]],
      ['own_app', BUILT_IN.own_app],
    ];
    for (const [rule, entries] of order) {
      const hit = findHost(url.hostname, entries);
      if (hit) return { rule, host: url.hostname, matched: hit.raw };
    }
    return { rule: 'normal', host: url.hostname };
  }

  const NEVER_MSG = (host) =>
    `VentaIQ Capture never works on ${host || 'this page'} (banking, payments, mail, passwords, government ID or browser pages). Do this yourself.`;
  const GUIDE_MSG = (host) => `VentaIQ Capture only guides on ${host}: it does not fetch, type or click anything there. Do this yourself.`;
  function messageFor(category, host) {
    if (category === 'never') return NEVER_MSG(host);
    if (category === 'guide_only') return GUIDE_MSG(host);
    return '';
  }

  const legacy = (r) => (r.rule === 'normal' ? null : { category: r.rule, host: r.host, message: messageFor(r.rule, r.host) });

  /** 1.7.1 shape: { category, host, message } or null when nothing restricts the address. */
  const check = (url, org) => legacy(ruleFor(url, org));
  /** 1.7.1 shape for a whole host. */
  const checkHost = (host, org) => legacy(ruleForHost(host, org));

  const BLOCKING = new Set(['never', 'guide_only']);
  /** Why the extension may not fetch, type or click on this address (null when it may). */
  function blockReason(url, org) {
    const r = check(url, org);
    return r && BLOCKING.has(r.category) ? r.message : null;
  }
  /** Why the extension may not work on any page of this host (null when it may). */
  function hostBlockReason(host, org) {
    const r = checkHost(host, org);
    return r && BLOCKING.has(r.category) ? r.message : null;
  }

  /** Browser tools that only look (allowed on guide-only and own-app pages). Same as LOOK_ONLY_BROWSER_TOOLS. */
  const LOOK_ONLY_BROWSER_TOOLS = Object.freeze([
    'browser_read_page',
    'browser_screenshot',
    'browser_scroll',
    'browser_wait_for',
    'browser_highlight',
    'browser_hand_over',
  ]);

  /** Same as browserToolAllowedOnSite() in device/site-rules.util.ts. */
  function browserToolAllowedOnSite(tool, urlOrOrigin, org = {}) {
    const { rule } = ruleFor(urlOrOrigin, org);
    const lookOnly = LOOK_ONLY_BROWSER_TOOLS.includes(tool);
    if (rule === 'never') return { allowed: false, mustAsk: false, rule, reason: 'blocked_origin' };
    if ((rule === 'guide_only' || rule === 'own_app') && !lookOnly) return { allowed: false, mustAsk: false, rule, reason: 'guide_only' };
    if (rule === 'approve_every_step' && !lookOnly) return { allowed: true, mustAsk: true, rule };
    return { allowed: true, mustAsk: false, rule };
  }

  /** May the phone-lookup job read this address (a fixed search / directory page that is not never-touch)? */
  function isLookupSource(urlOrOrigin) {
    const url = parseUrl(urlOrOrigin);
    if (!url) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    const devLocal = DEV && host === 'localhost';
    if (!devLocal && (url.protocol !== 'https:' || ruleFor(url.href).rule === 'never')) return false;
    return !!find(host, url.pathname.toLowerCase(), BUILT_IN.lookup_sources);
  }

  const api = Object.freeze({
    ruleFor,
    ruleForHost,
    check,
    checkHost,
    blockReason,
    hostBlockReason,
    browserToolAllowedOnSite,
    isLookupSource,
    LOOK_ONLY_BROWSER_TOOLS,
    LOCAL_NEVER: Object.freeze([...LOCAL_NEVER]),
    dev: DEV,
  });
  Object.defineProperty(globalThis, 'VentaiqSiteRules', { value: api, writable: false, configurable: false });
})();
