/**
 * @jest-environment node
 *
 * agent/activity.js: the registry behind "never silent" — jobs and events in session storage, the
 * toolbar badge when the panel is closed, the watchdog for a list run whose page stopped answering,
 * and one line for every phone-lookup tick (also the ticks that skip).
 */
const { load, memStore } = require('./helpers');

const session = memStore();
const badge = { text: {}, color: {}, title: {} };
const at = (o) => (o.tabId == null ? 'all' : o.tabId);
globalThis.chrome = {
  storage: { session },
  action: {
    setBadgeText: jest.fn(async (o) => void (badge.text[at(o)] = o.text)),
    setBadgeBackgroundColor: jest.fn(async (o) => void (badge.color[at(o)] = o.color)),
    setTitle: jest.fn(async (o) => void (badge.title[at(o)] = o.title)),
  },
};
const posts = [];
globalThis.VentaiqBridge = { panelPost: (m) => posts.push(m) };

const { VentaiqActivity: A } = load('agent/activity.js', ['VentaiqActivity']);
const T = A._test;

const listEvent = (over = {}) => ({ jobId: 'list:run1', kind: 'list', tabId: 7, code: 'list.page_saved', text: 'Page 3 saved', vars: { page: 3, added: 29 }, progress: { page: 3, pages: 37 }, state: 'running', controls: ['pause', 'stop'], ...over });

beforeEach(async () => {
  await session.remove(['viqJobs', 'viqEvents', 'viqAttention']);
  posts.length = 0;
  for (const k of Object.keys(badge)) badge[k] = {};
});

describe('events and jobs', () => {
  it('keeps the job and the event, and sends both to the open panel', async () => {
    const ev = await A.emit(listEvent());
    expect(ev).toMatchObject({ jobId: 'list:run1', kind: 'list', tabId: 7, code: 'list.page_saved', level: 'info', state: 'running' });
    const snap = await A.snapshot();
    expect(snap.events).toHaveLength(1);
    expect(snap.jobs[0]).toMatchObject({ jobId: 'list:run1', state: 'running', progress: { page: 3, pages: 37 }, controls: ['pause', 'stop'] });
    expect(posts[posts.length - 1]).toMatchObject({ type: 'activity' });
    expect(posts[posts.length - 1].jobs).toHaveLength(1);
  });

  it('cleans what a page sent: unknown kinds, levels, states and controls never get through', () => {
    const ev = T.normalize({ jobId: 'x'.repeat(200), kind: 'root', level: 'fatal', state: 'owned', code: '<script>', controls: ['stop', 'format_disk'], vars: { 'bad key': 1, ok: 'y'.repeat(500), obj: { a: 1 } }, text: 'a\n b' }, 1000);
    expect(ev.kind).toBe('save');
    expect(ev.level).toBe('info');
    expect(ev.state).toBe('running');
    expect(ev.code).toBe('job.note');
    expect(ev.controls).toEqual(['stop']);
    expect(ev.jobId.length).toBeLessThanOrEqual(80);
    expect(Object.keys(ev.vars)).toEqual(['ok', 'obj']);
    expect(ev.vars.ok.length).toBe(200);
    expect(typeof ev.vars.obj).toBe('string');
    expect(ev.text).toBe('a b');
  });

  it('keeps the newest 300 events and at most 20 jobs (finished jobs leave first)', async () => {
    await A.emit(listEvent({ jobId: 'list:live', state: 'running' }));
    for (let i = 0; i < 25; i++) await A.emit(listEvent({ jobId: `save:${i}`, kind: 'save', tabId: 100 + i, state: 'done' }));
    for (let i = 0; i < 300; i++) await A.emit(listEvent({ jobId: 'list:live' }));
    const snap = await A.snapshot();
    expect(snap.events).toHaveLength(300);
    expect(snap.jobs).toHaveLength(20);
    expect(snap.jobs.some((j) => j.jobId === 'list:live')).toBe(true);
  });

  it('a waiting line carries its countdown; the next line clears it', () => {
    let job = T.reduceJob(null, T.normalize(listEvent({ code: 'list.waiting', state: 'waiting', progress: { waitUntil: 5000 } }), 1000));
    expect(job.progress.waitUntil).toBe(5000);
    job = T.reduceJob(job, T.normalize(listEvent({ code: 'list.clicked' }), 6000));
    expect(job.progress.waitUntil).toBeNull();
    expect(job.progress.pages).toBe(37);
  });
});

describe('badge (the panel is closed)', () => {
  it('running shows the page, waiting "…", needs you "!", done "✓"', () => {
    const job = (over) => ({ jobId: 'list:a', kind: 'list', tabId: 7, state: 'running', progress: { page: 3 }, ...over });
    expect(T.badgeOf(job({}))).toMatchObject({ text: '3' });
    expect(T.badgeOf(job({ state: 'waiting' }))).toMatchObject({ text: '…' });
    expect(T.badgeOf(job({ state: 'needs_you' }))).toMatchObject({ text: '!' });
    expect(T.badgeOf(job({ state: 'error' }))).toMatchObject({ text: '!' });
    expect(T.badgeOf(job({ state: 'done', endedAt: 1000 }), 2000)).toMatchObject({ text: '✓' });
    // The tick clears itself after a minute.
    expect(T.badgeOf(job({ state: 'done', endedAt: 1000 }), 1000 + 61_000)).toBeNull();
    expect(T.badgeOf(job({ state: 'stopped', endedAt: 1000 }), 2000)).toBeNull();
  });

  it('a tab job marks its own tab; a phone lookup and a waiting approval mark every tab', () => {
    const jobs = [
      { jobId: 'list:a', kind: 'list', tabId: 7, state: 'running', progress: { page: 87 } },
      { jobId: 'lookup:j', kind: 'lookup', tabId: null, state: 'running', progress: { done: 12 } },
    ];
    expect(T.badges(jobs)).toMatchObject({ tabs: { 7: { text: '87' } }, global: { text: '12' } });
    expect(T.badges(jobs, 1).global).toMatchObject({ text: '!' });
  });

  it('paints the badge and the hover text when an event arrives', async () => {
    await A.emit(listEvent());
    expect(badge.text[7]).toBe('3');
    expect(badge.title[7]).toBe('VentaIQ: Page 3 saved');
    await A.emit(listEvent({ code: 'list.ended', state: 'needs_you', level: 'warn', text: 'The site asks for a check.' }));
    expect(badge.text[7]).toBe('!');
    await A.setAttention('buy:1', true);
    expect(badge.text.all).toBe('!');
    await A.setAttention('buy:1', false);
    expect(badge.text.all).toBe('');
  });

  it('a waiting Buy approval keeps its "!" when the worker restarts (the mark is in session storage)', async () => {
    await A.setAttention('buy:9', true);
    expect((await session.get('viqAttention')).viqAttention).toHaveProperty('buy:9');
    // A fresh worker: nothing in memory, the same session storage.
    const { VentaiqActivity: fresh } = load('agent/activity.js', ['VentaiqActivity']);
    badge.text = {};
    await fresh.refresh();
    expect(badge.text.all).toBe('!');
    await fresh.setAttention('buy:9', false);
    expect(badge.text.all).toBe('');
  });

  it('a lookup tick that does not know the total or the data set keeps what the job line has', async () => {
    await A.emit({ jobId: 'lookup:j7', kind: 'lookup', code: 'lookup.started', state: 'running', meta: { lookupJobId: 'j7', datasetKey: 'cpwd-contractors' }, progress: { done: 0, found: 0, total: 29 } });
    const pulled = { jobId: 'j7', state: 'running', done: 2, found: 1 };
    await A.emit(await A.lookupEventFor(pulled, { done: 'found', query: 'Shree Marbles phone', phone: '+919829012345' }));
    const job = await A.job('lookup:j7');
    expect(job.progress).toMatchObject({ done: 3, found: 2, total: 29 });
    expect(job.meta).toMatchObject({ lookupJobId: 'j7', datasetKey: 'cpwd-contractors' });
    expect(await A.lookupEventFor({ ...pulled, done: 29, found: 21 }, { skipped: 'done' })).toMatchObject({ code: 'lookup.done', vars: { found: 21, total: 29 }, meta: { datasetKey: 'cpwd-contractors' } });
    // The plain event carries no empty total or key that would wipe them.
    const bare = A.lookupEvent(pulled, { skipped: 'wait', until: Date.now() + 60_000 });
    expect(bare.progress).not.toHaveProperty('total');
    expect(bare.meta).not.toHaveProperty('datasetKey');
  });
});

describe('watchdog (the "stuck" case)', () => {
  const job = (over) => ({ jobId: 'list:a', kind: 'list', tabId: 7, state: 'running', lastEventAt: 0, progress: {}, ...over });

  it('a list run silent for 90 s is stalled; one inside an announced wait is not', () => {
    expect(T.stalled(job({}), 91_000)).toBe(true);
    expect(T.stalled(job({}), 60_000)).toBe(false);
    expect(T.stalled(job({ state: 'waiting', progress: { waitUntil: 200_000 } }), 150_000)).toBe(false);
    expect(T.stalled(job({ state: 'waiting', progress: { waitUntil: 20_000 } }), 150_000)).toBe(true);
    expect(T.stalled(job({ state: 'done' }), 500_000)).toBe(false);
    expect(T.stalled(job({ kind: 'lookup' }), 500_000)).toBe(false);
  });

  it('turns a stalled run into "needs you" with Resume and Stop', async () => {
    await A.emit(listEvent());
    await A.watchdog(Date.now() + 5 * 60_000);
    const { jobs, events } = await A.snapshot();
    expect(jobs[0]).toMatchObject({ state: 'needs_you', code: 'job.stalled', controls: ['resume', 'stop'] });
    expect(events[events.length - 1].code).toBe('job.stalled');
    expect(badge.text[7]).toBe('!');
    // Not twice.
    await A.watchdog(Date.now() + 10 * 60_000);
    expect((await A.snapshot()).events.filter((e) => e.code === 'job.stalled')).toHaveLength(1);
  });

  it('a closed tab ends its jobs', async () => {
    await A.emit(listEvent());
    await A.onTabClosed(7);
    expect((await A.snapshot()).jobs[0]).toMatchObject({ state: 'stopped', code: 'job.tab_closed' });
  });
});

describe('phone lookup: every tick says something', () => {
  const job = { jobId: 'j1', state: 'running', done: 4, found: 2, datasetKey: 'cpwd-contractors' };
  const now = Date.parse('2026-11-11T06:00:00Z');

  it('quiet hours, the daily cap and the gap are waits with a reason and a time', () => {
    expect(A.lookupEvent(job, { skipped: 'quiet_hours', until: Date.parse('2026-11-12T02:30:00Z') }, now)).toMatchObject({ code: 'lookup.quiet_hours', state: 'waiting', vars: { time: '08:00' }, jobId: 'lookup:j1' });
    expect(A.lookupEvent(job, { skipped: 'daily_cap', count: 150, until: now + 1000 }, now)).toMatchObject({ code: 'lookup.daily_cap', vars: { count: 150 } });
    expect(A.lookupEvent(job, { skipped: 'wait', until: now + 80_000 }, now)).toMatchObject({ code: 'lookup.waiting', vars: { seconds: 80 }, progress: { waitUntil: now + 80_000 } });
  });

  it('found, not found, a check and a site that is not allowed', () => {
    expect(A.lookupEvent(job, { done: 'found', query: 'Shree Marbles Kishangarh phone', phone: '+919829012345', source: 'google' }, now)).toMatchObject({ code: 'lookup.found', level: 'ok', vars: { name: 'Shree Marbles Kishangarh', phone: '+919829012345', row: 5 }, progress: { done: 5, found: 3 } });
    expect(A.lookupEvent(job, { done: 'not_found', query: 'ANS Decor phone', source: 'indiamart' }, now)).toMatchObject({ code: 'lookup.not_found', vars: { name: 'ANS Decor' } });
    expect(A.lookupEvent(job, { done: 'challenge', source: 'google' }, now)).toMatchObject({ code: 'lookup.challenge', state: 'needs_you', controls: ['resume', 'stop'] });
    expect(A.lookupEvent(job, { done: 'no_source', source: 'justdial' }, now)).toMatchObject({ code: 'lookup.no_permission', level: 'warn' });
  });

  it('done names the count; a tick with nothing to say stays silent', () => {
    expect(A.lookupEvent({ ...job, total: 29, found: 21 }, { skipped: 'done' }, now)).toMatchObject({ code: 'lookup.done', state: 'done', vars: { found: 21, total: 29 } });
    expect(A.lookupEvent(job, { skipped: 'busy' }, now)).toBeNull();
    expect(A.lookupEvent(null, { skipped: 'wait' }, now)).toBeNull();
  });

  it('a paused job says so once, not every minute', async () => {
    const ev = A.lookupEvent(job, { skipped: 'paused' }, now);
    expect(await A.emitIfNew(ev)).toMatchObject({ code: 'lookup.paused' });
    expect(await A.emitIfNew(A.lookupEvent(job, { skipped: 'paused' }, now))).toBeNull();
    expect((await A.snapshot()).events).toHaveLength(1);
  });
});
