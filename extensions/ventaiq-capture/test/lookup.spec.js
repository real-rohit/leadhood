/**
 * @jest-environment node
 *
 * agent/lookup.js: Indian phone numbers, the number nearest the name, challenge pages, fixed source
 * pages, quiet hours, the daily cap, and one alarm tick against a mocked VentaIQ and Chrome.
 */
const { load, memStore } = require('./helpers');

const session = memStore();
let tabUrl = '';
let pageText = '';
globalThis.chrome = {
  runtime: { getManifest: () => ({ host_permissions: [] }) },
  storage: { session },
  permissions: { contains: jest.fn(async () => true) },
  tabs: {
    get: async (id) => ({ id, url: tabUrl, status: 'complete' }),
    create: jest.fn(async ({ url }) => {
      tabUrl = url;
      return { id: 5, url };
    }),
    update: jest.fn(async (id, { url }) => {
      tabUrl = url;
      return { id, url };
    }),
  },
  scripting: { executeScript: jest.fn(async () => [{ result: { url: tabUrl, text: pageText } }]) },
};

load('agent/site-rules.data.js');
load('agent/site-rules.js');
load('agent/lookup.js', ['VentaiqLookup']);
const L = globalThis.VentaiqLookup;

describe('phones', () => {
  it('finds mobiles in every common form and STD landlines', () => {
    const hits = L.extractPhones('Call +91 98290 12345, 98290-12346 or 09829012347. Office 0141-2345678. Order id 123456789012.');
    expect(hits.map((h) => h.phone)).toEqual(['+919829012345', '+919829012346', '+919829012347', '01412345678']);
  });

  it('takes the number nearest the name', () => {
    const text = 'Sponsored: Other Traders 9000011111. ........................................ Shree Marbles, Kishangarh. Call 98290 12345';
    expect(L.pickNearest(text, 'Shree Marbles').phone).toBe('+919829012345');
    expect(L.pickNearest('no numbers here', 'x')).toBeNull();
  });
});

describe('pages', () => {
  it('fixed source pages only', () => {
    expect(L.sourceUrl('google', 'Shree Marbles Kishangarh phone')).toBe('https://www.google.com/search?q=Shree%20Marbles%20Kishangarh%20phone');
    expect(L.sourceUrl('indiamart', 'Shree Marbles')).toBe('https://dir.indiamart.com/search.mp?ss=Shree%20Marbles');
    expect(L.sourceUrl('justdial', 'Shree Marbles phone', 'Kishangarh')).toBe('https://www.justdial.com/Kishangarh/Shree-Marbles');
    expect(L.sourceUrl('evil', 'x')).toBeNull();
    expect(L.sourceUrl('dev', 'x')).toBeNull();
  });

  it('challenge pages', () => {
    expect(L.isChallenge('https://www.google.com/sorry/index?continue=x', '')).toBe(true);
    expect(L.isChallenge('https://consent.google.com/ml', '')).toBe(true);
    expect(L.isChallenge('https://www.google.com/search?q=x', 'Our systems have detected unusual traffic from your computer')).toBe(true);
    expect(L.isChallenge('https://www.google.com/search?q=x', 'Shree Marbles 98290 12345')).toBe(false);
  });

  it('permission origins for the Start click', () => {
    expect(L.permissionOrigins(['google', 'justdial'])).toEqual(['https://www.google.com/*', 'https://www.justdial.com/*']);
  });
});

describe('quiet hours (IST)', () => {
  it.each([
    ['2026-11-10T16:00:00Z', true], // 21:30 IST
    ['2026-11-10T01:00:00Z', true], // 06:30 IST
    ['2026-11-10T06:00:00Z', false], // 11:30 IST
    ['2026-11-10T02:30:00Z', false], // 08:00 IST
  ])('%s → %s', (iso, quiet) => {
    expect(L.inQuietHours(new Date(iso), { from: '21:00', to: '08:00' })).toBe(quiet);
  });

  it('a daytime range and an empty range', () => {
    expect(L.inQuietHours(new Date('2026-11-10T08:30:00Z'), { from: '13:00', to: '15:00' })).toBe(true);
    expect(L.inQuietHours(new Date('2026-11-10T08:30:00Z'), { from: '10:00', to: '10:00' })).toBe(false);
  });
});

describe('tick', () => {
  const DAY = new Date('2026-11-10T06:00:00Z');
  const job = { jobId: 'job1', state: 'running' };
  let posts;
  let nextSource = null;
  const ctx = (over = {}) => ({
    job,
    settings: { perDay: 150, quietHours: { from: '21:00', to: '08:00' } },
    call: jest.fn(async (path, body) => {
      posts.push({ path, body });
      if (path.endsWith('/next')) return { state: 'lookup', jobId: 'job1', rowId: 'row1', query: 'Shree Marbles Kishangarh phone', source: 'google', url: 'https://ignored.example/' };
      if (body.status === 'try_next' && body.source === 'google' && nextSource) return { accepted: true, next: { state: 'lookup', rowId: 'row1', query: 'Shree Marbles Kishangarh phone', source: nextSource } };
      return { accepted: true };
    }),
    card: jest.fn(),
    onChange: jest.fn(),
    ...over,
  });

  beforeEach(async () => {
    posts = [];
    nextSource = null;
    await session.remove('viqLookupLocal');
  });

  it('finds the phone and posts it with its source page', async () => {
    pageText = 'Shree Marbles · Kishangarh · Call 098290 12345';
    const r = await L.tick(ctx(), DAY);
    // 1.9.0: the outcome also names the row, the source and the number, for the panel's activity line.
    expect(r).toMatchObject({ done: 'found', query: 'Shree Marbles Kishangarh phone', source: 'google', phone: '+919829012345' });
    expect(r.nextAt).toBeGreaterThan(Date.now());
    expect(posts[1]).toEqual({
      path: '/api/device/lookup/result',
      body: { jobId: 'job1', rowId: 'row1', phone: '+919829012345', sourceUrl: 'https://www.google.com/search?q=Shree%20Marbles%20Kishangarh%20phone', source: 'google', status: 'found' },
    });
  });

  it('a challenge page pauses the job and shows a card; nothing is clicked', async () => {
    pageText = 'Our systems have detected unusual traffic from your computer network.';
    const c = ctx();
    await L.tick(c, DAY);
    expect(posts[1].body.status).toBe('challenge');
    expect(c.card).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lookup_challenge' }));
    expect(c.onChange).toHaveBeenCalled();
  });

  it('quiet hours, a job that is not running, and the daily cap skip the tick', async () => {
    // 21:30 IST: quiet until 08:00 IST the next morning (02:30 UTC).
    expect(await L.tick(ctx(), new Date('2026-11-10T16:00:00Z'))).toEqual({ skipped: 'quiet_hours', until: Date.parse('2026-11-11T02:30:00Z') });
    expect(await L.tick(ctx({ job: { ...job, state: 'paused' } }), DAY)).toEqual({ skipped: 'no_job' });
    await session.set({ viqLookupLocal: { jobId: 'job1', day: L.dayIn(DAY), count: 10, nextAt: 0 } });
    // 11:30 IST: the cap opens again at midnight IST (18:30 UTC).
    expect(await L.tick(ctx({ settings: { perDay: 10 } }), DAY)).toEqual({ skipped: 'daily_cap', count: 10, until: Date.parse('2026-11-10T18:30:00Z') });
    expect(posts).toHaveLength(0);
  });

  it('nothing found: try_next; the server records not found after the last source', async () => {
    pageText = 'nothing';
    expect(await L.tick(ctx(), DAY)).toMatchObject({ done: 'not_found', source: 'google' });
    expect(posts[1].body).toMatchObject({ status: 'try_next', source: 'google' });
    // The next tick waits the 8-15 s gap, and says until when.
    const waiting = await L.tick(ctx(), DAY);
    expect(waiting).toMatchObject({ skipped: 'wait' });
    expect(waiting.until).toBeGreaterThan(Date.now());
  });

  it('the server names the next source; the URL is always built here, never taken from the server', async () => {
    pageText = 'nothing';
    nextSource = 'indiamart';
    await L.tick(ctx({ gapMs: () => 0 }), DAY);
    expect(posts.map((p) => p.body.source).filter(Boolean)).toEqual(['google', 'indiamart']);
    expect(chrome.tabs.update.mock.calls.map((c) => c[1].url)).not.toContain('https://ignored.example/');
  });

  it('a server wait or pause is kept', async () => {
    const c = ctx({ call: jest.fn(async () => ({ state: 'wait', jobId: 'job1', waitSec: 90 })) });
    const first = await L.tick(c, DAY);
    expect(first).toMatchObject({ skipped: 'wait' });
    expect(first.until - Date.now()).toBeGreaterThan(80_000);
    expect(await L.tick(ctx(), DAY)).toMatchObject({ skipped: 'wait' });
  });

  it('a site that is not allowed in Chrome is skipped, never opened', async () => {
    chrome.permissions.contains = jest.fn(async () => false);
    chrome.tabs.update.mock.calls.length = 0;
    const r = await L.tick(ctx(), DAY);
    expect(r).toMatchObject({ done: 'no_source', source: 'google' });
    expect(chrome.tabs.update.mock.calls).toHaveLength(0);
    chrome.permissions.contains = jest.fn(async () => true);
  });
});
