// VentaIQ Capture 1.9.0 — the agent panel (docs/extension/agent-panel-v2.md).
// The toolbar button opens this panel on the right of any website. It is a chat: the agent says what
// it sees on the page, one-tap chips do everything the extension can do, a form card appears in the
// chat when the agent needs something (typing the answer works too), and every job shows what it is
// doing right now (the running strip and the activity lines), so nothing is silent.
//
// Rules kept from the 1.8.0 helper panel: every button that changes something needs a real click
// (event.isTrusted); confirm and hold buttons stay off for 600 ms after a card appears or changes;
// the open port 'viq-panel' is what makes this browser "attended" for browser hands. An action marked
// "confirm" in agent/actions.js always shows its confirm card first, whatever the chat AI answered.
// Screen text comes from i18n/panel.json (English, Hinglish, Hindi through the language switch).

const { $, h, t, send, must, trusted, toast } = VP;
const LIVE = new Set(['running', 'waiting', 'paused', 'needs_you']);
const SOCIAL_TAB = /^https:\/\/(www\.instagram\.com|www\.facebook\.com|web\.facebook\.com)\//;
const LI_TAB = /^https:\/\/www\.linkedin\.com\//;

let S = null; // browser hands state (VentaiqBridge.state)
let ST = null; // capture status: connected, limits, pages today
let WHO = null; // { role, organizationName, userName } of this sign-in (VentaIQ's answer; null with an older server)
let page = null; // what the active tab shows (VentaiqPageContext.read)
let currentTab = null;
let ACT = { jobs: [], events: [] };
let approvals = [];
let port = null;
let awaitingGoal = false;
let lastDataset = null; // { key, rows, withoutPhone, columns, suggest }
let lastAiRead = null; // { url, host, vendor, offering }
let autopilot = null;
const sessionChecks = new Map();
const drawn = new Map(); // thread item id → { node, signature }
let statusAt = 0;

const connected = () => !!(ST && ST.connected);
const attended = () => !!(S && S.attended && S.attended.endsAt > Date.now());
// The role: from browser hands when this browser is paired, else from VentaIQ's "who am I". Unknown
// (an older server) is not refused here; VentaIQ checks the role on every save.
const myRole = () => (S && S.role) || (WHO && WHO.role) || null;
const isManager = () => VentaiqActions.roleAllows('recipe.teach', myRole());
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url || '');
  }
};
const appUrl = (path) => `${(ST && ST.appBase) || 'https://app.ventaiq.ai'}${path}`;
const say = (keyOrText, vars, extra) => VP.thread.agent(keyOrText, vars, extra);

// ───────── text ─────────
function translateStatic() {
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.getAttribute('data-t'));
  $('input').placeholder = t('extPanel.chat.placeholder', {}, 'Tell me what to do on this page');
  $('gear').title = t('extPanel.settings.title');
}

// ───────── the tab the person is looking at ─────────
async function readCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (!tab) return (currentTab = null);
  let origin = '';
  try {
    origin = tab.url ? new URL(tab.url).origin : '';
  } catch {
    origin = '';
  }
  currentTab = { id: tab.id, windowId: tab.windowId, url: tab.url || '', origin };
  return currentTab;
}

let pageTimer = null;
function refreshPageSoon() {
  clearTimeout(pageTimer);
  pageTimer = setTimeout(() => refreshPage().catch(() => undefined), 250);
}

async function refreshPage() {
  await readCurrentTab();
  if (!currentTab) {
    page = null;
  } else {
    const r = await send({ type: 'pageContext', tabId: currentTab.id });
    page = r.ok ? r.data : null;
  }
  if (page && page.siteType === 'indiamart_buyleads') {
    const a = await send({ type: 'autopilotStatus' });
    autopilot = a.ok ? a.data : null;
  }
  renderContext();
  VP.renderChips(page, chatState());
  announcePage();
  if (S) renderHands(S);
}
chrome.tabs.onActivated.addListener(refreshPageSoon);
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.url || info.status === 'complete') refreshPageSoon();
});

/** One quiet line when the person lands on a new kind of page, so the agent "sees" it with them. */
function announcePage() {
  if (!page || !connected() || !page.host || page.siteType === 'generic' || page.siteType === 'blocked') return;
  const key = `${page.host}|${page.siteType}|${page.recipe ? page.recipe.key : ''}`;
  if (VP.thread.last((x) => x.type === 'note' && x.pageKey) && VP.thread.last((x) => x.type === 'note' && x.pageKey).pageKey === key) return;
  const vars = { host: page.host, rows: page.rowsHere || page.tableRows || 0, label: (page.recipe && page.recipe.label) || '' };
  const kind = page.siteType === 'list' && !(page.recipe && page.recipe.hasList) ? 'list_untaught' : page.siteType;
  VP.thread.add({ type: 'note', pageKey: key, textKey: `extPanel.see.${kind}`, vars, fallback: page.host });
}

// ───────── header and context bar ─────────
function renderHeader() {
  const dot = $('dot');
  dot.className = `dot ${!connected() ? 'off' : !S || !S.device ? 'ready' : S.socket === 'ready' ? 'ready' : S.socket === 'off' ? 'off' : 'connecting'}`;
  const me = (S && S.me) || {};
  // Which VentaIQ account this panel saves into: organization · person, else the server it is connected to.
  const server = ST ? t('extPanel.settings.connectedTo', { server: hostOf(ST.apiBase) }, `Connected to ${hostOf(ST.apiBase)}`) : '';
  const names = [(WHO && WHO.organizationName) || me.orgName, (WHO && WHO.userName) || me.userName].filter(Boolean).join(' · ');
  $('who').textContent = connected() ? names || server : t('extPanel.conn.notConnected', {}, 'Not connected');
  $('who').title = connected() ? [names, server].filter(Boolean).join(' · ') : '';
  const today = $('today');
  today.hidden = !connected();
  if (ST) {
    today.textContent = t('extPanel.header.today', { today: ST.today, limit: ST.dailyLimit }, `${ST.today} / ${ST.dailyLimit}`);
    today.title = t('extPanel.header.todayHelp', { today: ST.today, limit: ST.dailyLimit }, 'Pages read today');
  }
  $('lang').value = VP.lang;
}

function pagerText(p) {
  if (!p || p.kind === 'none') return t('extPanel.ctx.pagerNone', {}, 'no next page found');
  if (p.kind === 'last_page') return t('extPanel.ctx.pagerLast', {}, 'last page');
  if (p.kind === 'numbered' || p.kind === 'postback') return t('extPanel.ctx.pagerNumbers', { current: p.current || 1, last: p.last || '…' }, `page ${p.current || 1}`);
  return t('extPanel.ctx.pagerNext', { label: p.label || 'Next' }, 'has a Next button');
}

function renderContext() {
  const box = $('context');
  box.replaceChildren();
  if (!page || !page.host) return;
  const type = page.siteType === 'list' && !(page.recipe && page.recipe.hasList) ? 'list_untaught' : page.siteType;
  const top = h(
    'div',
    { class: 'ctx-top' },
    /^(https?:|data:image\/)/.test(page.favicon || '') ? h('img', { src: page.favicon, alt: '' }) : null,
    h('span', { class: 'ctx-host', text: page.host }),
    h('span', { class: 'tag', text: t(`extPanel.type.${type}`, {}, type) }),
    page.recipe ? h('span', { class: 'muted', text: page.recipe.label }) : null,
  );
  let line = '';
  let button = null;
  if (page.siteType === 'blocked') line = page.blocked || t('extPanel.session.never', { host: page.host });
  else if (!connected()) line = t('extPanel.ctx.connectFirst', {}, 'Connect to VentaIQ to use this page.');
  else if (!page.allowed && (page.recipe || page.canSee === false) && /^https:/.test(page.origin || '') && !['stonecontact', 'indiamart_buyleads', 'linkedin', 'social', 'ventaiq_app'].includes(page.siteType)) {
    // Not allowed in Chrome yet: the panel cannot count rows, teach or read here until the person says OK.
    line = t('extPanel.ctx.needsOk', {}, 'This site needs your OK');
    button = h('button', { text: t('extPanel.allow.button'), onclick: trusted(() => allowSite(page.origin)) });
  } else if (page.siteType === 'list') line = `${t('extPanel.ctx.rows', { rows: page.rowsHere || page.tableRows || 0 }, `${page.rowsHere} rows here`)} · ${pagerText(page.pager)}`;
  else if (page.siteType === 'indiamart_buyleads' && autopilot && autopilot.autopilot) {
    const ap = autopilot.autopilot;
    line = autopilot.autopilotNote || (ap.paused ? t('extPanel.ctx.autopilotPaused', { reason: ap.pauseReason || '' }, 'Autopilot paused') : t('extPanel.ctx.autopilotLevel', { level: ap.level }));
    if (!ap.paused && ap.withinHours === false) line += ` · ${t('extPanel.ctx.outsideHours', {}, 'outside buying hours')}`;
  } else line = t(`extPanel.ctx.${type}`, {}, '');
  box.append(top);
  if (line || button) box.append(h('div', { class: 'ctx-line' }, h('span', { class: page.siteType === 'blocked' ? 'muted bad' : 'muted', text: line }), button));
}

/** Chrome's own question for a site; must run inside the click. */
async function allowSite(origin) {
  if (VentaiqSiteRules.ruleFor(origin).rule === 'never') throw new Error(t('extPanel.session.never', { host: origin }));
  const ok = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!ok) throw new Error(t('extPanel.session.notAllowed', { origin }));
  await send({ type: 'sourcesRefresh' });
  await refreshPage();
}

// ───────── the thread ─────────
function threadCtx() {
  return { jobs: ACT.jobs, events: ACT.events };
}

function renderThread() {
  const box = $('thread');
  const scroller = $('scroll');
  const stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const items = VP.thread.items();
  const ctx = threadCtx();
  const keep = new Set();
  let prev = null;
  for (const it of items) {
    keep.add(it.id);
    const signature = VP.itemSignature(it, ctx);
    let entry = drawn.get(it.id);
    if (!entry || entry.signature !== signature) {
      const node = VP.renderItem(it, ctx);
      if (entry && entry.node.isConnected) entry.node.replaceWith(node);
      entry = { node, signature };
      drawn.set(it.id, entry);
    }
    if (!entry.node.isConnected || entry.node.previousSibling !== prev) {
      if (prev) prev.after(entry.node);
      else box.prepend(entry.node);
    }
    prev = entry.node;
  }
  for (const [id, entry] of drawn) {
    if (!keep.has(id)) {
      entry.node.remove();
      drawn.delete(id);
      VP.disarm(id);
    }
  }
  if (stick) scroller.scrollTop = scroller.scrollHeight;
}
VP.thread.onChange(renderThread);

function thinking(on) {
  $('thinking').hidden = !on;
  if (on) $('scroll').scrollTop = $('scroll').scrollHeight;
}

// ───────── activity: the running strip and what happens when a job ends ─────────
const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};

function jobLine(job) {
  let text = VP.actText(job);
  const p = job.progress || {};
  if (job.state === 'waiting' && p.waitUntil && p.waitUntil > Date.now() && (job.code === 'list.waiting' || job.code === 'lookup.waiting' || job.code === 'buylead.gap')) {
    const key = job.code === 'lookup.waiting' ? 'extPanel.act.lookup.waiting' : job.code === 'buylead.gap' ? 'extPanel.act.buylead.gap' : 'extPanel.act.list.waiting';
    text = t(key, { seconds: Math.ceil((p.waitUntil - Date.now()) / 1000) }, text);
  }
  if (job.kind === 'lookup' && (p.done || p.found)) text = `${t('extPanel.run.phones', { done: p.done || 0, total: p.total || '…', found: p.found || 0 }, `Phones: ${p.done || 0} done, ${p.found || 0} found`)} · ${text}`;
  return text;
}

// The strip is drawn again only when a job's state or buttons change; every second only its text
// moves (a button that is replaced under the pointer would swallow the click).
const strip = new Map(); // jobId → { node, text, meta, bar, signature }
function renderRunning() {
  const box = $('running');
  const jobs = ACT.jobs.filter((j) => LIVE.has(j.state));
  const keep = new Set();
  for (const job of jobs) {
    keep.add(job.jobId);
    const controls = job.controls && job.controls.length ? job.controls : job.state === 'paused' || job.state === 'needs_you' ? ['resume', 'stop'] : ['stop'];
    const signature = JSON.stringify([VP.lang, job.state, controls]);
    let entry = strip.get(job.jobId);
    if (!entry || entry.signature !== signature) {
      const btn = (control, cls) =>
        h('button', {
          class: cls,
          text: t(`extPanel.run.${control}`, {}, control),
          onclick: trusted(() => (job.kind === 'lookup' && control === 'stop' ? doAction('lookup.cancel', { jobId: lookupIdOf(job.jobId) }) : jobControl(job.jobId, control))),
        });
      const text = h('span', { class: 'job-text' });
      const meta = h('div', { class: 'muted' });
      const bar = h('div');
      const node = h(
        'div',
        { class: `job ${job.state}` },
        h('div', { class: 'job-top' }, text, h('span', { class: 'job-btns' }, controls.includes('resume') ? btn('resume', '') : null, controls.includes('pause') ? btn('pause', 'secondary') : null, controls.includes('stop') ? btn('stop', 'danger') : null)),
        meta,
        bar,
      );
      if (entry) entry.node.replaceWith(node);
      else box.appendChild(node);
      entry = { node, text, meta, bar, signature };
      strip.set(job.jobId, entry);
    }
    const line = jobLine(job);
    if (entry.text.textContent !== line) {
      entry.text.textContent = line;
      entry.text.title = line;
    }
    const time = clock(Date.now() - (job.startedAt || job.updatedAt));
    entry.meta.textContent = `${t(`extPanel.kind.${job.kind}`, {}, job.kind)} · ${t('extPanel.run.elapsed', { time }, time)}`;
    const pb = VP.progressBar(job);
    entry.bar.replaceChildren(...(pb ? [pb] : []));
  }
  for (const [id, entry] of strip) {
    if (!keep.has(id)) {
      entry.node.remove();
      strip.delete(id);
    }
  }
}

async function jobControl(jobId, action, morePages) {
  // Resuming a phone lookup needs the search sites allowed in Chrome (asked inside this click).
  const job = ACT.jobs.find((j) => j.jobId === jobId);
  if (job && job.kind === 'lookup' && action === 'resume') {
    const ok = await chrome.permissions.request({ origins: VentaiqLookup.permissionOrigins(S && S.lookup && S.lookup.sources) });
    if (!ok) throw new Error(t('extPanel.lookup.needSites'));
  }
  return must({ type: 'jobControl', jobId, action, ...(morePages ? { morePages } : {}) });
}

/** VentaIQ's id of a phone lookup from whatever names it: an activity id ("lookup:<id>"), the id itself, or nothing (this browser's lookup). */
function lookupIdOf(jobId) {
  const raw = String(jobId || '');
  const job = raw ? ACT.jobs.find((j) => j.jobId === raw || j.jobId === `lookup:${raw}`) : null;
  if (job && job.kind === 'lookup') return (job.meta && job.meta.lookupJobId) || job.jobId.replace(/^lookup:/, '');
  if (raw) return raw.replace(/^lookup:/, '');
  if (S && S.lookup && S.lookup.jobId) return S.lookup.jobId;
  const live = [...ACT.jobs].reverse().find((j) => j.kind === 'lookup' && LIVE.has(j.state));
  return live ? (live.meta && live.meta.lookupJobId) || live.jobId.replace(/^lookup:/, '') : '';
}

function onActivity(snapshot) {
  ACT = { jobs: snapshot.jobs || [], events: snapshot.events || [] };
  for (const job of ACT.jobs) {
    let item = VP.thread.find((x) => x.type === 'activity' && x.jobId === job.jobId);
    // A job the panel has not shown yet gets its own live line (jobs older than the thread are skipped).
    if (!item) {
      if (Date.now() - (job.updatedAt || 0) > 10 * 60_000 && !LIVE.has(job.state)) continue;
      item = VP.thread.add({ type: 'activity', jobId: job.jobId, kind: job.kind });
    }
    if (!LIVE.has(job.state) && job.endedAt && item.endedAt !== job.endedAt) afterJob(job, item).catch(() => undefined);
    if (job.state === 'needs_you' && item.needsAt !== job.updatedAt) {
      // A phone lookup is ended with its own action (a confirm card), never with the plain job stop.
      const stop = job.kind === 'lookup' ? { labelKey: 'extPanel.run.stop', action: 'lookup.cancel', params: { jobId: lookupIdOf(job.jobId) } } : { labelKey: 'extPanel.run.stop', action: 'job.stop', params: { jobId: job.jobId } };
      VP.thread.update(item.id, { needsAt: job.updatedAt, chips: [{ labelKey: 'extPanel.run.resume', action: 'job.resume', params: { jobId: job.jobId }, primary: true }, stop] });
    }
  }
  renderThread();
  renderRunning();
  // "Pages read today" moves while a job runs.
  if (ST && Date.now() - statusAt > 5000) {
    statusAt = Date.now();
    loadStatus().then(renderHeader).catch(() => undefined);
  }
}

/** What the agent offers when a job ends (docs §5 table, §6). */
async function afterJob(job, item) {
  const chips = [];
  const reason = job.vars && job.vars.reason;
  const key = (job.meta && job.meta.key) || (page && page.recipe && page.recipe.key) || '';
  if (job.kind === 'list' && job.code === 'list.ended') {
    if (reason === 'page_limit') chips.push({ labelKey: 'extPanel.chip.readMore', vars: { pages: 50 }, action: 'job.resume', params: { jobId: job.jobId, morePages: 50 }, primary: true });
    if (reason === 'no_next_control' && isManager()) chips.push({ ...VP.chip('recipe.teach.list'), labelKey: 'extPanel.chip.teachPaging', primary: true });
    if (reason === 'daily_limit') chips.push(VP.chip('settings.open'));
    if (reason === 'not_connected') chips.push({ ...VP.chip('connect'), primary: true });
    if (reason === 'bot_check' || reason === 'next_not_loaded' || reason === 'paused') chips.push({ labelKey: 'extPanel.run.resume', action: 'job.resume', params: { jobId: job.jobId }, primary: true });
    if (key && (job.level === 'ok' || (job.vars && job.vars.added > 0) || (job.vars && job.vars.total > 0))) chips.push({ ...VP.chip('dataset.show'), datasetKey: key });
  }
  if (job.kind === 'lookup' && job.code === 'lookup.done') {
    // The data set of this lookup: from the job's own line; for a lookup started elsewhere, from VentaIQ's job list.
    let datasetKey = (job.meta && job.meta.datasetKey) || '';
    if (!datasetKey) {
      const res = await send({ type: 'lookupStatus' });
      const list = res.ok && res.data ? res.data.items || res.data.jobs || (Array.isArray(res.data) ? res.data : []) : [];
      const mine = list.find((x) => (x.jobId || x.id) === lookupIdOf(job.jobId));
      datasetKey = (mine && (mine.datasetKey || mine.dataset)) || '';
    }
    if (datasetKey && isManager()) chips.push({ ...VP.chip('dataset.leads'), datasetKey, primary: true });
  }
  VP.thread.update(item.id, { endedAt: job.endedAt, chips });
  // After a list is read: do the rows have phone numbers? If not, offer the lookup.
  if (job.kind === 'list' && job.code === 'list.ended' && key && ['last_page', 'page_limit', 'stopped', 'paused', 'no_next_control'].includes(reason)) {
    const ds = await loadDataset(key).catch(() => null);
    if (!ds) return;
    if (ds.withoutPhone > 0) {
      say('extPanel.chat.noPhones', { rows: ds.withoutPhone }, { chips: [{ ...VP.chip('lookup.find', { rows: ds.withoutPhone }), labelKey: 'extPanel.chip.lookup.findRows', datasetKey: key, primary: true }] });
    } else if (ds.withPhone > 0) {
      say('extPanel.chat.havePhones', { rows: ds.withPhone }, { chips: [{ ...VP.chip('dataset.leads'), labelKey: 'extPanel.chip.dataset.leadsRows', vars: { rows: ds.withPhone }, datasetKey: key, primary: true }] });
    }
  }
}

// ───────── data sets, phone lookup, leads ─────────
const NAME_RE = /name|company|contractor|firm|supplier/i;
const CITY_RE = /city|town|district|place/i;
const PHONE_RE = /phone|mobile|contact|tel/i;

async function loadDataset(key, limit = 1) {
  const d = await must({ type: 'datasetGet', key, limit });
  const columns = Array.isArray(d.columns) ? d.columns.map((c) => (typeof c === 'string' ? c : c && c.name)).filter(Boolean) : Object.keys((d.rows && d.rows[0]) || {}).filter((c) => !c.startsWith('_'));
  const own = columns.filter((c) => !/^phone_(source|source_url|checked_at|lookup)$/.test(c));
  // VentaIQ answers the counts and its column guesses; an older server leaves them out.
  const suggest = d.suggest || { nameColumn: own.find((c) => NAME_RE.test(c)) || null, cityColumn: own.find((c) => CITY_RE.test(c)) || null, phoneColumn: own.find((c) => PHONE_RE.test(c)) || null };
  const stats = d.phoneStats || null;
  lastDataset = {
    key: d.key || key,
    label: d.label || key,
    rows: Number(stats ? stats.rows : d.total) || 0,
    withoutPhone: stats ? Number(stats.withoutPhone) || 0 : 0,
    withPhone: stats ? Number(stats.withPhone) || 0 : 0,
    known: !!stats,
    columns: own,
    suggest,
    sample: d.rows || [],
  };
  return lastDataset;
}

/** The data set, or null after saying why there is none (nothing captured from this page yet). */
async function datasetOrSay(key, limit) {
  try {
    return await loadDataset(key, limit);
  } catch (err) {
    if (!/not found/i.test(String(err && err.message))) throw err;
    const chips = page && page.siteType === 'list' && page.recipe && page.recipe.hasList ? [{ ...VP.chip('list.capture', { rows: page.rowsHere || 0 }), labelKey: page.rowsHere ? 'extPanel.chip.list.capture' : 'extPanel.chip.list.captureNoCount', primary: true }] : [];
    say('extPanel.chat.noDataset', {}, { chips });
    return null;
  }
}

const datasetKeyFor = (c) => (c && c.datasetKey) || (page && page.recipe && page.recipe.key) || (lastDataset && lastDataset.key) || '';

/** A local estimate of a phone lookup (the same sum as estimateLookup in the backend), shown before the job is made. */
function lookupEstimate(rows) {
  const lk = (S && S.settings && S.settings.lookup) || {};
  const gap = Number(lk.minGapSec) || 75;
  const cap = Math.max(10, Math.min(300, Number(lk.perDay) || 150));
  const perRow = Math.max(60, Math.ceil((gap + 22) / 60) * 60);
  const q = lk.quietHours || {};
  const mins = (s, d) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    return m ? (Number(m[1]) % 24) * 60 + Number(m[2]) : d;
  };
  const from = mins(q.from, 21 * 60);
  const to = mins(q.to, 8 * 60);
  const quiet = from === to ? 0 : (to - from + 1440) % 1440;
  const perDay = Math.max(1, Math.min(cap, Math.floor(((1440 - quiet) * 60) / perRow)));
  const days = rows ? Math.ceil(rows / perDay) : 0;
  const minutes = rows <= perDay ? Math.ceil((rows * perRow) / 60) : null;
  return { rows, perHour: Math.round(3600 / perRow), perDay, days, minutes, from: q.from || '21:00', to: q.to || '08:00', quietNow: VentaiqLookup.inQuietHours(new Date(), q) };
}

const duration = (minutes) => (minutes < 90 ? t('extPanel.time.minutes', { n: minutes }, `${minutes} min`) : t('extPanel.time.hours', { n: Math.round(minutes / 6) / 10 }, `${Math.round(minutes / 6) / 10} hours`));

const FLOWS = {
  settings: () => openSheet(),
  open: (c) => chrome.tabs.create({ url: appUrl(c.path || '/dashboard/web-capture') }),
  hands: () => {
    if (!S || !S.device) return doAction('device.pair', {});
    awaitingGoal = true;
    say('extPanel.chat.askGoal');
    $('input').focus();
    return null;
  },
  /** "Show data set": the first rows and the counts. */
  dataset: async (c) => {
    const key = datasetKeyFor(c);
    if (!key) return say('extPanel.chat.noDataset');
    return doAction('dataset.show', { key });
  },
  /** "Find phone numbers": what is needed first, then a form when the name column is unclear, then the confirm card. */
  lookup: async (c) => {
    const key = datasetKeyFor(c);
    if (!key) return say('extPanel.chat.noDataset');
    if (S && S.off) return say('extPanel.chat.handsOff', {}, { tone: 'warn' });
    if (S && S.device && S.lookupEnabled === false) return say('extPanel.chat.lookupOff', {}, { tone: 'warn' });
    if (!S || !S.device) {
      say('extPanel.chat.needsDevice');
      return doAction('device.pair', {});
    }
    const ds = await datasetOrSay(key);
    if (!ds) return null;
    if (ds.known && !ds.withoutPhone) return say('extPanel.chat.allHavePhones', { rows: ds.rows });
    const names = ds.columns.filter((x) => NAME_RE.test(x));
    if (!ds.suggest.nameColumn || names.length > 1) {
      const options = ds.columns.map((x) => ({ value: x, label: x }));
      return VP.thread.add({
        type: 'form',
        textKey: 'extPanel.chat.whichColumn',
        form: {
          id: `f_${Date.now().toString(36)}`,
          action: 'lookup.start',
          titleKey: 'extPanel.action.lookup.start',
          known: { datasetKey: key },
          fields: [
            { name: 'nameColumn', type: 'select', labelKey: 'extPanel.form.lookup.start.nameColumn', required: true, options, default: ds.suggest.nameColumn || (options[0] && options[0].value) },
            { name: 'cityColumn', type: 'select', labelKey: 'extPanel.form.lookup.start.cityColumn', options, default: ds.suggest.cityColumn || '' },
            { name: 'limitRows', type: 'number', labelKey: 'extPanel.form.lookup.start.limitRows', min: 1, max: 100000 },
          ],
        },
      });
    }
    return doAction('lookup.start', { datasetKey: key, nameColumn: ds.suggest.nameColumn, ...(ds.suggest.cityColumn ? { cityColumn: ds.suggest.cityColumn } : {}) });
  },
  /** "Save as leads": the dry run first, then the confirm card with its counts. */
  leads: async (c) => {
    const key = datasetKeyFor(c);
    if (!key) return say('extPanel.chat.noDataset');
    if (!isManager()) return say('extPanel.chat.role', {}, { tone: 'warn' });
    const ds = await datasetOrSay(key);
    if (!ds) return null;
    // A lead needs a phone: without a phone column, or with no number in it yet, the lookup comes first.
    const phone = ds.suggest.phoneColumn && ds.columns.includes(ds.suggest.phoneColumn) ? ds.suggest.phoneColumn : ds.columns.includes('phone') ? 'phone' : '';
    if (!phone || (ds.known && !ds.withPhone)) {
      return say('extPanel.chat.noPhonesYet', { rows: ds.rows }, { chips: [{ ...VP.chip('lookup.find'), datasetKey: ds.key, primary: true }] });
    }
    const has = (col) => (col && ds.columns.includes(col) ? col : '');
    const name = has(ds.suggest.nameColumn);
    const city = has(ds.suggest.cityColumn);
    const mapping = { phone, ...(name ? { name, company: name } : {}), ...(city ? { city } : {}) };
    return doAction('dataset.saveAsLeads', { key: ds.key, mapping });
  },
};

// ───────── actions ─────────
/** Chrome's own question an action needs. Called first thing inside the click (Chrome asks only there). */
/** Chrome's question for the site in the active tab (teach and "read with AI" look at the page). */
const askTab = () => {
  const o = currentTab && currentTab.origin;
  if (!o || !/^https:/.test(o) || VentaiqSiteRules.ruleFor(currentTab.url).rule === 'never') return Promise.resolve(null);
  return chrome.permissions
    .request({ origins: [`${o}/*`] })
    .then((ok) => {
      if (ok && page && !page.allowed) refreshPageSoon();
      return ok;
    })
    .catch(() => false);
};

/**
 * Runs work that reads the active tab. When Chrome refuses because the site was never allowed (the
 * panel stays open across tabs, where the toolbar click's one-time access does not reach), the
 * person gets an Allow button instead of Chrome's own error text.
 */
async function withTabAccess(ctx, fn) {
  if (ctx && ctx.pre !== undefined && ctx.pre !== null) await ctx.pre;
  try {
    return await fn();
  } catch (err) {
    const o = currentTab && currentTab.origin;
    const allowed = o ? await chrome.permissions.contains({ origins: [`${o}/*`] }).catch(() => false) : true;
    if (allowed || !o || !/^https:/.test(o)) throw err;
    const host = hostOf(o);
    say('extPanel.chat.needsSite', { host }, { tone: 'warn', chips: [{ labelKey: 'extPanel.allow.button', action: 'site.allow', params: { hosts: [host] }, primary: true }] });
    return null;
  }
}

const PRE = {
  'recipe.teach': askTab,
  'page.aiRead': askTab,
  'site.allow': (p) => chrome.permissions.request({ origins: (p.hosts || []).map((x) => `https://${x}/*`) }).catch(() => false),
  'recipe.save': () => (VP.teach.current() ? VP.teach.askSites(VP.teach.current().recipe) : Promise.resolve(false)),
  'lookup.start': (p) => chrome.permissions.request({ origins: VentaiqLookup.permissionOrigins(p.sources) }).catch(() => false),
  'lookup.resume': () => chrome.permissions.request({ origins: VentaiqLookup.permissionOrigins(S && S.lookup && S.lookup.sources) }).catch(() => false),
  'hands.start': () => (currentTab && currentTab.origin && !attended() ? chrome.permissions.request({ origins: [`${currentTab.origin}/*`] }).catch(() => false) : Promise.resolve(true)),
};

/** The lines of a confirm card: what will happen, in plain words (and the counts of a dry run). */
const LINES = {
  'lookup.start': async (p) => {
    const ds = lastDataset && lastDataset.key === p.datasetKey ? lastDataset : await loadDataset(p.datasetKey).catch(() => null);
    const rows = Math.min(p.limitRows || Infinity, (ds && ds.withoutPhone) || (ds && ds.rows) || 0);
    const e = lookupEstimate(rows);
    return {
      vars: { rows },
      titleKey: rows ? 'extPanel.confirm.lookup.title' : 'extPanel.action.lookup.start',
      lines: [
        { key: 'extPanel.confirm.lookup.what' },
        e.minutes != null ? { key: 'extPanel.confirm.lookup.time', vars: { time: duration(e.minutes), rows, perHour: e.perHour, perDay: e.perDay } } : { key: 'extPanel.confirm.lookup.days', vars: { days: e.days, rows, perHour: e.perHour, perDay: e.perDay } },
        { key: e.quietNow ? 'extPanel.confirm.lookup.quietNow' : 'extPanel.confirm.lookup.quiet', vars: { from: e.from, to: e.to }, tone: e.quietNow ? 'warn' : '' },
        { key: 'extPanel.confirm.lookup.chrome' },
      ],
    };
  },
  'dataset.saveAsLeads': async (p) => {
    const dry = await must({ type: 'datasetImport', key: p.key, mapping: p.mapping, dryRun: true, ...(p.limit ? { limit: p.limit } : {}) });
    const r = dry.result || {};
    const dup = Number(r.duplicates ?? r.skipped ?? 0) || 0;
    return {
      vars: { rows: dry.toImport || 0 },
      titleKey: 'extPanel.confirm.leads.title',
      tagsField: true,
      disabled: !dry.toImport,
      lines: [
        { key: 'extPanel.confirm.leads.toImport', vars: { rows: dry.toImport || 0 }, tone: dry.toImport ? 'ok' : 'warn' },
        { key: 'extPanel.confirm.leads.withoutPhone', vars: { rows: dry.withoutPhone || 0 } },
        ...(dup ? [{ key: 'extPanel.confirm.leads.duplicates', vars: { rows: dup } }] : []),
        ...(dry.message ? [{ text: dry.message, tone: 'warn' }] : []),
        { key: 'extPanel.confirm.leads.mapping', vars: { mapping: Object.entries(p.mapping || {}).map(([k, v]) => `${k} ← ${v}`).join(', ') } },
      ],
    };
  },
  'recipe.save': async () => {
    const pr = VP.teach.current();
    return { vars: { hosts: pr ? (pr.recipe.hosts || []).join(', ') : '' }, confirmKey: 'extPanel.card.save', cancelKey: 'extPanel.card.discard', lines: [{ key: 'extPanel.confirm.recipe.what', vars: { hosts: pr ? (pr.recipe.hosts || []).join(', ') : '' } }] };
  },
  'hands.start': async (p) => ({ lines: [{ text: p.goal }, { key: 'extPanel.session.help' }] }),
  'site.allow': async (p) => ({ vars: { hosts: (p.hosts || []).join(', ') }, lines: [{ key: 'extPanel.allow.help' }] }),
  'buylead.buy': async (p) => {
    const req = approvals.find((a) => a.key === p.key);
    return { lines: [{ text: (req && req.summary) || p.key }, { key: 'extPanel.confirm.buylead.one' }] };
  },
  'buylead.buyPicks': async () => {
    const d = await must({ type: 'tabCommand', tabId: currentTab.id, command: 'buyleadsPicks' });
    const all = (d && d.picks) || [];
    // The card buys exactly the picks it lists (at most 10), and only for a few minutes.
    const picks = all.slice(0, PICKS_MAX);
    return {
      vars: { n: picks.length },
      titleKey: 'extPanel.confirm.buylead.picksTitle',
      disabled: !picks.length,
      bound: { tabId: currentTab.id, keys: picks.map((x) => x.key), at: Date.now() },
      lines: [
        ...picks.map((x) => ({ text: `• ${x.title}` })),
        ...(all.length > picks.length ? [{ key: 'extPanel.confirm.buylead.more', vars: { n: all.length - picks.length }, tone: 'warn' }] : []),
        { key: picks.length ? 'extPanel.confirm.buylead.picks' : 'extPanel.confirm.buylead.none', tone: picks.length ? '' : 'warn' },
      ],
    };
  },
};

const PICKS_MAX = 10;
const PICKS_CARD_MS = 5 * 60_000;

/** What "Not now" does besides closing the card. */
const CANCELS = {
  'recipe.save': async () => {
    await VP.teach.discard();
    say('extPanel.teach.discarded');
  },
  'buylead.buy': async (p) => {
    const req = approvals.find((a) => a.key === p.key);
    if (req) await send({ type: 'buyleadDecline', id: req.id });
  },
};

const tabId = () => {
  if (!currentTab || !currentTab.id) throw new Error(t('extPanel.session.cannotSee'));
  return currentTab.id;
};
const tabCommand = (command, args) => must({ type: 'tabCommand', tabId: tabId(), command, ...(args ? { args } : {}) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function deviceName() {
  const p = navigator.userAgentData?.platform || navigator.platform || '';
  return `Chrome${p ? ` on ${p}` : ''}`.slice(0, 80);
}

const HANDLERS = {
  connect: async () => {
    await must({ type: 'connect', apiBase: ST && ST.apiBase });
    WHO = null;
    await reloadAll();
    say('extPanel.chat.connected', {}, { tone: 'ok' });
  },
  disconnect: async () => {
    await must({ type: 'disconnect' });
    WHO = null;
    await reloadAll();
    say('extPanel.chat.disconnected');
  },
  'settings.save': async (p) => {
    const { language, tags, ...rest } = p;
    if (tags !== undefined) rest.tags = Array.isArray(tags) ? tags.join(', ') : String(tags);
    if (Object.keys(rest).length) await must({ type: 'saveSettings', ...rest });
    if (language) await setLanguage(language);
    await loadStatus();
    renderHeader();
    say('extPanel.chat.settingsSaved', {}, { tone: 'ok' });
  },
  'site.allow': async (p, ctx) => {
    if (!(await ctx.pre)) throw new Error(t('extPanel.session.notAllowed', { origin: (p.hosts || []).join(', ') }));
    await must({ type: 'sourcesRefresh' });
    await refreshPage();
    say('extPanel.chat.allowed', { hosts: (p.hosts || []).join(', ') }, { tone: 'ok' });
  },
  'recipe.teach': (p, ctx) => withTabAccess(ctx, () => VP.teach.start(p, currentTab)),
  'recipe.save': async (_p, ctx) => {
    const r = await VP.teach.save(ctx.pre);
    await refreshPage();
    say(r.allowed ? 'extPanel.teach.saved' : 'extPanel.teach.savedNeedsAllow', { hosts: r.hosts.join(', ') }, { tone: 'ok', chips: r.allowed && page && page.recipe && page.recipe.hasList ? [VP.chip('list.capture', { rows: page.rowsHere }), VP.chip('list.captureAll')] : [] });
  },
  'list.capture': async (p) => {
    await must({ type: 'listStart', tabId: tabId(), maxPages: p.maxPages });
  },
  'job.stop': (p) => {
    const job = ACT.jobs.find((j) => j.jobId === p.jobId);
    // "Stop" on a phone lookup (a chip, a typed "stop", the chat AI) ends it for good: ask first.
    if (job && job.kind === 'lookup') return doAction('lookup.cancel', { jobId: lookupIdOf(job.jobId) });
    return jobControl(p.jobId, 'stop');
  },
  'job.pause': (p) => jobControl(p.jobId, 'pause'),
  'job.resume': (p) => jobControl(p.jobId, 'resume', p.morePages),
  'page.save': async (p) => {
    const here = currentTab && currentTab.url ? currentTab.url.split('#')[0] : '';
    // A page the AI just read (no reader for this site): save what it found.
    if (lastAiRead && lastAiRead.url === here) {
      const res = await must({ type: 'import', site: lastAiRead.host, vendors: [{ ...lastAiRead.vendor, offerings: lastAiRead.offering ? [lastAiRead.offering] : [] }], importAs: p.importAs || (ST && ST.importAs) || 'vendor', aiRead: true });
      const r = (res.results && res.results[0]) || {};
      lastAiRead = null;
      return say('extPanel.chat.saved', { company: r.company || '', status: t(`extPanel.saved.${r.status}`, {}, r.status || '') }, { tone: r.status === 'created' || r.status === 'updated' ? 'ok' : 'warn' });
    }
    return tabCommand('saveHere', p.importAs ? { importAs: p.importAs } : null);
  },
  'page.saveAll': () => tabCommand('saveAllHere'),
  'page.aiRead': async (_p, ctx) => {
    const res = await withTabAccess(ctx, async () => {
      VP.send({ type: 'agentEvent', event: { jobId: `save:${tabId()}`, kind: 'save', tabId: tabId(), code: 'ai.reading', text: 'The AI is reading this page', state: 'running' } });
      try {
        return await must({ type: 'aiReadTab', tabId: tabId() });
      } finally {
        VP.send({ type: 'agentEvent', event: { jobId: `save:${tabId()}`, kind: 'save', tabId: tabId(), code: 'ai.read', text: 'The AI finished reading this page', state: 'done', level: 'ok' } });
      }
    });
    if (!res) return null;
    if (!res.found || !res.vendor) return say('extPanel.chat.aiFoundNothing', {}, { tone: 'warn' });
    lastAiRead = { url: res.url, host: res.host, vendor: res.vendor, offering: res.offering || null };
    const rows = Object.entries({ ...res.vendor, ...(res.offering ? Object.fromEntries(Object.entries(res.offering).map(([k, v]) => [`product ${k}`, v])) : {}) }).map(([field, value]) => ({ field, value }));
    return VP.thread.add({ type: 'result', result: { titleKey: 'extPanel.card.aiRead', lines: [], tables: [{ rows }] }, chips: [{ ...VP.chip('page.save'), primary: true }, VP.chip('page.saveLead')] });
  },
  'dataset.show': async (p) => {
    const ds = await datasetOrSay(p.key, 5);
    if (!ds) return null;
    const lines = [{ key: 'extPanel.card.rowsTotal', vars: { rows: ds.rows } }];
    if (ds.known) lines.push({ key: 'extPanel.card.phones', vars: { withPhone: ds.withPhone, withoutPhone: ds.withoutPhone }, tone: ds.withoutPhone ? 'warn' : 'ok' });
    const chips = [];
    if (ds.withoutPhone) chips.push({ ...VP.chip('lookup.find'), labelKey: 'extPanel.chip.lookup.findRows', vars: { rows: ds.withoutPhone }, datasetKey: ds.key, primary: true });
    if (ds.withPhone && isManager()) chips.push({ ...VP.chip('dataset.leads'), datasetKey: ds.key });
    return VP.thread.add({ type: 'result', result: { title: ds.label, lines, tables: [{ rows: ds.sample }], link: { url: appUrl('/dashboard/web-capture') } }, chips });
  },
  'lookup.start': async (p, ctx) => {
    const allowed = await ctx.pre;
    if (allowed === false) throw new Error(t('extPanel.lookup.needSites'));
    const job = await must({ type: 'lookupCreate', ...p });
    const jobId = job.jobId || job.id || (job.job && (job.job.jobId || job.job.id));
    if (!jobId) throw new Error(t('extPanel.chat.failed'));
    await must({ type: 'lookupStart', jobId });
    await send({ type: 'agentEvent', event: { jobId: `lookup:${jobId}`, kind: 'lookup', code: 'lookup.started', text: 'Phone lookup started', state: 'running', controls: ['pause', 'stop'], meta: { lookupJobId: jobId, datasetKey: p.datasetKey }, progress: { done: 0, found: 0, total: (job.estimate && job.estimate.rows) || null } } });
    const e = job.estimate;
    say(e && e.quietNow ? 'extPanel.chat.lookupQuiet' : 'extPanel.chat.lookupStarted', { rows: (e && e.rows) || '', time: e && e.resumesAt ? new Date(e.resumesAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '' }, { tone: 'ok' });
  },
  'lookup.pause': (p) => {
    const jobId = lookupIdOf(p.jobId);
    if (!jobId) return say('extPanel.lookup.none');
    return must({ type: 'panelLookup', action: 'pause', jobId });
  },
  'lookup.resume': async (p, ctx) => {
    if (ctx.pre && !(await ctx.pre)) throw new Error(t('extPanel.lookup.needSites'));
    const jobId = lookupIdOf(p.jobId);
    if (!jobId) return say('extPanel.lookup.none');
    return must({ type: 'panelLookup', action: 'resume', jobId });
  },
  'lookup.cancel': async (p) => {
    const jobId = lookupIdOf(p.jobId);
    if (!jobId) return say('extPanel.lookup.none');
    return must({ type: 'lookupCancel', jobId });
  },
  'lookup.status': async () => {
    const res = await must({ type: 'lookupStatus' });
    const jobs = (res.items || res.jobs || (Array.isArray(res) ? res : [])).slice(0, 5);
    if (!jobs.length) return say('extPanel.lookup.none');
    return VP.thread.add({
      type: 'result',
      result: {
        titleKey: 'extPanel.lookup.title',
        lines: jobs.map((j) => ({ text: `${j.datasetKey || j.dataset || ''}: ${t(`extPanel.lookup.state.${j.state || j.status}`, {}, j.state || j.status)} · ${t('extPanel.lookup.line', { state: '', done: j.done ?? j.doneCount ?? 0, found: j.found ?? j.foundCount ?? 0 }).replace(/^[\s:·]+/, '')}` })),
        link: { url: appUrl('/dashboard/browser-hands') },
      },
    });
  },
  'dataset.saveAsLeads': async (p) => {
    const res = await must({ type: 'datasetImport', key: p.key, mapping: p.mapping, ...(p.tags ? { tags: p.tags } : {}), ...(p.limit ? { limit: p.limit } : {}) });
    const r = res.result || {};
    say('extPanel.chat.leadsMade', { leads: r.created ?? r.imported ?? res.toImport ?? 0, waiting: res.withoutPhone ?? 0 }, { tone: 'ok', chips: [{ labelKey: 'extPanel.chip.openLeads', flow: 'open', path: '/dashboard/leads' }] });
  },
  'buylead.check': () => tabCommand('buyleadsRecheck'),
  'buylead.buy': async (p) => {
    const req = approvals.find((a) => a.key === p.key);
    if (req) return must({ type: 'buyleadApprove', id: req.id });
    return must({ type: 'buyleadApproveKey', tabId: tabId(), key: p.key });
  },
  // One confirm for the picks shown; each purchase still gets its own single-use approval, asked here
  // one by one at IndiaMART's pace. Closing the panel stops the run.
  'buylead.buyPicks': async (_p, ctx) => {
    const tab = tabId();
    const bound = ctx && ctx.bound;
    // Only the picks the confirm card listed, on the tab it was made for, while the card is fresh.
    if (!bound || !Array.isArray(bound.keys) || !bound.keys.length || bound.tabId !== tab || Date.now() - bound.at > PICKS_CARD_MS) {
      return say('extPanel.confirm.buylead.expired', {}, { tone: 'warn', chips: [VP.chip('buylead.buyPicks')] });
    }
    const d = await must({ type: 'tabCommand', tabId: tab, command: 'buyleadsPicks' });
    const now = new Map(((d && d.picks) || []).map((x) => [x.key, x]));
    // A pick that left the page (bought, or no longer a pick after a new check) is skipped; nothing new is added.
    const picks = bound.keys.filter((k) => now.has(k)).map((k) => now.get(k));
    if (!picks.length) return say('extPanel.confirm.buylead.expired', {}, { tone: 'warn', chips: [VP.chip('buylead.buyPicks')] });
    for (let i = 0; i < picks.length; i++) {
      await must({ type: 'buyleadApproveKey', tabId: tab, key: picks[i].key });
      // Wait for IndiaMART's answer on this card (the page reports bought / not bought), then the usual gap.
      const since = Date.now();
      let done = false;
      while (!done && Date.now() - since < 60_000) {
        await sleep(1500);
        done = ACT.events.some((e) => e.tabId === tab && e.at > since && ['buylead.bought', 'buylead.not_bought', 'buylead.paused', 'buylead.limit'].includes(e.code));
      }
      const stop = ACT.events.some((e) => e.tabId === tab && e.at > since && ['buylead.paused', 'buylead.limit'].includes(e.code));
      if (stop || !done) break;
      if (i < picks.length - 1) await sleep(20_000 + Math.random() * 15_000);
    }
  },
  'buylead.pause': async () => {
    await must({ type: 'buyleadPause' });
    say('extPanel.chat.autopilotPaused', {}, { tone: 'ok' });
  },
  'buylead.status': async () => {
    const info = page && page.siteType === 'indiamart_buyleads' ? await tabCommand('buyleadsInfo').catch(() => null) : null;
    const a = await must({ type: 'autopilotStatus' });
    const ap = a.autopilot;
    const parts = [];
    if (info && info.info) parts.push(info.info);
    if (ap) parts.push(ap.paused ? t('extPanel.ctx.autopilotPaused', { reason: ap.pauseReason || '' }) : t('extPanel.ctx.autopilotLevel', { level: ap.level }));
    if (a.autopilotNote) parts.push(a.autopilotNote);
    return parts.length ? say(parts.join(' · ')) : say('extPanel.chat.noBuyleadInfo');
  },
  'comment.start': async (p) => {
    const res = await must({ type: 'commentStart', tabId: currentTab && SOCIAL_TAB.test(currentTab.url) ? currentTab.id : undefined, ...(p.platform ? { platform: p.platform } : {}) });
    if (!res.item) say(res.message || t('extPanel.chat.nothingToComment'));
  },
  'comment.add': async (p) => {
    if (!currentTab || !SOCIAL_TAB.test(currentTab.url)) throw new Error(t('extPanel.chat.openPost'));
    const post = await tabCommand('readPost').catch(() => null);
    const d = await must({ type: 'commentAdd', url: currentTab.url, caption: post && post.caption, author: post && post.author, open: !!p.open, tabId: currentTab.id });
    if (!(p.open && d.opened)) say(d.added ? 'extPanel.chat.postAdded' : d.alreadyCommented ? 'extPanel.chat.postCommented' : 'extPanel.chat.postInQueue', {}, { tone: 'ok' });
  },
  'comment.next': async () => {
    const res = await must({ type: 'commentNext' });
    if (!res.item) say(res.message || t('extPanel.chat.nothingToComment'));
  },
  'comment.skip': async () => {
    const cur = await must({ type: 'commentCurrent' });
    if (!cur.item) return say('extPanel.chat.nothingOpen');
    await must({ type: 'commentSkip', id: cur.item.id });
    const res = await must({ type: 'commentNext' });
    if (!res.item) say(res.message || t('extPanel.chat.nothingToComment'));
    return null;
  },
  'comment.redraft': async () => {
    const cur = await must({ type: 'commentCurrent' });
    if (!cur.item) return say('extPanel.chat.nothingOpen');
    await must({ type: 'commentRedraft', id: cur.item.id });
    if (cur.tabId) chrome.tabs.sendMessage(cur.tabId, { type: 'commentRefresh' }).catch(() => undefined);
    return say('extPanel.chat.redrafted', {}, { tone: 'ok' });
  },
  'comment.stop': async () => {
    const cur = await send({ type: 'commentCurrent' });
    await must({ type: 'commentStop' });
    if (cur.ok && cur.data.tabId) chrome.tabs.sendMessage(cur.data.tabId, { type: 'commentRefresh' }).catch(() => undefined);
    say('extPanel.chat.stopped');
  },
  'linkedin.start': async () => {
    const res = await must({ type: 'liStart', tabId: currentTab && LI_TAB.test(currentTab.url) ? currentTab.id : undefined });
    if (!res.item) say(res.message || t('extPanel.chat.nobodyLeft'));
  },
  'linkedin.add': async (p) => {
    if (!currentTab || !/^https:\/\/www\.linkedin\.com\/in\/[^/?#]+/.test(currentTab.url)) throw new Error(t('extPanel.chat.openProfile'));
    const profile = (await tabCommand('readProfile').catch(() => null)) || { url: currentTab.url };
    if (!profile.name) throw new Error(t('extPanel.chat.noProfileName'));
    const d = await must({ type: 'liAdd', profile: { ...profile, url: currentTab.url }, open: !!p.open, tabId: currentTab.id });
    if (!(p.open && d.opened)) say(d.added ? 'extPanel.chat.profileAdded' : 'extPanel.chat.profileInList', {}, { tone: 'ok' });
  },
  'linkedin.next': async () => {
    const res = await must({ type: 'liNext' });
    if (!res.item) say(res.message || t('extPanel.chat.nobodyLeft'));
  },
  'linkedin.skip': async () => {
    const cur = await must({ type: 'liCurrent' });
    if (!cur.item) return say('extPanel.chat.nothingOpen');
    await must({ type: 'liSkip', id: cur.item.id });
    const res = await must({ type: 'liNext' });
    if (!res.item) say(res.message || t('extPanel.chat.nobodyLeft'));
    return null;
  },
  'linkedin.redraft': async () => {
    const cur = await must({ type: 'liCurrent' });
    if (!cur.item) return say('extPanel.chat.nothingOpen');
    await must({ type: 'liRedraft', id: cur.item.id });
    if (cur.tabId) chrome.tabs.sendMessage(cur.tabId, { type: 'liRefresh' }).catch(() => undefined);
    return say('extPanel.chat.redrafted', {}, { tone: 'ok' });
  },
  'linkedin.stop': async () => {
    const cur = await send({ type: 'liCurrent' });
    await must({ type: 'liStop' });
    if (cur.ok && cur.data.tabId) chrome.tabs.sendMessage(cur.data.tabId, { type: 'liRefresh' }).catch(() => undefined);
    say('extPanel.chat.stopped');
  },
  'device.pair': async () => {
    await must({ type: 'pair', name: deviceName() });
    say('extPanel.chat.paired', {}, { tone: 'ok' });
  },
  'device.disconnect': () => must({ type: 'deviceDisconnect' }),
  'hands.start': async (p, ctx) => {
    if (!attended()) {
      const tab = currentTab;
      if (!tab || !tab.origin) throw new Error(t('extPanel.session.cannotSee'));
      const rule = VentaiqSiteRules.ruleFor(tab.url);
      if (rule.rule === 'never') throw new Error(t('extPanel.session.never', { host: rule.host }));
      if (!(await ctx.pre)) throw new Error(t('extPanel.session.notAllowed', { origin: tab.origin }));
      await must({ type: 'panelSessionStart', tabId: tab.id, windowId: tab.windowId, origin: tab.origin });
    }
    await must({ type: 'taskStart', goal: p.goal });
  },
  'hands.stop': () => must({ type: 'panelStop' }),
  help: async () => {
    const { page: ids } = VentaiqActions.chipsFor(page, chatState());
    say('extPanel.chat.helpText', {}, { chips: ids.map((id) => VP.chip(id, { rows: (page && page.rowsHere) || 0 })) });
  },
};

const REFUSALS = { unknown: 'extPanel.chat.cannot', not_offered: 'extPanel.chat.cannot', no_handler: 'extPanel.chat.cannot', manager_only: 'extPanel.chat.role', needs_tab: 'extPanel.session.cannotSee' };

/**
 * Every request to do something ends here: a chip, a submitted form, a confirm card's Start, and an
 * answer of the chat AI. opts.confirmed is true only from the confirm card's own trusted click.
 */
async function doAction(name, params, opts = {}) {
  const ctx = {
    role: myRole(),
    offered: opts.offered,
    confirmed: opts.confirmed === true,
    fromAi: opts.fromAi === true,
    bound: opts.bound || null,
    have: { connected: connected(), tab: !!(currentTab && /^https?:/.test(currentTab.url)), device: !!(S && S.device) },
    handlers: HANDLERS,
    pre: opts.pre,
  };
  // Phone lookup and "save as leads" need the data set's own columns. A request without them (typed
  // in the chat, a chip of the AI, the fallback when the chat is down) takes the same steps as the
  // chips: prerequisites, the column form when unclear, then the confirm card with real counts.
  if (connected() && !ctx.confirmed && name === 'lookup.start' && !(params && params.datasetKey && params.nameColumn)) return FLOWS.lookup({ datasetKey: params && params.datasetKey });
  if (connected() && !ctx.confirmed && name === 'dataset.saveAsLeads' && !(params && params.key && params.mapping && params.mapping.phone)) return FLOWS.leads({ datasetKey: params && params.key });
  const plan = VentaiqActions.plan(name, params, ctx);
  if (plan.kind === 'refuse') {
    if (plan.code === 'needs_connected') return say('extPanel.notSignedIn', {}, { chips: [{ ...VP.chip('connect'), primary: true }] });
    if (plan.code === 'needs_device') {
      say('extPanel.chat.needsDevice');
      return doAction('device.pair', {});
    }
    return say(REFUSALS[plan.code] || 'extPanel.chat.cannot', {}, { tone: 'warn' });
  }
  if (plan.kind === 'form') {
    const form = plan.form;
    if (name === 'recipe.teach') await teachFormOptions(form);
    return VP.thread.add({ type: 'form', form });
  }
  if (plan.kind === 'confirm') {
    let extra = {};
    try {
      extra = LINES[name] ? await LINES[name](plan.confirm.params) : {};
    } catch (err) {
      return say(err.message || t('extPanel.chat.failed'), null, { tone: 'bad' });
    }
    // The panel's own lines, in its language. The server's English lines are shown only when the
    // panel has none for this action (they say the same thing).
    let lines = extra.lines || (VP.has(`extPanel.confirm.${name}`) ? [{ key: `extPanel.confirm.${name}` }] : []);
    if (plan.confirm.fromChat) {
      // Asked for in the chat, not by a button: say so, and show exactly what would run.
      const shown = Object.entries(plan.confirm.params || {}).map(([k, v]) => ({ text: `${t(`extPanel.form.${name}.${k}`, {}, k)}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`.slice(0, 200) }));
      lines = [{ key: 'extPanel.confirm.fromChat' }, ...shown, ...lines];
    }
    if (!lines.length) lines = (opts.serverLines || []).map((text) => ({ text }));
    if (extra.disabled) return VP.thread.add({ type: 'result', result: { titleKey: extra.titleKey || plan.confirm.titleKey, vars: extra.vars, lines } });
    return VP.thread.add({ type: 'confirm', confirm: { ...plan.confirm, ...extra, lines } });
  }
  try {
    const res = await VentaiqActions.run(name, plan.params, ctx);
    return res;
  } catch (err) {
    say(err?.message || t('extPanel.chat.failed'), null, { tone: 'bad' });
    return { kind: 'error' };
  }
}

/** The teach form: the saved list recipes as a choice for a detail page. */
async function teachFormOptions(form) {
  const f = form.fields.find((x) => x.name === 'listRecipeKey');
  if (!f) return;
  const res = await send({ type: 'sourcesStatus' });
  const options = (res.ok ? res.data : []).map((s) => ({ value: s.key, label: s.label || s.key }));
  f.type = 'select';
  f.options = options;
  if (!options.length) form.fields = form.fields.filter((x) => x !== f);
}

// What the cards and chips call (panel/cards.js, panel/chips.js).
VP.on.action = (name, params) => doAction(name, params);
VP.on.chip = async (c, _item, ev) => {
  if (ev && ev.isTrusted) VP.thread.user(VP.label(c, c.action || c.id || ''));
  if (c.flow) return FLOWS[c.flow] ? FLOWS[c.flow](c) : null;
  const params = { ...(c.params || {}) };
  if (c.form) {
    const form = VentaiqActions.formFor(c.action, params, Array.isArray(c.form) ? c.form : null);
    if (c.action === 'recipe.teach') await teachFormOptions(form);
    if (c.action === 'settings.save' && ST) for (const f of form.fields) if (ST[f.name] !== undefined && f.default === undefined) f.default = ST[f.name];
    return VP.thread.add({ type: 'form', form });
  }
  const pre = PRE[c.action] && !VentaiqActions.needsConfirm(c.action) ? PRE[c.action](params) : undefined;
  return doAction(c.action, params, { pre });
};
VP.on.formSubmit = async (it, values) => {
  VP.thread.update(it.id, { closed: 'submitted' });
  const name = it.form.action;
  const pre = PRE[name] && !VentaiqActions.needsConfirm(name) ? PRE[name](values) : undefined;
  return doAction(name, values, { pre });
};
VP.on.formCancel = (it) => VP.thread.update(it.id, { closed: 'cancelled' });
VP.on.confirm = async (it, _ev, extra = {}) => {
  const c = it.confirm;
  // Chrome's own permission question is asked first, while this click is still fresh.
  const pre = PRE[c.action] ? PRE[c.action](c.params) : undefined;
  VP.thread.update(it.id, { closed: 'confirmed' });
  return doAction(c.action, { ...c.params, ...(extra.tags && extra.tags.length ? { tags: extra.tags } : {}) }, { confirmed: true, pre, bound: c.bound });
};
VP.on.confirmCancel = async (it) => {
  VP.thread.update(it.id, { closed: 'cancelled' });
  const fn = CANCELS[it.confirm.action];
  if (fn) await fn(it.confirm.params);
};

// ───────── chat ─────────
function chatState() {
  return {
    connected: connected(),
    role: myRole(),
    devicePaired: !!(S && S.device),
    lookupEnabled: !!(S && S.lookupEnabled),
    jobs: ACT.jobs.slice(-6).map((j) => ({ jobId: j.jobId, kind: j.kind, state: j.state, summary: String(j.text || '').slice(0, 120) })),
    // The data set of this page (its columns once it was loaded), so the chat can name real columns.
    dataset: chatDataset(),
  };
}

function chatDataset() {
  const key = (page && page.recipe && page.recipe.hasList && page.recipe.key) || (lastDataset && lastDataset.key) || '';
  if (!key) return null;
  if (lastDataset && lastDataset.key === key) return { key, rows: lastDataset.rows, withoutPhone: lastDataset.known ? lastDataset.withoutPhone : null, columns: lastDataset.columns.slice(0, 30) };
  return { key };
}

function pageForChat() {
  if (!page) return null;
  // A never-touch or guide-only page: nothing about it leaves the browser, not its address or title.
  if (page.siteType === 'blocked') return { url: '', title: '', host: '', siteType: 'blocked', recipe: null, rowsHere: 0, pager: { kind: 'none', current: null, last: null }, selection: '' };
  let url = page.url || '';
  try {
    const u = new URL(url);
    url = `${u.origin}${u.pathname}`;
  } catch {
    url = '';
  }
  const p = page.pager || {};
  return {
    url,
    title: String(page.title || '').slice(0, 200),
    host: page.host,
    siteType: page.siteType,
    recipe: page.recipe ? { key: page.recipe.key, label: page.recipe.label, hasList: page.recipe.hasList, hasNext: page.recipe.hasNext, hasDetail: page.recipe.hasDetail } : null,
    rowsHere: page.rowsHere || 0,
    pager: { kind: p.kind || 'none', current: p.current ?? null, last: p.last ?? null },
    selection: String(page.selection || '').slice(0, 500),
  };
}

async function sendMessage(text) {
  const openForm = VP.thread.openForm();
  const turns = VP.thread.turns();
  VP.thread.user(text);
  if (!connected()) return say('extPanel.notSignedIn', {}, { chips: [{ ...VP.chip('connect'), primary: true }] });
  // "Help me on this page" asked what to do: this message is the goal.
  if (awaitingGoal) {
    awaitingGoal = false;
    return doAction('hands.start', { goal: text });
  }
  const state = chatState();
  const offered = VentaiqActions.offeredActions(page, state);
  thinking(true);
  const res = await send({
    type: 'chat',
    body: {
      message: text.slice(0, 1000),
      language: VP.lang,
      page: pageForChat(),
      state,
      thread: turns,
      openForm: openForm ? { id: openForm.form.id, action: openForm.form.action, fields: openForm.form.fields.map((f) => ({ name: f.name, type: f.type })) } : null,
      actions: offered,
    },
  });
  thinking(false);
  const data = res.ok ? res.data : null;
  if (!data || data.error || !data.kind) return chatFallback(text, data && data.error, res.error);
  const ans = VentaiqActions.safeAnswer(data, offered);
  const said = ans.textKey || ans.text;
  if (ans.kind === 'reply') return said || ans.chips.length ? VP.thread.add({ type: 'agent', ...(ans.textKey ? { textKey: ans.textKey, fallback: ans.text } : { text: ans.text }), chips: ans.chips }) : say('extPanel.chat.cannot');
  if (said) VP.thread.add({ type: 'agent', ...(ans.textKey ? { textKey: ans.textKey, fallback: ans.text } : { text: ans.text }) });
  if (openForm && (ans.kind === 'form' || ans.action) && (ans.kind === 'form' ? ans.form.action : ans.action.name) === openForm.form.action) VP.thread.update(openForm.id, { closed: 'submitted' });
  if (ans.kind === 'form') {
    // Phone lookup and "save as leads": the panel's own steps (real columns, real counts), not a bare form.
    if (ans.form.action === 'lookup.start' || ans.form.action === 'dataset.saveAsLeads') {
      const known = { ...(ans.form.known || {}) };
      for (const f of ans.form.fields) if (f.default !== undefined && known[f.name] === undefined) known[f.name] = f.default;
      return doAction(ans.form.action, known, { offered });
    }
    if (ans.form.action === 'recipe.teach') await teachFormOptions(ans.form);
    return VP.thread.add({ type: 'form', form: ans.form });
  }
  // An action the AI named: through doAction. It shows a confirm card when the action needs one, and
  // also when the AI (which reads the page's title and selection) asks for something that saves,
  // spends AI or changes a setting. Only the answer to a form the person opened runs like its Submit.
  const answersForm = !!openForm && openForm.form.action === ans.action.name;
  const done = await doAction(ans.action.name, ans.action.params, { offered, serverLines: ans.lines, fromAi: !answersForm });
  // Follow-ups are offered as chips; nothing runs by itself.
  if (ans.then.length && done && done.kind === 'done') {
    say('extPanel.chat.next', {}, { chips: ans.then.map((x) => ({ labelKey: `extPanel.action.${x.name}`, action: x.name, params: x.params })) });
  }
  return done;
}

/** VentaIQ's chat did not answer: the few things a message can mean without it, else the chips. */
async function chatFallback(text, error, sendError) {
  if (error && error.status === 401) {
    WHO = null;
    await reloadAll();
    return say('extPanel.signedOut', {}, { tone: 'warn', chips: [{ ...VP.chip('connect'), primary: true }] });
  }
  // Too many messages: the panel's own line (the server's is English); the buttons still work.
  if (error && error.status === 429) return say('extPanel.chat.limited', {}, { tone: 'warn', fallback: error.message || '' });
  const intent = VentaiqActions.localIntent(text, { jobs: ACT.jobs });
  if (intent && intent.flow) return FLOWS[intent.flow]({});
  if (intent && intent.name) return doAction(intent.name, intent.params);
  const chips = [];
  if (S && S.device && page && page.siteType !== 'blocked') chips.push({ labelKey: 'extPanel.chip.doOnPage', action: 'hands.start', params: { goal: text } });
  return say('extPanel.chat.unavailable', {}, { tone: 'warn', chips, fallback: sendError || '' });
}

// ───────── browser hands: approvals, holds, tasks, steps (rules unchanged from 1.8.0) ─────────
async function startSession() {
  const tab = currentTab;
  if (!tab || !tab.origin) throw new Error(t('extPanel.session.cannotSee'));
  const rule = VentaiqSiteRules.ruleFor(tab.url);
  if (rule.rule === 'never') throw new Error(t('extPanel.session.never', { host: rule.host }));
  // Chrome asks the person to allow this site (inside this click).
  const granted = await chrome.permissions.request({ origins: [`${tab.origin}/*`] });
  if (!granted) throw new Error(t('extPanel.session.notAllowed', { origin: tab.origin }));
  await must({ type: 'panelSessionStart', tabId: tab.id, windowId: tab.windowId, origin: tab.origin });
}

async function extendSession() {
  const a = S && S.attended;
  if (!a) return startSession();
  return must({ type: 'panelSessionStart', tabId: a.tabId, origin: a.origin });
}

const minutesLeft = (endsAt) => Math.max(0, Math.ceil((endsAt - Date.now()) / 60000));

function approvalCard(a) {
  const yes = h('button', { text: t('extPanel.buy.approve', {}, 'Buy'), onclick: trusted(() => must({ type: 'buyleadApprove', id: a.id }).then(loadApprovals)) });
  const no = h('button', { class: 'secondary', text: t('extPanel.card.notNow', {}, 'Not now'), onclick: trusted(() => must({ type: 'buyleadDecline', id: a.id }).then(loadApprovals)) });
  VP.armedButtons(`buy:${a.id}`, JSON.stringify([a.id, a.key, a.summary]), [yes, no]);
  return h('div', { class: 'card confirm' }, h('div', { class: 'head', text: t('extPanel.buy.title', {}, 'Buy this BuyLead?') }), h('div', { text: a.summary || a.key }), h('div', { class: 'muted', text: t('extPanel.confirm.buylead.one', {}, 'Uses one BuyLead credit on IndiaMART.') }), h('div', { class: 'row' }, yes, no));
}

function holdCard(hd, st) {
  const fp = hd.fp || (hd.args && hd.args.fp) || null;
  const shotId = hd.screenshotId || (hd.args && hd.args.screenshotId) || null;
  const shot = (shotId && st.thumbs[shotId]) || hd.screenshotUrl || null;
  const signature = JSON.stringify([hd.holdId, fp, hd.action, hd.label, hd.origin, shotId, hd.tool]);
  const sessionBox = hd.forSessionAllowed ? h('input', { type: 'checkbox', id: `fs-${hd.holdId}` }) : null;
  if (sessionBox) {
    sessionBox.checked = !!sessionChecks.get(hd.holdId);
    sessionBox.addEventListener('change', (ev) => ev.isTrusted && sessionChecks.set(hd.holdId, sessionBox.checked));
  }
  const decide = (action) =>
    trusted(async () => {
      await must({ type: 'holdDecide', holdId: hd.holdId, action, seenFp: fp, forSession: !!(sessionBox && sessionBox.checked && action === 'approve') });
      VP.disarm(hd.holdId);
      sessionChecks.delete(hd.holdId);
    });
  const approve = h('button', { text: t('extPanel.hold.approve'), onclick: decide('approve') });
  const reject = h('button', { class: 'danger', text: t('extPanel.hold.reject'), onclick: decide('reject') });
  VP.armedButtons(hd.holdId, signature, [approve, reject]);
  const left = hd.expiresAt ? Math.max(0, Math.round((Date.parse(hd.expiresAt) - Date.now()) / 60000)) : null;
  const preview = typeof hd.preview === 'string' ? hd.preview : hd.preview && (hd.preview.summary || hd.preview.text || hd.preview.title);
  return h(
    'div',
    { class: 'card hold' },
    h('div', { class: 'head', text: hd.action || preview || t('extPanel.hold.title') }),
    hd.reason && typeof hd.reason === 'string' ? h('div', { class: 'muted', text: hd.reason }) : null,
    h('div', { class: 'muted', text: t('extPanel.hold.where', { origin: hd.origin || '', label: hd.label || '' }) }),
    hd.supersedesHoldId ? h('div', { class: 'muted warn', text: t('extPanel.hold.again') }) : null,
    shot ? h('img', { class: 'shot', src: shot, alt: t('extPanel.hold.shotAlt') }) : null,
    left != null ? h('div', { class: 'muted', text: t('extPanel.hold.expires', { minutes: left }) }) : null,
    sessionBox ? h('label', { class: 'check', for: `fs-${hd.holdId}` }, sessionBox, t('extPanel.hold.forSession', { origin: hd.origin || '' })) : null,
    h('div', { class: 'row' }, approve, reject),
  );
}

/** Who asked for a task: a name when VentaIQ sends one, else the kind of asker. */
function requester(task) {
  if (task.requestedByName) return task.requestedByName;
  const key = `extPanel.task.by.${task.requestedByKind}`;
  return VP.has(key) ? t(key) : t('extPanel.task.someone');
}

const dismiss = (c) => h('button', { class: 'secondary', text: t('extPanel.dismiss'), onclick: trusted(() => must({ type: 'panelDismiss', id: c.id })) });

function localCard(c) {
  if (c.kind === 'your_turn') {
    return h(
      'div',
      { class: 'card notice' },
      h('div', { class: 'head', text: t('extPanel.yourTurn.title') }),
      h('div', { text: c.message || '' }),
      c.checklist && c.checklist.length ? h('ul', {}, c.checklist.map((x) => h('li', { text: x }))) : null,
      h(
        'div',
        { class: 'row' },
        h('button', {
          text: t('extPanel.yourTurn.continue'),
          onclick: trusted(async () => {
            // The goal goes to the AI, so it stays in English.
            await must({ type: 'taskStart', goal: 'Continue the task. The person finished their part on the page.', continueOf: c.taskId || null });
            await must({ type: 'panelDismiss', id: c.id });
          }),
        }),
        dismiss(c),
      ),
    );
  }
  if (c.kind === 'allow_site') {
    return h(
      'div',
      { class: 'card notice' },
      h('div', { class: 'head', text: t('extPanel.allow.title', { origin: c.origin }) }),
      h('div', { class: 'muted', text: t('extPanel.allow.help') }),
      h(
        'div',
        { class: 'row' },
        h('button', {
          text: t('extPanel.allow.button'),
          onclick: trusted(async () => {
            if (VentaiqSiteRules.ruleFor(c.origin).rule === 'never') throw new Error(t('extPanel.session.never', { host: c.origin }));
            const ok = await chrome.permissions.request({ origins: [`${c.origin}/*`] });
            if (ok) await must({ type: 'panelSiteAllowed', origin: c.origin });
          }),
        }),
        dismiss(c),
      ),
    );
  }
  if (c.kind === 'stopped') {
    return h('div', { class: 'card bad' }, h('div', { class: 'head', text: c.by && c.by !== 'you' ? t('extPanel.stopped.by', { name: c.by }) : t('extPanel.stopped.title') }), h('div', { class: 'row' }, dismiss(c)));
  }
  if (c.kind === 'session_end') {
    const key = `extPanel.sessionEnd.${c.reason}`;
    return h('div', { class: 'card notice' }, h('div', { class: 'head', text: VP.has(key) ? t(key) : t('extPanel.sessionEnd.other') }), h('div', { class: 'row' }, dismiss(c)));
  }
  if (c.kind === 'lookup_challenge') {
    return h(
      'div',
      { class: 'card bad' },
      h('div', { class: 'head', text: t('extPanel.lookup.challenge') }),
      h('div', { class: 'row' }, c.tabId != null ? h('button', { class: 'secondary', text: t('extPanel.lookup.openTab'), onclick: trusted(() => chrome.tabs.update(c.tabId, { active: true })) }) : null, dismiss(c)),
    );
  }
  return h('div', { class: 'card' }, h('div', { text: c.kind }), h('div', { class: 'row' }, dismiss(c)));
}

function stepText(s) {
  const key = `extPanel.step.${s.kind === 'probe' ? 'probe' : String(s.tool || '').replace(/^browser_/, '')}`;
  let line = VP.has(key) ? t(key, { label: s.label || '', origin: s.origin || '' }) : t('extPanel.step.other', { tool: s.tool || '' });
  if (!s.ok) line += ` — ${VP.has(`extPanel.err.${s.error}`) ? t(`extPanel.err.${s.error}`) : t('extPanel.err.generic')}`;
  if (s.note === 'late') line += ` (${t('extPanel.step.late')})`;
  return line;
}

function renderHands(st) {
  const box = $('hands');
  const out = [];
  // First run: one card with Connect.
  if (!connected()) {
    out.push(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'head', text: ST && ST.signedOutAt ? t('extPanel.signedOut') : t('extPanel.chat.welcome', {}, 'Connect to VentaIQ to start') }),
        h('div', { class: 'muted', text: t('extPanel.chat.welcomeHelp', {}, 'Save suppliers and leads, read lists page by page, find phone numbers and more, from this panel.') }),
        h('div', { class: 'row' }, h('button', { text: t('extPanel.signIn'), onclick: trusted(() => doAction('connect', {})) })),
      ),
    );
  }
  for (const a of approvals) out.push(approvalCard(a));
  if (st && st.device) {
    // A browser connected only for Google Flow (browser hands off) shows no "off" notice.
    if (st.off && !(FLOW && FLOW.usable)) out.push(h('div', { class: 'card notice' }, h('div', { class: 'head', text: t('extPanel.off') })));
    if (st.deviceError === 'device_auth') {
      out.push(h('div', { class: 'card bad' }, h('div', { class: 'head', text: t('extPanel.device.authFailed') }), h('div', { class: 'row' }, h('button', { text: t('extPanel.device.reconnect'), onclick: trusted(() => must({ type: 'pair', name: deviceName() })) }))));
    }
    const a = st.attended;
    if (a && a.endsAt > Date.now()) {
      out.push(
        h(
          'div',
          { class: 'card' },
          h('div', { class: 'head', text: t('extPanel.session.watching', { origin: a.origin, minutes: minutesLeft(a.endsAt) }) }),
          h('div', { class: 'row' }, h('button', { class: 'secondary', text: t('extPanel.session.stillHere'), onclick: trusted(extendSession) }), h('button', { class: 'secondary', text: t('extPanel.session.done'), onclick: trusted(() => must({ type: 'panelSessionEnd' })) }), h('button', { class: 'danger', text: t('extPanel.stop'), onclick: trusted(() => must({ type: 'panelStop' })) })),
        ),
      );
    } else if (a) {
      out.push(h('div', { class: 'card notice' }, h('div', { class: 'head', text: t('extPanel.session.expired') }), h('div', { class: 'row' }, h('button', { text: t('extPanel.session.stillHere'), onclick: trusted(extendSession) }))));
    }
  } else if (st && st.revokedAt && connected()) {
    out.push(h('div', { class: 'card notice' }, h('div', { class: 'head', text: t('extPanel.device.revoked') }), h('div', { class: 'row' }, h('button', { text: t('extPanel.device.connect'), onclick: trusted(() => must({ type: 'pair', name: deviceName() })) }))));
  }
  const holdIds = new Set();
  for (const hd of (st && st.holds) || []) {
    holdIds.add(hd.holdId);
    out.push(holdCard(hd, st));
  }
  for (const w of (st && st.waiting) || []) {
    out.push(h('div', { class: 'card notice' }, h('div', { class: 'head', text: t('extPanel.waiting.title', { name: w.approverName || t('extPanel.waiting.owner') }) }), h('div', { class: 'muted', text: w.action || '' })));
  }
  for (const task of (st && st.tasks) || []) {
    const start = h('button', {
      text: t('extPanel.task.start'),
      onclick: trusted(async () => {
        if (!st.attended) await startSession();
        await must({ type: 'panelTaskAnswer', taskId: task.taskId, accept: true });
      }),
    });
    const decline = h('button', { class: 'secondary', text: t('extPanel.task.decline'), onclick: trusted(() => must({ type: 'panelTaskAnswer', taskId: task.taskId, accept: false })) });
    VP.armedButtons(`task:${task.taskId}`, JSON.stringify([task.taskId, task.goal]), [start, decline]);
    out.push(h('div', { class: 'card' }, h('div', { class: 'head', text: t('extPanel.task.wants', { who: requester(task) }) }), h('div', { text: task.goal || '' }), task.startUrl ? h('div', { class: 'muted', text: task.startUrl }) : null, h('div', { class: 'row' }, start, decline)));
  }
  for (const c of (st && st.cards) || []) out.push(localCard(c));
  for (const a of (st && st.active) || []) {
    out.push(
      h(
        'div',
        { class: `card ${a.status === 'failed' ? 'bad' : ''}` },
        h('div', { class: 'head', text: a.goal || '' }),
        h('div', { class: 'muted', text: t(`extPanel.status.${a.status}`) }),
        a.resultText ? h('div', { text: a.resultText }) : null,
        a.stuck ? h('div', {}, h('div', { class: 'warn', text: t('extPanel.stuck.title') }), h('div', { class: 'row' }, h('button', { class: 'secondary', text: t('extPanel.stuck.support'), onclick: trusted(() => must({ type: 'panelAskSupport', taskId: a.taskId })) }))) : null,
        a.handOver ? h('div', { class: 'warn', text: a.handOver.message || '' }) : null,
      ),
    );
  }
  const steps = [...((st && st.steps) || [])].reverse().slice(0, 40);
  if (steps.length) {
    out.push(
      h(
        'details',
        { class: 'card' },
        h('summary', { text: `${t('extPanel.steps.title')} (${steps.length})` }),
        h(
          'ol',
          { class: 'steps' },
          steps.map((s) =>
            h(
              'li',
              {},
              h('span', { class: `sdot t${s.tier || 0}${s.ok ? '' : ' fail'}`, title: `T${s.tier || 0}` }),
              h('div', {}, h('div', { text: stepText(s) }), h('div', { class: 'muted', text: `${s.origin || ''} · ${new Date(s.at).toLocaleTimeString()}` })),
              s.screenshotId && st.thumbs[s.screenshotId] ? h('img', { src: st.thumbs[s.screenshotId], alt: '' }) : h('span'),
            ),
          ),
        ),
      ),
    );
  }
  for (const k of VP.armedKeys()) if (!holdIds.has(k) && !k.startsWith('task:') && !k.startsWith('buy:') && !k.startsWith('t_')) VP.disarm(k);
  // Keep an open "Steps" list open across redraws.
  const wasOpen = !!box.querySelector('details[open]');
  box.replaceChildren(...out);
  if (wasOpen && box.querySelector('details')) box.querySelector('details').open = true;
}

// ───────── 1.10.0 Google Flow (Video Studio clips in this Chrome) ─────────
let FLOW = null;
const FLOW_ORIGINS = ['https://flow.google.com/*', 'https://labs.google/*', 'https://flow-content.google/*'];

async function loadFlow(pull) {
  const r = await send({ type: pull ? 'flowPull' : 'flowState' });
  FLOW = r.ok ? r.data : null;
  renderFlow();
}

/** Chrome asks the person to allow Flow's sites (inside this click). */
async function allowFlow() {
  const granted = await chrome.permissions.request({ origins: FLOW_ORIGINS });
  if (!granted) throw new Error(t('extPanel.flow.notAllowed'));
  await loadFlow(true);
}

function flowBatchCard(b) {
  const yes = h('button', {
    text: t('extPanel.flow.start', { n: b.count }),
    onclick: trusted(async () => {
      if (!FLOW.allowed) await allowFlow();
      const r = await must({ type: 'flowConfirm', batchId: b.batchId });
      VP.disarm(`flow:${b.batchId}`);
      if (r && r.overCap) toast(t('extPanel.flow.overCap', { n: r.overCap }), 'notice');
      await loadFlow(false);
    }),
  });
  const no = h('button', {
    class: 'secondary',
    text: t('extPanel.card.notNow', {}, 'Not now'),
    onclick: trusted(async () => {
      await must({ type: 'flowDecline', batchId: b.batchId });
      VP.disarm(`flow:${b.batchId}`);
      await loadFlow(false);
    }),
  });
  VP.armedButtons(`flow:${b.batchId}`, JSON.stringify([b.batchId, b.count, (b.items || []).map((i) => i.id)]), [yes, no]);
  const left = Math.max(0, (FLOW.dailyCap || 0) - (FLOW.usedToday || 0));
  return h(
    'div',
    { class: 'card confirm' },
    h('div', { class: 'head', text: b.projectTitle ? t('extPanel.flow.batchFor', { n: b.count, title: b.projectTitle }) : t('extPanel.flow.batch', { n: b.count }) }),
    h(
      'ul',
      { class: 'flow-items' },
      (b.items || []).map((i) =>
        h('li', {}, h('div', { text: i.prompt }), h('div', { class: 'muted', text: t(i.kind === 'image' ? 'extPanel.flow.itemImage' : 'extPanel.flow.itemVideo', { aspect: i.aspect, seconds: i.seconds, photos: i.photos }) })),
      ),
    ),
    h('div', { class: 'muted', text: t('extPanel.flow.credits', { left, cap: FLOW.dailyCap || 0 }) }),
    b.count > left ? h('div', { class: 'muted warn', text: t('extPanel.flow.overCapSoon', { left }) }) : null,
    h('div', { class: 'muted', text: t('extPanel.flow.notice') }),
    h('div', { class: 'row' }, yes, no),
  );
}

function renderFlow() {
  const box = $('flow');
  if (!box) return;
  const out = [];
  const f = FLOW;
  if (f && f.paired && f.usable) {
    if (!f.allowed && ((f.batches && f.batches.length) || f.running)) {
      out.push(
        h(
          'div',
          { class: 'card notice' },
          h('div', { class: 'head', text: t('extPanel.flow.allowTitle') }),
          h('div', { class: 'muted', text: t('extPanel.flow.allowHelp') }),
          h('div', { class: 'row' }, h('button', { text: t('extPanel.flow.allow'), onclick: trusted(allowFlow) })),
        ),
      );
    }
    for (const b of f.batches || []) out.push(flowBatchCard(b));
    if (f.running) {
      out.push(
        h(
          'div',
          { class: 'card' },
          h('div', { class: 'head', text: t('extPanel.flow.running') }),
          h('div', { class: 'muted', text: f.running.text || '' }),
          h('div', { class: 'row' }, h('button', { class: 'danger', text: t('extPanel.stop'), onclick: trusted(() => must({ type: 'flowStop' }).then(() => loadFlow(false))) })),
        ),
      );
    }
    const e = f.lastError;
    if (e && !f.running && Date.now() - e.at < 30 * 60_000) {
      const signIn = e.code === 'signed_out';
      out.push(
        h(
          'div',
          { class: 'card bad' },
          h('div', { class: 'head', text: signIn ? t('extPanel.flow.signIn') : t('extPanel.flow.failed') }),
          h('div', { class: 'muted', text: VP.has(`extPanel.flow.err.${e.code}`) ? t(`extPanel.flow.err.${e.code}`) : e.message || '' }),
          signIn
            ? h('div', { class: 'row' }, h('button', { text: t('extPanel.flow.openFlow'), onclick: trusted(() => chrome.tabs.create({ url: 'https://flow.google.com/', active: true })) }))
            : null,
        ),
      );
    }
  }
  for (const k of VP.armedKeys()) if (k.startsWith('flow:') && !(f && (f.batches || []).some((b) => `flow:${b.batchId}` === k))) VP.disarm(k);
  box.replaceChildren(...out);
}

/** The Settings sheet's Google Flow part. */
function flowSettings() {
  const f = FLOW || {};
  const rows = [h('h3', { text: t('extPanel.flow.title') })];
  if (!f.paired) {
    rows.push(h('div', { class: 'muted', text: t('extPanel.flow.needDevice') }));
    return rows;
  }
  rows.push(h('div', { class: 'muted', text: f.usable ? t('extPanel.flow.on', { used: f.usedToday || 0, cap: f.dailyCap || 0 }) : t('extPanel.flow.off') }));
  rows.push(h('div', { class: 'muted', text: t('extPanel.flow.notice') }));
  if (f.usable && !f.allowed) rows.push(h('div', { class: 'row' }, h('button', { class: 'secondary', text: t('extPanel.flow.allow'), onclick: trusted(allowFlow) })));
  if (f.usable && f.allowed) rows.push(h('div', { class: 'muted', text: t('extPanel.flow.allowed') }));
  return rows;
}

// ───────── settings sheet ─────────
async function openSheet() {
  await loadStatus();
  const body = $('sheetBody');
  const st = S || {};
  const field = (labelKey, input, help) => h('div', { class: 'field' }, h('label', { text: t(labelKey) }), input, help ? h('div', { class: 'muted', text: help }) : null);
  const out = [];
  if (connected()) {
    const importAs = h('select', {}, h('option', { value: 'vendor', text: t('extPanel.opt.vendor', {}, 'Vendor (supplier)') }), h('option', { value: 'lead', text: t('extPanel.opt.lead', {}, 'Lead (buyer)') }));
    importAs.value = ST.importAs || 'vendor';
    const tags = h('input', { type: 'text', value: ST.tags || '' });
    const callTask = h('input', { type: 'checkbox', id: 'setCall' });
    callTask.checked = !!ST.callTask;
    const dailyLimit = h('input', { type: 'number', min: '10', max: '1000', value: String(ST.dailyLimit) });
    const delay = h('input', { type: 'number', min: '8', max: '60', value: String(ST.delaySeconds) });
    const apiBase = h('input', { type: 'text', value: ST.apiBase || '' });
    out.push(
      h('h3', { text: t('extPanel.settings.capture', {}, 'Capture') }),
      field('extPanel.form.settings.save.importAs', importAs),
      field('extPanel.form.settings.save.tags', tags),
      h('div', { class: 'field' }, h('label', { class: 'check', for: 'setCall' }, callTask, t('extPanel.form.settings.save.callTask'))),
      field('extPanel.form.settings.save.dailyLimit', dailyLimit, t('extPanel.header.todayHelp', { today: ST.today, limit: ST.dailyLimit })),
      field('extPanel.form.settings.save.delaySeconds', delay),
      field('extPanel.settings.server', apiBase),
      h(
        'div',
        { class: 'row' },
        h('button', {
          text: t('extPanel.settings.save', {}, 'Save settings'),
          onclick: trusted(async () => {
            await must({ type: 'saveSettings', importAs: importAs.value, tags: tags.value, callTask: callTask.checked, dailyLimit: Number(dailyLimit.value), delaySeconds: Number(delay.value), apiBase: apiBase.value });
            await reloadAll();
            toast(t('extPanel.chat.settingsSaved'));
          }),
        }),
      ),
    );
    // Sites read by recipe: each needs the person's OK once (Chrome asks).
    const sites = await send({ type: 'sourcesStatus' });
    const items = sites.ok ? sites.data : [];
    if (items.length) {
      out.push(h('h3', { text: t('extPanel.settings.sites', {}, 'Sites') }));
      for (const s of items) {
        const blocked = s.blocked || (s.hosts || []).map((x) => VentaiqSiteRules.hostBlockReason(x)).find(Boolean);
        out.push(
          h(
            'div',
            { class: 'site-row' },
            h('span', { text: s.label || s.key }),
            blocked
              ? h('span', { class: 'muted warn', text: blocked })
              : s.allowed
                ? h('span', { class: 'muted ok', text: t('extPanel.settings.allowed', {}, 'allowed') })
                : h('button', {
                    class: 'secondary',
                    text: t('extPanel.allow.button'),
                    onclick: trusted(async () => {
                      // Must run in this click: Chrome shows its own permission question.
                      const ok = await chrome.permissions.request({ origins: s.hosts.map((x) => `https://${x}/*`) });
                      if (ok) await send({ type: 'sourcesRefresh' });
                      await openSheet();
                      await refreshPage();
                    }),
                  }),
          ),
        );
      }
    }
    // 1.10.0 Google Flow: the Studio's clips in this Chrome (needs this browser connected below).
    await loadFlow(true).catch(() => undefined);
    out.push(...flowSettings());
    // Browser hands: this browser's key, the Chrome debugger switch, the phone lookup job.
    out.push(h('h3', { text: t('extPanel.settings.hands', {}, 'Help on a tab') }));
    if (!st.device) {
      out.push(h('div', { class: 'muted', text: t('extPanel.device.connectHelp') }), h('div', { class: 'row' }, h('button', { class: 'secondary', text: t('extPanel.device.connect'), onclick: trusted(() => must({ type: 'pair', name: deviceName() }).then(openSheet)) })));
    } else {
      out.push(h('div', { class: 'muted', text: `${st.device.name} · ${t(st.socket === 'ready' ? 'extPanel.conn.online' : st.socket === 'off' ? 'extPanel.conn.offline' : 'extPanel.conn.connecting')}` }));
      if (st.settings && st.settings.debuggerAllowed) {
        const cb = h('input', { type: 'checkbox', id: 'dbg' });
        cb.checked = !!(st.useDebugger && st.debuggerGranted);
        cb.addEventListener('change', async (ev) => {
          if (!ev.isTrusted) return;
          try {
            if (cb.checked && !(await chrome.permissions.request({ permissions: ['debugger'] }))) {
              cb.checked = false;
              return;
            }
            await must({ type: 'panelDebugger', on: cb.checked });
          } catch (err) {
            toast(err.message, 'bad');
          }
        });
        out.push(h('div', { class: 'field' }, h('label', { class: 'check', for: 'dbg' }, cb, t('extPanel.settings.debugger')), h('div', { class: 'muted', text: t('extPanel.settings.debuggerHelp') })));
      }
      const job = st.lookup;
      const askSources = () => chrome.permissions.request({ origins: VentaiqLookup.permissionOrigins(job && job.sources) });
      const lk = h('div', { class: 'field' }, h('label', { text: t('extPanel.lookup.title') }));
      if (!job) lk.appendChild(h('div', { class: 'muted', text: t('extPanel.lookup.none') }));
      else {
        lk.appendChild(h('div', { class: 'muted', text: t('extPanel.lookup.line', { state: t(`extPanel.lookup.state.${job.state}`), done: job.done ?? job.doneCount ?? 0, found: job.found ?? job.foundCount ?? 0 }) }));
        if (job.state === 'paused' && job.pauseReason) lk.appendChild(h('div', { class: 'muted warn', text: t(`extPanel.lookup.pause.${job.pauseReason}`) }));
        const row = h('div', { class: 'row' });
        const go = (action) =>
          trusted(async () => {
            if (action !== 'pause' && !(await askSources())) throw new Error(t('extPanel.lookup.needSites'));
            await must(action === 'start' ? { type: 'lookupStart', jobId: job.jobId } : { type: 'panelLookup', action, jobId: job.jobId });
            await openSheet();
          });
        if (job.state === 'awaiting_start') row.appendChild(h('button', { text: t('extPanel.lookup.start'), onclick: go('start') }));
        if (job.state === 'running') row.appendChild(h('button', { class: 'secondary', text: t('extPanel.lookup.pauseBtn'), onclick: go('pause') }));
        if (job.state === 'paused') row.appendChild(h('button', { text: t('extPanel.lookup.resume'), onclick: go('resume') }));
        if (row.childNodes.length) lk.appendChild(row);
      }
      out.push(lk);
      out.push(
        h(
          'div',
          { class: 'field' },
          h('button', {
            class: 'secondary',
            text: t('extPanel.device.disconnect'),
            onclick: trusted(async () => {
              if (!window.confirm(t('extPanel.device.disconnectConfirm'))) return;
              await must({ type: 'deviceDisconnect' });
              await openSheet();
            }),
          }),
          h('div', { class: 'muted', text: t('extPanel.device.disconnectHelp') }),
        ),
      );
    }
    out.push(
      h('h3', { text: t('extPanel.settings.account', {}, 'Account') }),
      h('div', { class: 'muted', text: t('extPanel.settings.connectedTo', { server: ST.apiBase }, `Connected to ${ST.apiBase}`) }),
      h(
        'div',
        { class: 'row' },
        h('button', {
          class: 'danger',
          text: t('extPanel.settings.disconnect', {}, 'Disconnect'),
          onclick: trusted(async () => {
            if (!window.confirm(t('extPanel.settings.disconnectConfirm', {}, 'Sign this browser out of VentaIQ?'))) return;
            closeSheet();
            await doAction('disconnect', {}, { confirmed: true });
          }),
        }),
        h('button', { class: 'secondary', text: t('extPanel.settings.clearChat', {}, 'Clear this chat'), onclick: trusted(() => (VP.thread.clear(), closeSheet())) }),
      ),
    );
  } else {
    const apiBase = h('input', { type: 'text', value: (ST && ST.apiBase) || '' });
    out.push(
      field('extPanel.settings.server', apiBase),
      h('div', { class: 'row' }, h('button', { text: t('extPanel.signIn'), onclick: trusted(async () => (await must({ type: 'saveSettings', apiBase: apiBase.value }), closeSheet(), doAction('connect', {}))) })),
    );
  }
  out.push(h('div', { class: 'muted', text: `VentaIQ Capture ${chrome.runtime.getManifest().version}` }));
  body.replaceChildren(...out);
  $('sheet').hidden = false;
  return null;
}
const closeSheet = () => ($('sheet').hidden = true);

async function setLanguage(lang) {
  VP.lang = lang;
  translateStatic();
  await send({ type: 'panelLanguage', lang });
  renderAll();
}

// ───────── wiring ─────────
async function loadStatus() {
  const r = await send({ type: 'status' });
  if (r.ok) ST = r.data;
  if (!connected()) WHO = null;
  else if (!WHO) loadWho();
  return ST;
}

/** Who this sign-in is; asked in the background so nothing waits for it. */
let whoLoading = null;
function loadWho() {
  if (whoLoading) return whoLoading;
  whoLoading = send({ type: 'whoami' })
    .then((r) => {
      if (r.ok && r.data && connected()) {
        WHO = r.data;
        renderHeader();
        VP.renderChips(page, chatState());
      }
    })
    .finally(() => (whoLoading = null));
  return whoLoading;
}

async function loadApprovals() {
  const r = await send({ type: 'approvalList' });
  approvals = r.ok ? r.data : [];
  if (S) renderHands(S);
}

function renderAll() {
  renderHeader();
  renderContext();
  // Text in another language: draw every item again.
  for (const [, entry] of drawn) entry.signature = '';
  renderThread();
  renderRunning();
  VP.renderChips(page, chatState());
  if (S) renderHands(S);
}

function onState(st) {
  S = st;
  if (st.language && st.language !== VP.lang) {
    VP.lang = st.language;
    translateStatic();
    renderAll();
    return;
  }
  renderHeader();
  renderHands(st);
  VP.renderChips(page, chatState());
}

async function reloadAll() {
  await loadStatus();
  const r = await send({ type: 'panelState' });
  if (r.ok) S = r.data;
  await refreshPage();
  renderAll();
}

function connectPort() {
  port = chrome.runtime.connect({ name: 'viq-panel' });
  port.onMessage.addListener((m) => {
    if (!m) return;
    if (m.type === 'state') onState(m.state);
    if (m.type === 'activity') onActivity(m);
    if (m.type === 'approvals') loadApprovals();
    if (m.type === 'flow') loadFlow(false).catch(() => undefined);
  });
  port.onDisconnect.addListener(() => {
    // The worker restarted: connect again (the open port is what keeps the session attended).
    port = null;
    setTimeout(connectPort, 500);
  });
}

$('composer').addEventListener('submit', (ev) => {
  ev.preventDefault();
  if (!ev.isTrusted) return;
  const text = $('input').value.trim();
  if (!text) return;
  $('input').value = '';
  $('input').style.height = '';
  sendMessage(text).catch((err) => say(err?.message || t('extPanel.chat.failed'), null, { tone: 'bad' }));
});
$('input').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    $('composer').requestSubmit();
  }
});
$('input').addEventListener('input', () => {
  const el = $('input');
  el.style.height = '';
  el.style.height = `${Math.min(120, el.scrollHeight)}px`;
});
$('gear').addEventListener('click', trusted(openSheet));
$('sheetClose').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', (ev) => ev.target === $('sheet') && closeSheet());
$('lang').addEventListener('change', (ev) => ev.isTrusted && setLanguage(ev.target.value));

(async () => {
  await VP.loadMessages();
  translateStatic();
  await VP.thread.load();
  await loadStatus();
  connectPort();
  const r = await send({ type: 'panelState' });
  if (r.ok) {
    S = r.data;
    if (S.language) VP.lang = S.language;
    translateStatic();
  }
  const a = await send({ type: 'activityState' });
  if (a.ok) ACT = { jobs: a.data.jobs || [], events: a.data.events || [] };
  await loadApprovals();
  await loadFlow(true).catch(() => undefined);
  if (!VP.thread.items().length) say(connected() ? 'extPanel.chat.hello' : 'extPanel.chat.helloSignedOut');
  await refreshPage();
  renderAll();
  onActivity(ACT);
  if (connected()) VP.teach.restore(currentTab).catch(() => undefined);
  $('scroll').scrollTop = $('scroll').scrollHeight;
  // Heartbeat on the port every 20 s; countdowns and elapsed times tick every second.
  setInterval(() => {
    try {
      port && port.postMessage({ type: 'hb' });
    } catch {
      // reconnecting
    }
  }, 20_000);
  setInterval(renderRunning, 1000);
  setInterval(() => S && renderHands(S), 30_000);
  setInterval(() => loadFlow(false).catch(() => undefined), 15_000);
})();
