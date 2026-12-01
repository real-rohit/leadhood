/**
 * @jest-environment node
 *
 * list-capture.js end to end on a GridView that pages by postback, with the recipe the CPWD site
 * really has (rows only, no list.next). Before 1.9.0 this run ended after page 1 with "Last page
 * reached" and showed nothing; now it presses the page numbers, tells the panel every step, and
 * names why it ended.
 */
const { load } = require('./helpers');
const { dom } = require('./mini-dom');

const RECIPE = {
  key: 'cpwd-contractors',
  label: 'CPWD contractors',
  hosts: ['cpwd.gov.in'],
  list: { rows: "tr:has(span[id$='lblcontractorname'])", columns: [{ name: 'contractor', spec: { selector: "span[id$='lblcontractorname']" } }, { name: 'city', spec: { selector: "span[id$='lblcity']" } }] },
};
const PAGES = 3;
const link = (label, n) => `<td><a href="javascript:__doPostBack('ctl00$Main$grid','Page$${n}')">${label}</a></td>`;
function pageHtml(page) {
  const rows = [1, 2, 3].map((i) => `<tr><td><span id="g_ctl0${i}_lblcontractorname">Contractor ${(page - 1) * 3 + i}</span></td><td><span id="g_ctl0${i}_lblcity">Delhi</span></td></tr>`).join('');
  const pager = Array.from({ length: PAGES }, (_, i) => (i + 1 === page ? `<td><span>${i + 1}</span></td>` : link(i + 1, i + 1))).join('');
  return `<html><body><table id="grid">${rows}<tr class="pager"><td colspan="2"><table><tr>${pager}</tr></table></td></tr></table></body></html>`;
}

let page = 1;
let current = dom(pageHtml(1));
const events = [];
const saved = [];
const clicks = [];
const kv = {};
let onMessage = null;
let connected = true;

globalThis.window = globalThis;
globalThis.location = { href: 'https://cpwd.gov.in/Contractors/activecontractorlist.aspx', host: 'cpwd.gov.in', hostname: 'cpwd.gov.in', origin: 'https://cpwd.gov.in' };
const store = {};
globalThis.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => void (store[k] = String(v)), removeItem: (k) => void delete store[k] };
globalThis.document = {
  querySelectorAll: (s) => current.querySelectorAll(s),
  querySelector: (s) => current.querySelector(s),
  get documentElement() {
    return { outerHTML: pageHtml(page) };
  },
  body: { append: () => undefined },
  createElement: () => ({ addEventListener: () => undefined, dataset: {}, remove: () => undefined }),
};
// The 5 s "still working" timer would keep jest open.
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = () => 0;
// No random part in the pause between pages.
jest.spyOn(Math, 'random').mockReturnValue(0);

globalThis.chrome = {
  runtime: {
    lastError: null,
    onMessage: { addListener: (fn) => (onMessage = fn) },
    sendMessage: (msg, cb) => {
      const answer = (data) => setTimeout(() => cb({ ok: true, data }), 0);
      switch (msg.type) {
        case 'recipeFor':
          return answer(RECIPE);
        case 'kvGet':
          return answer(Object.fromEntries(msg.keys.filter((k) => k in kv).map((k) => [k, JSON.parse(JSON.stringify(kv[k]))])));
        case 'kvSet':
          Object.assign(kv, JSON.parse(JSON.stringify(msg.values)));
          return answer({ ok: true });
        case 'kvRemove':
          return answer({ ok: true });
        case 'captureGate':
          return answer({ blocked: false });
        case 'status':
          return answer({ connected, today: 0, dailyLimit: 300, delaySeconds: 0 });
        case 'countPages':
          return answer({ today: 1 });
        case 'saveRows':
          saved.push(msg);
          return answer({ added: msg.rows.length, alreadySaved: 0, total: saved.reduce((n, s) => n + s.rows.length, 0) });
        case 'agentEvent':
          events.push(msg.event);
          return answer({ ok: true });
        case 'captureRun':
          events.push({ code: 'captureRun', run: msg.run });
          return answer({ ok: true });
        case 'clickInPage': {
          // What the worker does: press the element that carries this run's mark. The "site" then
          // shows the next page in place.
          const el = current.querySelector(`[data-viq-next="${msg.runId}"]`);
          clicks.push(el ? { text: el.textContent.trim(), href: el.getAttribute('href') } : null);
          if (el) {
            page = Number(/Page\$(\d+)/.exec(el.getAttribute('href'))[1]);
            current = dom(pageHtml(page));
          }
          return answer({ clicked: !!el });
        }
        default:
          return answer({});
      }
    },
  },
};

load('sites/pager-detect.js');
load('sites/recipe-reader.js');
load('recipe-boot.js');
load('list-capture.js');

const command = (msg) => new Promise((resolve) => onMessage(msg, {}, resolve));
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};
const codes = () => events.map((e) => e.code);

afterAll(() => {
  globalThis.setInterval = realSetInterval;
});

describe('a GridView list whose recipe has no Next selector', () => {
  it('says what the page is before anything runs', async () => {
    const info = await command({ type: 'listInfo' });
    expect(info).toEqual({ ok: true, data: expect.objectContaining({ list: true, key: 'cpwd-contractors', rows: 3, hasNext: false, running: false, pager: { kind: 'postback', label: '2', current: 1, next: 2, last: 3 } }) });
  });

  it('reads every page through the page numbers and ends with "last page"', async () => {
    const started = await command({ type: 'listStart', maxPages: 50 });
    expect(started).toMatchObject({ ok: true, data: { started: true } });
    expect(await until(() => codes().includes('list.ended'))).toBe(true);

    // Three pages were read and saved, not one.
    expect(saved.map((s) => s.rows.map((r) => r.contractor))).toEqual([
      ['Contractor 1', 'Contractor 2', 'Contractor 3'],
      ['Contractor 4', 'Contractor 5', 'Contractor 6'],
      ['Contractor 7', 'Contractor 8', 'Contractor 9'],
    ]);
    expect(clicks).toEqual([
      { text: '2', href: "javascript:__doPostBack('ctl00$Main$grid','Page$2')" },
      { text: '3', href: "javascript:__doPostBack('ctl00$Main$grid','Page$3')" },
    ]);

    // Nothing was silent: started, the pager it will use (once), each page, each wait and click, the end.
    const seen = codes().filter((c) => c !== 'job.still_working');
    expect(seen.slice(0, 5)).toEqual(['list.started', 'list.reading', 'list.page_saved', 'list.pager', 'list.waiting']);
    expect(seen.filter((c) => c === 'list.pager')).toHaveLength(1);
    expect(seen.filter((c) => c === 'list.page_saved')).toHaveLength(3);
    expect(seen.filter((c) => c === 'list.clicked')).toHaveLength(2);
    const pager = events.find((e) => e.code === 'list.pager');
    expect(pager).toMatchObject({ vars: { label: '2', how: 'numbers', kind: 'postback' }, text: 'Next page: I will press the link "2" in the page numbers' });
    const reading = events.filter((e) => e.code === 'list.reading').map((e) => e.text);
    expect(reading).toEqual(['Page 1 of 3: reading 3 rows', 'Page 2 of 3: reading 3 rows', 'Page 3 of 3: reading 3 rows']);

    const end = events.find((e) => e.code === 'list.ended');
    expect(end).toMatchObject({ level: 'ok', state: 'done', vars: { reason: 'last_page', pages: 3, added: 9, total: 9 }, text: 'This was the last page: 3 pages, 9 new rows.' });
    expect(end.jobId).toMatch(/^list:\d+-[a-z0-9]*$/);
    expect(kv.listJob).toMatchObject({ running: false, pages: 3, added: 9, endReason: 'last_page' });
    // A clean end is not reported to Capture health as an error.
    expect(events.find((e) => e.code === 'captureRun').run).toEqual({ site: 'cpwd-contractors', kind: 'list', read: 3, saved: 9, skipped: 0, url: location.href });
  }, 30000);

  it('the page limit is its own end, and Resume reads on from there', async () => {
    events.length = 0;
    saved.length = 0;
    clicks.length = 0;
    page = 1;
    current = dom(pageHtml(1));
    await command({ type: 'listStart', maxPages: 1 });
    expect(await until(() => codes().includes('list.ended'))).toBe(true);
    expect(events.find((e) => e.code === 'list.ended')).toMatchObject({ vars: { reason: 'page_limit', pages: 1, maxPages: 1 }, controls: ['resume', 'stop'], text: 'Read the 1 pages you asked for. More pages remain.' });
    expect(clicks).toHaveLength(0);

    events.length = 0;
    expect(await command({ type: 'listResume', morePages: 1 })).toMatchObject({ ok: true, data: { resumed: true } });
    expect(await until(() => codes().includes('list.ended'))).toBe(true);
    // The page already saved is not saved again: it goes straight to the next one.
    expect(saved.map((s) => s.rows[0].contractor)).toEqual(['Contractor 1', 'Contractor 4']);
    expect(events.find((e) => e.code === 'list.ended').vars).toMatchObject({ reason: 'page_limit', pages: 2 });
  }, 30000);

  it('a page with no pager at all ends with "no Next button found", as a warning for Capture health', async () => {
    events.length = 0;
    saved.length = 0;
    page = 1;
    current = dom(pageHtml(1).replace(/<tr class="pager">.*<\/table><\/td><\/tr>/, ''));
    await command({ type: 'listStart', maxPages: 50 });
    expect(await until(() => codes().includes('list.ended'))).toBe(true);
    const end = events.find((e) => e.code === 'list.ended');
    expect(end).toMatchObject({ level: 'warn', vars: { reason: 'no_next_control', pages: 1, rows: 3 } });
    expect(end.text).toBe('I read 1 page (3 rows) but could not find a Next button or page numbers on this page.');
    expect(events.find((e) => e.code === 'captureRun').run).toMatchObject({ failed: 1, error: 'No next-page control found on a list page' });
  }, 30000);

  it('not connected ends at once with its reason', async () => {
    events.length = 0;
    connected = false;
    current = dom(pageHtml(1));
    await command({ type: 'listStart', maxPages: 5 });
    expect(await until(() => codes().includes('list.ended'))).toBe(true);
    expect(events.find((e) => e.code === 'list.ended')).toMatchObject({ level: 'error', state: 'error', vars: { reason: 'not_connected' } });
    connected = true;
  }, 30000);
});
