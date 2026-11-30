// VentaIQ Capture 1.9.0 — the activity registry (docs/extension/agent-panel-v2.md §3).
// Every runner (list capture, detail pages, phone lookup, BuyLeads, browser hands, saves, teach)
// reports what it does as an event. The registry keeps the running jobs and the last 300 events in
// chrome.storage.session, sends them to the open panel on the 'viq-panel' port, and drives the
// toolbar badge, so work is never silent, also when the panel is closed.
//
// Event: { id, jobId, kind, tabId, at, level, code, vars, text, progress, state, controls, meta }
//   kind:  list | detail | lookup | buylead | hands | save | teach | comment | linkedin
//   level: info | ok | warn | error
//   state: running | waiting | paused | needs_you | done | stopped | error
// The panel shows extPanel.act.<code> with vars (its own language); `text` is the English line, used
// for the toolbar button's hover text and when a code has no entry yet.
const VentaiqActivity = (() => {
  const JOBS = 'viqJobs';
  const EVENTS = 'viqEvents';
  const MAX_JOBS = 20;
  const MAX_EVENTS = 300;
  const STALL_MS = 90_000;
  const DONE_BADGE_MS = 60_000;
  const KINDS = new Set(['list', 'detail', 'lookup', 'buylead', 'hands', 'save', 'teach', 'comment', 'linkedin', 'flow']);
  const LEVELS = new Set(['info', 'ok', 'warn', 'error']);
  const STATES = new Set(['running', 'waiting', 'paused', 'needs_you', 'done', 'stopped', 'error']);
  const LIVE = new Set(['running', 'waiting', 'paused', 'needs_you']);
  const CONTROLS = new Set(['stop', 'pause', 'resume']);
  const RED = '#b42318';
  const GREEN = '#2f6b3a';
  const INK = '#3d342b';

  const str = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  let seq = 0;
  // Extra "needs you" marks that are not jobs (a Buy approval waiting, a held step). Kept in session
  // storage: the worker sleeps after ~30 s, and a fresh one must still show the "!" badge.
  const ATTENTION = 'viqAttention';
  const ATTENTION_MS = 10 * 60_000; // a Buy request is dropped after 10 minutes
  async function attentionCount(now = Date.now()) {
    const s = await chrome.storage.session.get(ATTENTION);
    const marks = s[ATTENTION] && typeof s[ATTENTION] === 'object' ? s[ATTENTION] : {};
    return Object.values(marks).filter((at) => now - Number(at) < ATTENTION_MS).length;
  }

  /** A clean event from whatever a runner sent (a content script's event is not trusted to be well formed). */
  function normalize(raw, now = Date.now()) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const kind = KINDS.has(r.kind) ? r.kind : 'save';
    const vars = {};
    for (const [k, v] of Object.entries(r.vars && typeof r.vars === 'object' ? r.vars : {}).slice(0, 20)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(k)) continue;
      if (typeof v === 'number' || typeof v === 'boolean' || v == null) vars[k] = v;
      else vars[k] = str(v, 200);
    }
    const progress = {};
    for (const [k, v] of Object.entries(r.progress && typeof r.progress === 'object' ? r.progress : {}).slice(0, 20)) {
      if (/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(k) && (typeof v === 'number' || v == null)) progress[k] = v;
    }
    const meta = {};
    for (const [k, v] of Object.entries(r.meta && typeof r.meta === 'object' ? r.meta : {}).slice(0, 10)) {
      if (/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(k)) meta[k] = typeof v === 'number' || typeof v === 'boolean' ? v : str(v, 300);
    }
    return {
      id: `e_${now}_${++seq}`,
      jobId: str(r.jobId, 80) || `${kind}:${Number.isInteger(r.tabId) ? r.tabId : 'x'}`,
      kind,
      tabId: Number.isInteger(r.tabId) ? r.tabId : null,
      at: now,
      level: LEVELS.has(r.level) ? r.level : 'info',
      code: /^[a-z]+\.[a-z_]+$/.test(String(r.code || '')) ? r.code : 'job.note',
      vars,
      text: str(r.text, 300),
      progress,
      state: STATES.has(r.state) ? r.state : 'running',
      controls: (Array.isArray(r.controls) ? r.controls : []).filter((c) => CONTROLS.has(c)).slice(0, 3),
      meta,
    };
  }

  /** The job after this event (pure). */
  function reduceJob(job, ev) {
    const j = job || { jobId: ev.jobId, kind: ev.kind, tabId: ev.tabId, startedAt: ev.at, meta: {} };
    return {
      ...j,
      // A detail event belongs to its list job; the job keeps its own kind.
      kind: j.kind || ev.kind,
      tabId: ev.tabId != null ? ev.tabId : j.tabId,
      state: ev.state,
      level: ev.level,
      code: ev.code,
      vars: ev.vars,
      text: ev.text,
      progress: { ...(j.progress || {}), ...ev.progress, ...(ev.progress.waitUntil ? {} : { waitUntil: null }) },
      controls: ev.controls,
      meta: { ...(j.meta || {}), ...ev.meta },
      updatedAt: ev.at,
      // Every line, the 20 s "still working" one too, shows the runner is alive.
      lastEventAt: ev.at,
      endedAt: LIVE.has(ev.state) ? null : ev.at,
    };
  }

  /** A list / detail job that said nothing for 90 s and is not inside a wait it announced (pure). */
  function stalled(job, now = Date.now()) {
    if (!job || (job.kind !== 'list' && job.kind !== 'detail')) return false;
    if (job.state !== 'running' && job.state !== 'waiting') return false;
    const waitUntil = job.progress && job.progress.waitUntil;
    if (waitUntil && waitUntil + 15_000 > now) return false;
    return now - (job.lastEventAt || job.updatedAt || 0) > STALL_MS;
  }

  /** The badge of one job: {text, color} or null (pure). */
  function badgeOf(job, now = Date.now()) {
    if (!job) return null;
    if (job.state === 'needs_you' || job.state === 'error') return { text: '!', color: RED };
    if (job.state === 'waiting') return { text: '…', color: INK };
    if (job.state === 'running' || job.state === 'paused') {
      const p = job.progress || {};
      const n = job.kind === 'lookup' ? p.done : p.page || p.done;
      return { text: n ? String(n).slice(0, 4) : '·', color: INK };
    }
    if (job.state === 'done' && job.endedAt && now - job.endedAt < DONE_BADGE_MS) return { text: '✓', color: GREEN };
    return null;
  }

  /**
   * The badges to show (pure): { global: {text,color}|null, tabs: { [tabId]: {text,color} } }.
   * A tab job marks its own tab; a phone lookup, a waiting approval or a held step marks every tab.
   */
  function badges(jobs, attentionCount = 0, now = Date.now()) {
    const out = { global: null, tabs: {} };
    const rank = (b) => (!b ? 0 : b.text === '!' ? 4 : b.text === '…' ? 2 : b.text === '✓' ? 1 : 3);
    for (const job of jobs || []) {
      const b = badgeOf(job, now);
      if (!b) continue;
      if (job.tabId != null && job.kind !== 'lookup') {
        if (rank(b) >= rank(out.tabs[job.tabId])) out.tabs[job.tabId] = b;
      } else if (rank(b) >= rank(out.global)) out.global = b;
    }
    if (attentionCount > 0) out.global = { text: '!', color: RED };
    return out;
  }

  // ── storage (one writer at a time: emits can arrive together) ──
  let chain = Promise.resolve();
  const serial = (fn) => (chain = chain.then(fn, fn));
  async function read() {
    const s = await chrome.storage.session.get([JOBS, EVENTS]);
    return { jobs: Array.isArray(s[JOBS]) ? s[JOBS] : [], events: Array.isArray(s[EVENTS]) ? s[EVENTS] : [] };
  }

  let panelSeenAt = 0;
  const paintedTabs = new Set();
  async function paint(jobs) {
    const action = chrome.action;
    if (!action || !action.setBadgeText) return;
    const now = Date.now();
    // An open panel has shown the "done" tick already.
    const shown = jobs.map((j) => (j.state === 'done' && j.endedAt && j.endedAt < panelSeenAt ? { ...j, endedAt: 0 } : j));
    const b = badges(shown, await attentionCount(now), now);
    const set = async (tabId, badge, title) => {
      const target = tabId == null ? {} : { tabId };
      try {
        await action.setBadgeText({ ...target, text: badge ? badge.text : '' });
        if (badge) await action.setBadgeBackgroundColor({ ...target, color: badge.color });
        if (action.setTitle) await action.setTitle({ ...target, title: title || 'VentaIQ Capture' });
      } catch {
        // the tab is gone
      }
    };
    const lastGlobal = [...jobs].reverse().find((j) => j.tabId == null || j.kind === 'lookup');
    await set(null, b.global, b.global && lastGlobal ? `VentaIQ: ${lastGlobal.text}` : '');
    for (const tabId of new Set([...paintedTabs, ...Object.keys(b.tabs).map(Number)])) {
      const badge = b.tabs[tabId] || null;
      const job = [...jobs].reverse().find((j) => j.tabId === tabId);
      await set(tabId, badge, badge && job ? `VentaIQ: ${job.text}` : '');
      if (badge) paintedTabs.add(tabId);
      else paintedTabs.delete(tabId);
    }
  }

  function post(snapshot) {
    if (typeof VentaiqBridge !== 'undefined' && VentaiqBridge.panelPost) VentaiqBridge.panelPost({ type: 'activity', jobs: snapshot.jobs, events: snapshot.events });
  }

  /** Records one event; returns the stored event. */
  function emit(raw) {
    return serial(async () => {
      const ev = normalize(raw);
      const st = await read();
      const at = st.jobs.findIndex((j) => j.jobId === ev.jobId);
      const job = reduceJob(at >= 0 ? st.jobs[at] : null, ev);
      if (at >= 0) st.jobs.splice(at, 1);
      st.jobs.push(job);
      // Finished jobs leave first when the list is full.
      while (st.jobs.length > MAX_JOBS) {
        const drop = st.jobs.findIndex((j) => !LIVE.has(j.state));
        st.jobs.splice(drop >= 0 ? drop : 0, 1);
      }
      st.events.push(ev);
      const next = { jobs: st.jobs, events: st.events.slice(-MAX_EVENTS) };
      await chrome.storage.session.set({ [JOBS]: next.jobs, [EVENTS]: next.events });
      post(next);
      await paint(next.jobs);
      if (job.state === 'done') {
        // The tick leaves after a minute (the watchdog alarm repaints too, should the worker sleep first).
        const timer = setTimeout(() => refresh().catch(() => undefined), DONE_BADGE_MS + 1000);
        if (timer && timer.unref) timer.unref();
      }
      return ev;
    });
  }

  /** Like emit, but silent when the job already shows this very line (a paused job ticks every minute). */
  async function emitIfNew(raw) {
    const cur = (await read()).jobs.find((j) => j.jobId === raw.jobId);
    if (cur && cur.code === raw.code && cur.state === (raw.state || 'running') && cur.text === String(raw.text || '')) return null;
    return emit(raw);
  }

  const snapshot = () => read();
  const job = async (jobId) => (await read()).jobs.find((j) => j.jobId === jobId) || null;

  async function refresh() {
    const st = await read();
    await paint(st.jobs);
    return st;
  }

  /** The panel opened (or asked again): the "done" tick has been seen. */
  async function onPanelOpen() {
    panelSeenAt = Date.now();
    const st = await refresh();
    post(st);
    return st;
  }

  /** A mark that is not a job: a Buy approval or a held step waits for the person. */
  function setAttention(key, on) {
    return serial(async () => {
      const s = await chrome.storage.session.get(ATTENTION);
      const marks = { ...(s[ATTENTION] && typeof s[ATTENTION] === 'object' ? s[ATTENTION] : {}) };
      const now = Date.now();
      for (const [k, at] of Object.entries(marks)) if (now - Number(at) >= ATTENTION_MS) delete marks[k];
      if (on) marks[String(key)] = now;
      else delete marks[String(key)];
      await chrome.storage.session.set({ [ATTENTION]: marks });
      await refresh().catch(() => undefined);
    });
  }

  /** Every minute: a list job whose page stopped answering asks for the person. */
  async function watchdog(now = Date.now()) {
    const st = await read();
    for (const j of st.jobs) {
      if (!stalled(j, now)) continue;
      await emit({
        jobId: j.jobId,
        kind: j.kind,
        tabId: j.tabId,
        code: 'job.stalled',
        level: 'warn',
        state: 'needs_you',
        text: 'The page stopped answering. Press Resume to go on, or Stop.',
        vars: {},
        progress: j.progress,
        controls: ['resume', 'stop'],
        meta: j.meta,
      });
    }
    await refresh();
  }

  /** A closed tab ends its jobs. */
  async function onTabClosed(tabId) {
    const st = await read();
    for (const j of st.jobs) {
      if (j.tabId !== tabId || !LIVE.has(j.state) || j.kind === 'lookup') continue;
      await emit({ jobId: j.jobId, kind: j.kind, tabId, code: 'job.tab_closed', level: 'warn', state: 'stopped', text: 'The tab was closed, so this stopped.', progress: j.progress, meta: j.meta });
    }
    paintedTabs.delete(tabId);
  }

  // ── Phone lookup: one line for every tick, also the ticks that skip ──
  const hhmm = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));

  /** The event for one VentaiqLookup.tick() outcome (pure): null when there is nothing to say. */
  function lookupEvent(lookupJob, res, now = Date.now()) {
    if (!lookupJob || !lookupJob.jobId || !res) return null;
    const total = Number(lookupJob.total ?? lookupJob.totalCount ?? lookupJob.rows ?? 0) || null;
    const done = Number(lookupJob.done ?? lookupJob.doneCount ?? 0);
    const found = Number(lookupJob.found ?? lookupJob.foundCount ?? 0);
    // VentaIQ's pull answers only the job's id, state and counts: the total and the data set key the
    // panel set when the lookup started must not be wiped by a tick that does not know them.
    const base = {
      jobId: `lookup:${lookupJob.jobId}`,
      kind: 'lookup',
      progress: { done, found, ...(total ? { total } : {}) },
      meta: { lookupJobId: lookupJob.jobId, ...(lookupJob.datasetKey ? { datasetKey: String(lookupJob.datasetKey) } : {}) },
      controls: ['pause', 'stop'],
    };
    const name = str(res.query, 60).replace(/\s+phone$/i, '');
    if (res.skipped === 'busy' || res.skipped === 'no_job') return null;
    if (res.skipped === 'quiet_hours') {
      const at = res.until ? hhmm(res.until) : '08:00';
      return { ...base, code: 'lookup.quiet_hours', state: 'waiting', text: `Paused for the night, starts again at ${at}`, vars: { time: at }, progress: { ...base.progress, waitUntil: res.until || null } };
    }
    if (res.skipped === 'daily_cap') return { ...base, code: 'lookup.daily_cap', state: 'waiting', level: 'warn', text: `${res.count || ''} searches done today, continues tomorrow`.trim(), vars: { count: res.count || 0 }, progress: { ...base.progress, waitUntil: res.until || null } };
    if (res.skipped === 'wait' || res.skipped === 'server_wait') {
      const seconds = res.until ? Math.max(1, Math.round((res.until - now) / 1000)) : 60;
      return { ...base, code: 'lookup.waiting', state: 'waiting', text: `Next search in ${seconds} s`, vars: { seconds }, progress: { ...base.progress, waitUntil: res.until || null } };
    }
    if (res.skipped === 'paused') return { ...base, code: 'lookup.paused', state: 'paused', text: 'Phone lookup is paused', vars: {}, controls: ['resume', 'stop'] };
    if (res.skipped === 'done') return { ...base, code: 'lookup.done', state: 'done', level: 'ok', text: total ? `Found ${found} of ${total} phone numbers` : `Found ${found} phone numbers`, vars: { found, total: total || done }, controls: [] };
    if (res.skipped) return null;
    const row = done + 1;
    const p = { ...base.progress, done: row, waitUntil: res.nextAt || null };
    if (res.done === 'found') return { ...base, code: 'lookup.found', state: 'waiting', level: 'ok', text: `${name}: ${res.phone || 'found'}`, vars: { name, phone: res.phone || '', row, total }, progress: { ...p, found: found + 1 } };
    if (res.done === 'challenge') return { ...base, code: 'lookup.challenge', state: 'needs_you', level: 'warn', text: `${res.source || 'The site'} asks for a check: open the tab, finish it, press Resume`, vars: { source: res.source || '' }, controls: ['resume', 'stop'] };
    if (res.done === 'no_source') return { ...base, code: 'lookup.no_permission', state: 'waiting', level: 'warn', text: `Allow ${res.source || 'the search sites'} to search there`, vars: { source: res.source || '' }, progress: p };
    if (res.done === 'not_found') return { ...base, code: 'lookup.not_found', state: 'waiting', text: `${name}: no number found`, vars: { name, row, total }, progress: p };
    return null;
  }

  /** lookupEvent with what the job's own line already knows (the total, the data set key). */
  async function lookupEventFor(lookupJob, res, now = Date.now()) {
    if (!lookupJob || !lookupJob.jobId) return null;
    const cur = await job(`lookup:${lookupJob.jobId}`).catch(() => null);
    const known = {
      total: lookupJob.total ?? lookupJob.totalCount ?? lookupJob.rows ?? (cur && cur.progress && cur.progress.total) ?? undefined,
      datasetKey: lookupJob.datasetKey || (cur && cur.meta && cur.meta.datasetKey) || '',
    };
    return lookupEvent({ ...lookupJob, ...known }, res, now);
  }

  return { emit, emitIfNew, snapshot, job, refresh, onPanelOpen, setAttention, watchdog, onTabClosed, lookupEvent, lookupEventFor, _test: { normalize, reduceJob, stalled, badgeOf, badges } };
})();
