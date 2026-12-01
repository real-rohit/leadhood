// VentaIQ Capture 1.8.0 — phone lookup job (WS8 plan §9; owner decision 9).
// A person starts a job (the VentaIQ panel or the web page) with a trusted click that also asks
// Chrome for the search sites. Then the viqLookup alarm (every minute) looks up one data-set row at a
// time: VentaIQ leases a row (/api/device/lookup/next), this worker opens a fixed search page in a
// pinned background tab ("VentaIQ lookup"), reads the visible text (ISOLATED world), takes the Indian
// phone number nearest the name and posts it (/api/device/lookup/result).
//
// No AI, no clicks, no typing, read-only, fixed sources only. A consent page, /sorry/, "unusual
// traffic" or a CAPTCHA pauses the job: the person finishes the check in that tab and presses Resume.
// Pace: VentaIQ's gap between rows (75 s by default, plus jitter) and 8–15 s between pages here;
// a daily cap and quiet hours (21:00–08:00 IST by default) from the org settings.
const VentaiqLookup = (() => {
  const TZ = 'Asia/Kolkata';
  const MOBILE = /(?<![\d+])(?:\+91[\s-]?|0)?([6-9]\d{4})[\s-]?(\d{5})(?!\d)/g;
  const LANDLINE = /(?<![\d+])(0\d{2,4})[\s-]?(\d{6,8})(?!\d)/g;
  const CHALLENGE_URL = /\/sorry\/|consent\.google\.|\/recaptcha\/|\/captcha/i;
  const CHALLENGE_TEXT = /unusual traffic|not a robot|i'm not a robot|captcha|verify (that )?you are (a )?human|are you a robot|security check|access denied/i;
  const DEFAULT_SOURCES = ['google', 'justdial', 'indiamart'];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const gapMs = () => 8000 + Math.round(Math.random() * 7000);

  /** Every Indian phone number in the text: {phone, index, kind}. Mobiles as +91XXXXXXXXXX. */
  function extractPhones(text) {
    const s = String(text || '');
    const out = [];
    const taken = [];
    for (const m of s.matchAll(MOBILE)) {
      out.push({ phone: `+91${m[1]}${m[2]}`, index: m.index, kind: 'mobile' });
      taken.push([m.index, m.index + m[0].length]);
    }
    for (const m of s.matchAll(LANDLINE)) {
      const digits = `${m[1]}${m[2]}`;
      if (digits.length !== 11) continue;
      if (taken.some(([a, b]) => m.index < b && m.index + m[0].length > a)) continue;
      out.push({ phone: digits, index: m.index, kind: 'landline' });
    }
    return out.sort((a, b) => a.index - b.index);
  }

  /** The number nearest the name (full name first, else its first word of 3+ letters); else the first. */
  function pickNearest(text, name) {
    const hits = extractPhones(text);
    if (!hits.length) return null;
    const lower = String(text || '').toLowerCase();
    const n = String(name || '').toLowerCase().trim();
    let at = n ? lower.indexOf(n) : -1;
    if (at < 0) {
      const word = n.split(/\s+/).find((w) => w.length >= 3);
      at = word ? lower.indexOf(word) : -1;
    }
    if (at < 0) return hits[0];
    return hits.reduce((best, h) => (Math.abs(h.index - at) < Math.abs(best.index - at) ? h : best), hits[0]);
  }

  const isChallenge = (url, text) => CHALLENGE_URL.test(String(url || '')) || CHALLENGE_TEXT.test(String(text || '').slice(0, 20000));

  /** The fixed search page of a source. Never a URL from the server. */
  function sourceUrl(source, query, city) {
    const q = String(query || '').trim().slice(0, 200);
    if (!q) return null;
    if (source === 'google') return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
    if (source === 'indiamart') return `https://dir.indiamart.com/search.mp?ss=${encodeURIComponent(q)}`;
    if (source === 'justdial') {
      const c = String(city || 'India')
        .trim()
        .replace(/[^\p{L}\p{N} ]/gu, '')
        .replace(/\s+/g, '-') || 'India';
      const what = q
        .replace(/\bphone\b/gi, '')
        .replace(/[^\p{L}\p{N} ]/gu, '')
        .trim()
        .replace(/\s+/g, '-');
      return `https://www.justdial.com/${encodeURIComponent(c)}/${encodeURIComponent(what)}`;
    }
    if (source === 'dev' && globalThis.VentaiqSiteRules && VentaiqSiteRules.dev) return `http://localhost:5050/lookup.html?q=${encodeURIComponent(q)}`;
    return null;
  }

  const sourceOrigin = (source) =>
    ({ google: 'https://www.google.com', indiamart: 'https://dir.indiamart.com', justdial: 'https://www.justdial.com', dev: 'http://localhost:5050' })[source] || null;

  /** Host permissions the trusted Start click asks for. */
  const permissionOrigins = (sources) =>
    (sources && sources.length ? sources : DEFAULT_SOURCES)
      .map(sourceOrigin)
      .filter(Boolean)
      .map((o) => (o.startsWith('http://localhost') ? 'http://localhost/*' : `${o}/*`));

  function minutesIn(now, tz = TZ) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
    const m = Number(parts.find((p) => p.type === 'minute').value);
    return h * 60 + m;
  }
  const hhmm = (s, dflt) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    return m ? (Number(m[1]) % 24) * 60 + Number(m[2]) : dflt;
  };

  /** Quiet hours from–to in IST; a range that crosses midnight (21:00–08:00) works too. */
  function inQuietHours(now, quiet, tz = TZ) {
    const from = hhmm(quiet && quiet.from, 21 * 60);
    const to = hhmm(quiet && quiet.to, 8 * 60);
    if (from === to) return false;
    const t = minutesIn(now, tz);
    return from < to ? t >= from && t < to : t >= from || t < to;
  }

  /** When the quiet hours that hold `now` end (epoch ms), for "starts again at 08:00". */
  function quietEndsAt(now, quiet, tz = TZ) {
    const to = hhmm(quiet && quiet.to, 8 * 60);
    const t = minutesIn(now, tz);
    const mins = (to - t + 24 * 60) % (24 * 60) || 24 * 60;
    return Math.floor(now.getTime() / 60_000) * 60_000 + mins * 60_000;
  }

  /** The next midnight in India (epoch ms): the daily cap opens again then. */
  function nextDayAt(now, tz = TZ) {
    const mins = 24 * 60 - minutesIn(now, tz);
    return Math.floor(now.getTime() / 60_000) * 60_000 + mins * 60_000;
  }

  const dayIn = (now, tz = TZ) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);

  async function waitLoad(tabId, timeoutMs) {
    const until = Date.now() + timeoutMs;
    await sleep(400);
    while (Date.now() < until) {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (!t) return null;
      if (t.status === 'complete') return t;
      await sleep(400);
    }
    return chrome.tabs.get(tabId).catch(() => null);
  }

  /** The pinned background tab the job reads in (opened once, reused). */
  async function lookupTab(url) {
    const { viqLookupTabId } = await chrome.storage.session.get('viqLookupTabId');
    let tab = viqLookupTabId ? await chrome.tabs.get(viqLookupTabId).catch(() => null) : null;
    if (tab) await chrome.tabs.update(tab.id, { url });
    else {
      tab = await chrome.tabs.create({ url, pinned: true, active: false });
      await chrome.storage.session.set({ viqLookupTabId: tab.id });
    }
    return waitLoad(tab.id, 30_000);
  }

  async function readTab(tabId) {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: () => ({ url: location.href, title: document.title, text: String((document.body && document.body.innerText) || '').slice(0, 200000) }),
    });
    return (r && r.result) || { url: '', text: '' };
  }

  /** One source page for one row: {phone, url} | {challenge, url, tabId} | {skipped} | {url}. */
  async function lookOnce(source, query, city) {
    const url = sourceUrl(source, query, city);
    if (!url || !VentaiqSiteRules.isLookupSource(url)) return { skipped: true };
    const origin = sourceOrigin(source);
    const pattern = origin.startsWith('http://localhost') ? 'http://localhost/*' : `${origin}/*`;
    if (!(await chrome.permissions.contains({ origins: [pattern] }).catch(() => false))) return { skipped: true };
    const tab = await lookupTab(url);
    if (!tab) return { skipped: true };
    // Read only a source page (or a check page of the source); a redirect anywhere else is skipped.
    const at = tab.url || '';
    if (isChallenge(at, '')) return { challenge: true, url: at, tabId: tab.id };
    if (!VentaiqSiteRules.isLookupSource(at)) return { skipped: true };
    const page = await readTab(tab.id).catch(() => ({ url: at, text: '' }));
    if (isChallenge(page.url, page.text)) return { challenge: true, url: page.url || at, tabId: tab.id };
    const hit = pickNearest(page.text, query);
    return hit ? { phone: hit.phone, url: page.url || at } : { url: page.url || at };
  }

  let running = false;

  /**
   * One alarm tick. ctx: {job: {jobId, state}, settings: {perDay, quietHours}, call(path, body),
   * card(card), onChange()}.
   */
  async function tick(ctx, now = new Date()) {
    if (running) return { skipped: 'busy' };
    const job = ctx.job;
    if (!job || !job.jobId || job.state !== 'running') return { skipped: 'no_job' };
    const cfg = ctx.settings || {};
    if (inQuietHours(now, cfg.quietHours)) return { skipped: 'quiet_hours', until: quietEndsAt(now, cfg.quietHours) };
    const perDay = Math.max(10, Math.min(300, Number(cfg.perDay) || 150));
    const day = dayIn(now);
    const st = (await chrome.storage.session.get('viqLookupLocal')).viqLookupLocal || {};
    if (st.jobId !== job.jobId || st.day !== day) Object.assign(st, { jobId: job.jobId, day, count: 0, nextAt: 0 });
    if (st.count >= perDay) return { skipped: 'daily_cap', until: nextDayAt(now), count: st.count };
    if (st.nextAt && Date.now() < st.nextAt) return { skipped: 'wait', until: st.nextAt };
    running = true;
    try {
      // VentaIQ leases one row and names its first source: {state:'lookup', rowId, query, source}, or
      // {state:'wait', waitSec} / 'paused' / 'done' / 'not_running'.
      let next = await ctx.call('/api/device/lookup/next', { jobId: job.jobId });
      if (!next || next.state !== 'lookup' || !next.rowId) {
        if (next && Number(next.waitSec) > 0) st.nextAt = Date.now() + Number(next.waitSec) * 1000;
        await chrome.storage.session.set({ viqLookupLocal: st });
        if (next && next.state && next.state !== 'wait') ctx.onChange();
        return { skipped: next && next.state ? next.state : 'server_wait', ...(st.nextAt ? { until: st.nextAt } : {}) };
      }
      const rowId = next.rowId;
      const query = String(next.query || '');
      let outcome = null;
      let phone = null;
      let lastSource = '';
      for (let hop = 0; hop < 4 && next && next.rowId === rowId; hop++) {
        if (hop > 0) await sleep((ctx.gapMs || gapMs)());
        const source = String(next.source || '');
        lastSource = source;
        if (ctx.onStep) ctx.onStep({ query, source });
        const r = await lookOnce(source, next.query, next.city);
        if (r.challenge) {
          await ctx.call('/api/device/lookup/result', { jobId: job.jobId, rowId, source, status: 'challenge', sourceUrl: r.url });
          await ctx.card({ kind: 'lookup_challenge', source, tabId: r.tabId });
          ctx.onChange();
          outcome = 'challenge';
          break;
        }
        if (r.phone) {
          await ctx.call('/api/device/lookup/result', { jobId: job.jobId, rowId, phone: r.phone, sourceUrl: r.url, source, status: 'found' });
          outcome = 'found';
          phone = r.phone;
          break;
        }
        // Nothing here (or this site is not allowed in Chrome): VentaIQ names the next source, or
        // records "not found" after the last one.
        const ans = await ctx.call('/api/device/lookup/result', { jobId: job.jobId, rowId, source, status: 'try_next', ...(r.url ? { sourceUrl: r.url } : {}) });
        outcome = r.skipped ? 'no_source' : 'not_found';
        next = ans && ans.next ? ans.next : null;
      }
      st.count += 1;
      st.nextAt = Date.now() + gapMs();
      await chrome.storage.session.set({ viqLookupLocal: st });
      return { done: outcome, query, source: lastSource, nextAt: st.nextAt, ...(phone ? { phone } : {}) };
    } finally {
      running = false;
    }
  }

  return { tick, extractPhones, pickNearest, isChallenge, sourceUrl, permissionOrigins, inQuietHours, quietEndsAt, nextDayAt, dayIn, DEFAULT_SOURCES };
})();
