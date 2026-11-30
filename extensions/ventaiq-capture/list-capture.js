// VentaIQ Capture — list pages read by a list recipe (for example the CPWD list of enlisted
// contractors). Since 1.9.0 this script has no box of its own: the VentaIQ panel starts it
// (listStart), and every step is told to the panel as an event (agentEvent), so nothing is silent.
//
// A run reads every row of the page into a VentaIQ data set, presses the site's own next-page control
// (the recipe's Next selector, a Next link, or the page numbers: sites/pager-detect.js), waits for the
// next page, and goes on at a person's pace until the last page, the page limit, the daily limit, a
// bot check, Pause or Stop. Every end names its reason (list.ended, vars.reason).
//
// A recipe with a detail block also opens each row's own page (after the rows of a page are saved,
// VentaIQ answers which rows still need theirs), reads the detail columns there at the same pace, and
// saves them in batches of 10. Each detail page counts as a page read today; maxPerRun caps one run.
// A detail page that cannot be opened, or answers an error (403, 404, 429…), is saved with its reason
// and the run goes on; only a bot check (the recipe's challenge pattern) stops the run.
//
// A run survives a full page reload (ASP.NET postback paging reloads the page): its state is kept in
// the worker's storage as listJob (kvGet/kvSet; content scripts cannot read storage.local), and this
// script picks it up on the next page, but only in the same tab (a run id in sessionStorage, which a
// reload keeps and other tabs do not share) and only while the run is fresh (touched in the last 10
// minutes). A closed tab never restarts a run later.

(() => {
  if (window.__ventaiqListCapture) return;
  window.__ventaiqListCapture = true;

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: chrome.runtime.lastError?.message }));
      } catch (err) {
        resolve({ ok: false, error: err?.message || 'The extension was reloaded.' });
      }
    });

  // storage.local is for the extension's own pages only (tokens live there): ask the worker.
  const store = {
    get: async (keys) => (await send({ type: 'kvGet', keys: [].concat(keys) })).data || {},
    set: (values) => send({ type: 'kvSet', values }),
    remove: (keys) => send({ type: 'kvRemove', keys: [].concat(keys) }),
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pageUrl = () => location.href.split('#')[0];
  const FRESH_MS = 10 * 60_000;
  // Ends a person can go on from with Resume (the run id stays in this tab).
  const RESUMABLE = new Set(['paused', 'bot_check', 'next_not_loaded', 'page_limit']);
  const LEVEL = { last_page: 'ok', page_limit: 'ok', stopped: 'ok', paused: 'info', no_next_control: 'warn', daily_limit: 'warn', bot_check: 'warn', next_not_loaded: 'warn', same_page_again: 'warn', no_rows: 'warn', save_failed: 'error', not_connected: 'error' };
  const STATE = { last_page: 'done', page_limit: 'done', stopped: 'stopped', paused: 'paused', bot_check: 'needs_you', next_not_loaded: 'needs_you', save_failed: 'error', not_connected: 'error' };

  let site = null;
  let job = null;
  let active = false;
  let lastEmitAt = 0;
  let waitingFor = '';
  let pill = null;

  const tabRunId = () => {
    try {
      return sessionStorage.getItem('viqListRun') || '';
    } catch {
      return '';
    }
  };
  const setTabRunId = (id) => {
    try {
      if (id) sessionStorage.setItem('viqListRun', id);
      else sessionStorage.removeItem('viqListRun');
    } catch {
      // storage blocked: the run still works on this page, it just cannot resume after a reload
    }
  };

  const signature = () => {
    const rows = site.listRows(document, pageUrl());
    return `${rows.length}|${JSON.stringify(rows[0] || {})}|${JSON.stringify(rows[rows.length - 1] || {})}`;
  };

  // ── What the panel hears ──────────────────────────────────────────────────────────────────────
  function progress(extra = {}) {
    const j = job || {};
    return {
      page: j.pages || 0,
      pages: j.lastPage || null,
      maxPages: j.maxPages || null,
      rows: (j.added || 0) + (j.already || 0),
      added: j.added || 0,
      total: j.total || 0,
      ...(j.detailDone ? { detailDone: j.detailDone, detailMerged: j.detailMerged || 0 } : {}),
      ...extra,
    };
  }

  /** One line for the panel. `text` is the English line (also the toolbar button's hover text). */
  function emit(code, text, vars = {}, more = {}) {
    lastEmitAt = Date.now();
    const j = job || {};
    const ev = {
      jobId: `list:${j.runId || 'idle'}`,
      kind: more.kind || 'list',
      code,
      level: more.level || 'info',
      vars,
      text,
      progress: progress(more.progress),
      state: more.state || 'running',
      controls: more.controls || (more.state && more.state !== 'running' && more.state !== 'waiting' ? [] : ['pause', 'stop']),
      meta: { host: location.host, key: site && site.key, label: site && site.name, url: pageUrl() },
    };
    send({ type: 'agentEvent', event: ev });
    showPill(text, ev.state);
    return ev;
  }

  // One small pill while a run works in this tab. It never covers the page's own controls and a
  // click on it only opens the VentaIQ panel.
  function showPill(text, state) {
    if (!document.body) return;
    if (!pill || pill.isConnected === false) {
      pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'viq-pill';
      pill.addEventListener('click', (e) => e.isTrusted && send({ type: 'openPanel' }));
      document.body.append(pill);
    }
    pill.textContent = `VentaIQ: ${String(text || '').slice(0, 70)} · Open`;
    pill.dataset.state = state || 'running';
    if (state && state !== 'running' && state !== 'waiting' && state !== 'needs_you') {
      const timer = setTimeout(() => !active && pill && pill.remove(), 8000);
      if (timer && timer.unref) timer.unref();
    }
  }

  const marked = new Set();
  function outline(els) {
    for (const el of els || []) {
      if (el && el.classList) {
        el.classList.add('viq-hl');
        marked.add(el);
      }
    }
  }
  function clearOutline() {
    for (const el of marked) el.classList && el.classList.remove('viq-hl');
    marked.clear();
  }

  // A run that is alive but has said nothing for 20 s says what it waits for (the worker's watchdog
  // treats 90 s of silence as "the page stopped answering").
  setInterval(() => {
    if (active && job && Date.now() - lastEmitAt > 20_000) {
      emit('job.still_working', `Still working: ${waitingFor || 'waiting for the page'}`, { what: waitingFor || 'waiting for the page' }, { state: 'running' });
    }
  }, 5000);

  async function saveJob(j) {
    // Stop or Pause pressed while this page was working: keep it stopped.
    const cur = (await store.get('listJob')).listJob;
    if (cur && cur.runId === j.runId && cur.running === false) {
      j.running = false;
      if (cur.pauseRequested) j.pauseRequested = true;
    }
    j.updatedAt = Date.now();
    await store.set({ listJob: j });
  }

  const countsText = (j) => `${j.pages} ${j.pages === 1 ? 'page' : 'pages'}, ${j.added} new rows`;
  function endText(reason, j, vars) {
    switch (reason) {
      case 'last_page':
        return `This was the last page: ${countsText(j)}.`;
      case 'no_next_control':
        return `I read ${j.pages} ${j.pages === 1 ? 'page' : 'pages'} (${(j.added || 0) + (j.already || 0)} rows) but could not find a Next button or page numbers on this page.`;
      case 'page_limit':
        return `Read the ${j.maxPages} pages you asked for. More pages remain.`;
      case 'daily_limit':
        return `Today's limit of ${vars.limit} pages is reached.`;
      case 'stopped':
        return `Stopped by you after page ${j.pages}.`;
      case 'paused':
        return `Paused after page ${j.pages}. Press Resume to go on.`;
      case 'bot_check':
        return 'The site asks for a check. Finish it in the page, then press Resume.';
      case 'next_not_loaded':
        return `I pressed "${vars.label || 'Next'}" but the page did not change in 30 s.`;
      case 'same_page_again':
        return 'The page reloaded with the same rows, so paging did not move.';
      case 'no_rows':
        return 'No rows found on this page. The site may have changed; VentaIQ was told.';
      case 'not_connected':
        return 'Not connected.';
      default:
        return vars.message || 'Could not reach VentaIQ.';
    }
  }

  async function endJob(j, reason, vars = {}) {
    active = false;
    clearOutline();
    // Detail values read but not sent yet are saved before the run ends.
    if (j.detailPending && j.detailPending.length) await flushDetail(j).catch(() => undefined);
    const level = LEVEL[reason] || 'error';
    const state = STATE[reason] || (level === 'ok' ? 'done' : 'error');
    if (level === 'warn' || level === 'error') j.error = j.error || reason;
    j.endReason = reason;
    await store.set({ listJob: { ...j, running: false, pauseRequested: false } });
    send({
      type: 'captureRun',
      run: { site: site.key, kind: 'list', read: j.pages, saved: j.added, skipped: j.already, url: pageUrl(), ...(j.error ? { failed: 1, error: j.error } : {}) },
    });
    if (!RESUMABLE.has(reason)) setTabRunId('');
    job = j;
    const allVars = {
      reason,
      pages: j.pages,
      added: j.added,
      already: j.already,
      total: j.total,
      rows: (j.added || 0) + (j.already || 0),
      maxPages: j.maxPages,
      ...(j.detailDone ? { detailDone: j.detailDone, detailMerged: j.detailMerged || 0, detailCapped: !!j.detailCapped } : {}),
      ...vars,
    };
    emit('list.ended', endText(reason, j, allVars), allVars, { level, state, controls: RESUMABLE.has(reason) ? ['resume', 'stop'] : [] });
    return { ended: reason };
  }

  /** Reads and saves this page, then presses the next-page control. Returns when the run ended or the page unloads. */
  async function step(j) {
    job = j;
    waitingFor = 'checking the connection';
    const st = await send({ type: 'status' });
    if (!st.ok || !st.data.connected) return endJob(j, 'not_connected');
    if (site.isChallenge(document.documentElement.outerHTML)) return endJob(j, 'bot_check');
    if (st.data.today >= st.data.dailyLimit) return endJob(j, 'daily_limit', { limit: st.data.dailyLimit });

    // A run that reloaded while it read detail pages goes on with them; it does not save the rows again.
    if (j.phase !== 'detail' && j.phase !== 'next') {
      const url = pageUrl();
      const read = site.listRowsWithDetail ? site.listRowsWithDetail(document, url) : { rows: site.listRows(document, url) };
      const rows = read.rows;
      if (!rows.length) {
        j.error = 'No rows found on a list page';
        return endJob(j, 'no_rows');
      }
      const facts = site.pager(document);
      if (facts.last) j.lastPage = facts.last;
      outline(site.rowElements ? site.rowElements(document, url) : []);
      const page = j.pages + 1;
      emit('list.reading', j.lastPage ? `Page ${page} of ${j.lastPage}: reading ${rows.length} rows` : `Page ${page}: reading ${rows.length} rows`, { page, pages: j.lastPage || null, rows: rows.length });
      waitingFor = 'saving the rows to VentaIQ';
      const res = await send({
        type: 'saveRows',
        key: site.key,
        label: site.name,
        site: location.host,
        url,
        keyColumns: site.list.keyColumns,
        rows,
        ...(read.detailUrls ? { detailUrls: read.detailUrls } : {}),
      });
      clearOutline();
      if (!res.ok) {
        j.error = res.error || 'Could not reach VentaIQ';
        return endJob(j, 'save_failed', { message: j.error });
      }
      st.data.today = (await send({ type: 'countPages', n: 1 })).data?.today ?? st.data.today + 1;
      j.pages += 1;
      j.added += res.data.added || 0;
      j.already += res.data.alreadySaved || 0;
      j.total = res.data.total;
      j.lastSignature = signature();
      if (site.detail) queueDetail(j, res.data.needDetail);
      j.phase = 'detail';
      await saveJob(j);
      emit(
        'list.page_saved',
        `Page ${j.pages} saved: ${res.data.added || 0} new, ${res.data.alreadySaved || 0} already there (${j.total} in the data set)`,
        { page: j.pages, added: res.data.added || 0, already: res.data.alreadySaved || 0, total: j.total },
        { level: 'ok' },
      );
    }

    if (j.phase === 'detail' && site.detail && ((j.detailQueue && j.detailQueue.length) || (j.detailPending && j.detailPending.length))) {
      const ended = await runDetail(j, st.data);
      if (ended) return ended;
    }

    // This page is done; what is left is the way to the next one.
    j.phase = 'next';
    await saveJob(j);
    const fresh = (await store.get('listJob')).listJob;
    if (!fresh || !fresh.running) return endJob(j, fresh && fresh.pauseRequested ? 'paused' : 'stopped');

    let pager = site.pager(document);
    if (pager.kind === 'last_page') return endJob(j, 'last_page');
    if (pager.kind === 'none') {
      // A recipe's Next selector that matched before and is gone now is the last page.
      if (pager.single || (pager.recipeNextMissing && j.pages > 1)) return endJob(j, 'last_page');
      j.error = 'No next-page control found on a list page';
      return endJob(j, 'no_next_control');
    }
    if (j.pages >= j.maxPages) return endJob(j, 'page_limit');

    const label = pager.label || 'Next';
    if (!j.pagerTold) {
      j.pagerTold = true;
      const how = pager.kind === 'numbered' || pager.kind === 'postback' ? 'numbers' : 'next';
      emit(
        'list.pager',
        how === 'numbers' ? `Next page: I will press the link "${label}" in the page numbers` : `Next page: I will press "${label}"`,
        { label, how, kind: pager.kind },
      );
    }
    outline([pager.el]);

    // A person's pace before opening the next page: the set delay plus up to 4 random seconds.
    const wait = (st.data.delaySeconds + Math.random() * 4) * 1000;
    const waitUntil = Date.now() + wait;
    waitingFor = 'the pause before the next page';
    emit('list.waiting', `Next page in ${Math.round(wait / 1000)} s`, { seconds: Math.round(wait / 1000) }, { state: 'waiting', progress: { waitUntil } });
    await sleep(wait);
    const now = (await store.get('listJob')).listJob;
    if (!now || !now.running) return endJob(j, now && now.pauseRequested ? 'paused' : 'stopped');

    // The page may have redrawn while we waited: find the control again and mark it for the worker,
    // which presses only the element that carries this run's mark (and only a safe link).
    clearOutline();
    pager = site.pager(document);
    if (!pager.el) return endJob(j, 'no_next_control');
    for (const old of document.querySelectorAll('[data-viq-next]')) old.removeAttribute('data-viq-next');
    pager.el.setAttribute('data-viq-next', j.runId);
    const before = j.lastSignature;
    j.phase = 'rows';
    await saveJob(j);
    waitingFor = 'the next page to load';
    const clicked = await send({ type: 'clickInPage', runId: j.runId });
    if (!clicked.ok || !clicked.data?.clicked) {
      j.phase = 'next';
      j.error = clicked.error || 'Could not press the next-page control';
      await saveJob(j);
      return endJob(j, 'next_not_loaded', { label, message: clicked.error || '' });
    }
    emit('list.clicked', `Pressed "${label}", waiting for the page`, { label });
    // Same page updated in place (AJAX), or a full reload (this script ends and the next page resumes).
    // In place: wait until the grid shows new rows and holds still for two checks (a grid that is
    // empty or "Loading…" for a moment is not the next page yet).
    let last = '';
    let steady = 0;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      const sig = signature();
      const hasRows = !sig.startsWith('0|');
      if (sig !== before && hasRows && sig === last) steady++;
      else steady = 0;
      last = sig;
      if (steady >= 1) return step(j);
    }
    j.phase = 'next';
    j.error = 'The next page did not load';
    await saveJob(j);
    return endJob(j, 'next_not_loaded', { label });
  }

  // ── Detail pages ──────────────────────────────────────────────────────────────────────────────
  /** Adds the rows VentaIQ says still need their detail page, up to maxPerRun for this run. */
  function queueDetail(j, needDetail) {
    j.detailQueue = j.detailQueue || [];
    j.detailKeys = j.detailKeys || [];
    const known = new Set(j.detailKeys);
    for (const it of Array.isArray(needDetail) ? needDetail : []) {
      if (!it || !it.rowKey || !it.url || known.has(it.rowKey)) continue;
      if ((j.detailDone || 0) + j.detailQueue.length >= site.detail.maxPerRun) {
        if (!j.detailCapped) emit('detail.capped', `The limit of ${site.detail.maxPerRun} detail pages for one run is reached; rows still get saved.`, { limit: site.detail.maxPerRun }, { kind: 'detail', level: 'warn' });
        j.detailCapped = true;
        break;
      }
      known.add(it.rowKey);
      j.detailKeys.push(it.rowKey);
      j.detailQueue.push({ rowKey: it.rowKey, url: it.url });
    }
  }

  async function flushDetail(j) {
    const items = (j.detailPending || []).slice(0, 10);
    if (!items.length) return;
    const res = await send({ type: 'saveDetail', key: site.key, items });
    if (!res.ok) throw new Error(res.error || 'Could not reach VentaIQ');
    j.detailMerged = (j.detailMerged || 0) + (res.data.merged || 0);
    j.detailPending = j.detailPending.slice(items.length);
    await saveJob(j);
    if (active) emit('detail.saved', `${j.detailMerged} detail pages saved`, { saved: j.detailMerged }, { kind: 'detail', level: 'ok' });
    if (j.detailPending.length) return flushDetail(j);
  }

  /** Reads the queued detail pages of this list page. Returns the endJob promise when the run ends. */
  async function runDetail(j, settings) {
    j.detailPending = j.detailPending || [];
    j.detailDone = j.detailDone || 0;
    let today = settings.today;
    while (j.detailQueue.length) {
      const cur = (await store.get('listJob')).listJob;
      if (!cur || !cur.running) return endJob(j, cur && cur.pauseRequested ? 'paused' : 'stopped');
      if (today >= settings.dailyLimit) return endJob(j, 'daily_limit', { limit: settings.dailyLimit });
      const total = j.detailDone + j.detailQueue.length;
      const item = j.detailQueue[0];
      const name = decodeURIComponent(String(item.url).split('/').filter(Boolean).pop() || '').slice(0, 60);
      waitingFor = 'a detail page to open';
      emit('detail.reading', `Details ${j.detailDone + 1} of ${total}: ${name}`, { done: j.detailDone + 1, total, row: name }, { kind: 'detail' });
      let read = await site.readDetailPage(item.url);
      // A page that cannot be opened or answers an error is saved with its reason and the run goes on.
      // Only a real bot check stops the run; a row that hit one on an earlier run too is saved as
      // blocked instead, so the same row never stops every run.
      if (read.challenge) {
        if (!(await site.botCheckAgain(item.rowKey, j.runId))) return endJob(j, 'bot_check', { detail: true });
        read = { error: 'Blocked by a bot check' };
      }
      today = (await send({ type: 'countPages', n: 1 })).data?.today ?? today + 1;
      j.detailQueue.shift();
      j.detailDone += 1;
      if (read.error) emit('detail.row_failed', `Could not read ${name}: ${read.error}`, { row: name, why: read.error }, { kind: 'detail', level: 'warn' });
      j.detailPending.push(read.error ? { rowKey: item.rowKey, url: item.url, error: read.error } : { rowKey: item.rowKey, url: item.url, values: read.values });
      if (j.detailPending.length >= 10) await flushDetail(j);
      else await saveJob(j);
      // A person's pace between detail pages too.
      if (j.detailQueue.length) {
        waitingFor = 'the pause between detail pages';
        await sleep((settings.delaySeconds + Math.random() * 4) * 1000);
      }
    }
    await flushDetail(j);
    return null;
  }

  async function run(j) {
    if (active) return { already: true };
    active = true;
    job = j;
    try {
      return await step(j);
    } catch (err) {
      j.error = err.message;
      return endJob(j, 'save_failed', { message: err.message });
    }
  }

  // ── Commands from the panel (through the worker) ──────────────────────────────────────────────
  function info() {
    if (!site || !site.listRows) return { list: false };
    const rows = site.listRows(document, pageUrl());
    const pager = window.VentaiqPager ? window.VentaiqPager.describe(site.pager(document)) : { kind: 'none' };
    return { list: true, key: site.key, label: site.name, rows: rows.length, pager, hasDetail: !!site.detail, hasNext: !!site.list.next, running: active, runId: job && job.runId };
  }

  async function start(maxPages) {
    if (!site || !site.listRows) throw new Error('This site has no list recipe yet. Use "Teach this list" first.');
    if (active) return { already: true, jobId: `list:${job.runId}` };
    // Too old a version may not capture (the same gate content.js uses).
    const gate = await send({ type: 'captureGate' });
    if (gate.ok && gate.data.blocked) throw new Error(`This version (${gate.data.version}) is too old. Update VentaIQ Capture to ${gate.data.latest} from VentaIQ → Web capture.`);
    if (!site.listRows(document, pageUrl()).length) throw new Error('No rows found on this page.');
    const max = Math.max(1, Math.min(1000, Math.round(Number(maxPages) || 50)));
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setTabRunId(runId);
    const j = { running: true, runId, key: site.key, host: location.host, maxPages: max, pages: 0, added: 0, already: 0, total: 0, startedAt: Date.now(), phase: 'rows', detailQueue: [], detailDone: 0, detailKeys: [], detailPending: [], detailMerged: 0 };
    await store.set({ listJob: { ...j, updatedAt: Date.now() } });
    job = j;
    emit('list.started', `Reading this list, up to ${max} pages`, { maxPages: max });
    run(j);
    return { started: true, jobId: `list:${runId}` };
  }

  async function halt(pause) {
    const { listJob: j } = await store.get('listJob');
    if (j && j.running) await store.set({ listJob: { ...j, running: false, pauseRequested: !!pause } });
    if (active) emit('list.stopping', pause ? 'Pausing after this page' : 'Stopping after this page', {}, { state: 'running', controls: [] });
    return { stopping: active };
  }

  /** Go on with this tab's run after Pause, a bot check, a page that did not load, or the page limit. */
  async function resume(morePages) {
    if (active) return { already: true };
    const { listJob: j } = await store.get('listJob');
    if (!j || !j.runId || j.runId !== tabRunId() || j.key !== (site && site.key)) throw new Error('This run cannot go on from here. Start it again.');
    const next = { ...j, running: true, pauseRequested: false, error: undefined, endReason: undefined };
    if (Number(morePages) > 0) next.maxPages = j.pages + Math.max(1, Math.min(1000, Math.round(Number(morePages))));
    await store.set({ listJob: { ...next, updatedAt: Date.now() } });
    job = next;
    emit('list.resumed', `Going on from page ${next.pages}`, { page: next.pages });
    run(next);
    return { resumed: true, jobId: `list:${next.runId}` };
  }

  const ready = (async () => {
    if (!window.VentaiqSite && window.__viqRecipeBoot) await window.__viqRecipeBoot();
    site = window.VentaiqSite && window.VentaiqSite.listRows ? window.VentaiqSite : null;
    if (!site) return;
    const { listJob } = await store.get('listJob');
    const resuming =
      !!listJob &&
      listJob.running &&
      listJob.host === location.host &&
      listJob.key === site.key &&
      !!listJob.runId &&
      listJob.runId === tabRunId() &&
      Date.now() - (listJob.updatedAt || 0) < FRESH_MS;
    if (!resuming) return;
    const gate = await send({ type: 'captureGate' });
    if (gate.ok && gate.data.blocked) return;
    job = listJob;
    // A reload that shows the same rows means the page did not move on: stop instead of saving it again.
    if (listJob.phase === 'rows' && listJob.lastSignature && listJob.lastSignature === signature()) {
      await endJob(listJob, 'same_page_again');
    } else {
      run({ ...listJob });
    }
  })().catch(() => undefined);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    const type = msg && msg.type;
    if (!['listInfo', 'listStart', 'listStop', 'listPause', 'listResume'].includes(type)) return undefined;
    ready
      .then(() => {
        if (type === 'listInfo') return info();
        if (type === 'listStart') return start(msg.maxPages);
        if (type === 'listStop') return halt(false);
        if (type === 'listPause') return halt(true);
        return resume(msg.morePages);
      })
      .then(
        (data) => sendResponse({ ok: true, data }),
        (err) => sendResponse({ ok: false, error: err?.message || String(err) }),
      );
    return true;
  });
})();
