// VentaIQ Capture — saving suppliers from a product page or a list of products. Since 1.9.0 this
// script has no box of its own: the VentaIQ panel sends the commands (saveHere, saveAllHere, saveStop)
// and every step is told to the panel as an event (agentEvent).
// Product page: "Save this supplier". List page: "Save all on this page", which reads each product
// page one by one at a person's pace and saves in small batches.
// A recipe whose product links carry a detail block (and no list) saves rows into a data set instead:
// one row per product link (keyed by its address), then each product page's detail columns.

(() => {
  if (window.__ventaiqCapture) return;
  window.__ventaiqCapture = true;
  let site = null;
  let running = false;
  let stopRequested = false;

  const BATCH = 5;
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

  // What the next save makes: a vendor (supplier) or a lead (buyer). The panel's setting, or the
  // command's own importAs.
  let importAs = 'vendor';
  const asSelect = {
    get value() {
      return importAs;
    },
  };

  // One line for the panel's activity list. tone: '' | ok | warn | error; a run that goes on is
  // 'running', its last line 'done' / 'error'.
  let lastTone = '';
  let lastMsg = '';
  let lastEmitAt = 0;
  function setStatus(msg, tone = '', more = {}) {
    lastTone = tone;
    lastMsg = msg;
    lastEmitAt = Date.now();
    const state = more.state || (running ? 'running' : tone === 'error' ? 'error' : tone === 'warn' ? 'needs_you' : 'done');
    send({
      type: 'agentEvent',
      event: {
        kind: 'save',
        code: more.code || 'save.note',
        level: tone === 'error' ? 'error' : tone === 'warn' ? 'warn' : tone === 'ok' ? 'ok' : 'info',
        text: msg,
        vars: more.vars || { text: msg },
        progress: more.progress || {},
        state,
        controls: state === 'running' ? ['stop'] : [],
        meta: { host: location.host, key: site && site.key, label: site && site.name, url: location.href.split('#')[0] },
      },
    });
    return { message: msg, tone };
  }
  // A run that is alive but silent for 20 s says so.
  setInterval(() => {
    if (running && Date.now() - lastEmitAt > 20_000) setStatus('Still working: reading a product page', '', { code: 'job.still_working', vars: { what: 'reading a product page' } });
  }, 5000);

  function describe(result) {
    const r = result?.results?.[0];
    if (!r) return { msg: 'Saved.', tone: 'ok' };
    if (r.status === 'created')
      return { msg: `Saved ${r.company} as a new ${asSelect.value === 'lead' ? 'lead' : 'vendor'}${r.taskId ? ' with a call task' : ''}.`, tone: 'ok' };
    if (r.status === 'updated') return { msg: `${r.company} is already a vendor. Added ${r.offeringsAdded || 0} product(s).`, tone: 'ok' };
    if (r.status === 'existing_lead') return { msg: `${r.company}: already a lead in VentaIQ, so it was not changed.`, tone: 'warn' };
    return { msg: `${r.company}: not saved (${r.reason || 'unknown reason'}).`, tone: 'warn' };
  }

  /** Tell VentaIQ what this session read and saved, and when the reader could not read a page. */
  const reportRun = (run) => send({ type: 'captureRun', run: { site: site.key || site.name, kind: asSelect.value === 'lead' ? 'lead' : 'vendor', ...run } });

  /** The AI reads a product page the reader could not read (visible text only, 100 pages a day). */
  async function aiRead(doc, url) {
    try {
      const body = doc.body ? doc.body.cloneNode(true) : null;
      if (!body) return null;
      body.querySelectorAll('script, style, noscript, svg, iframe').forEach((n) => n.remove());
      const text = (body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 12000);
      if (text.length < 80) return null;
      const res = await send({ type: 'aiRead', url, text, site: site.key || site.name });
      if (!res.ok || !res.data?.found) return null;
      return { vendor: res.data.vendor, offering: res.data.offering, aiRead: true };
    } catch {
      return null;
    }
  }

  /** The reader first; the AI when the reader finds nothing on a page that should be a product page. */
  async function readProduct(doc, url) {
    const parsed = site.parseProduct(doc, url);
    if (parsed) return parsed;
    return aiRead(doc, url);
  }

  async function importVendors(vendors) {
    const res = await send({ type: 'import', site: site.name, vendors, importAs: asSelect.value, aiRead: vendors.some((v) => v.aiRead) });
    if (!res.ok) throw new Error(res.error || 'Could not reach VentaIQ');
    return res.data;
  }

  /** Same supplier on several products → one vendor with all of them. */
  function groupByCompany(items) {
    const map = new Map();
    for (const it of items) {
      const key = (it.vendor.phone || it.vendor.company).toLowerCase();
      if (!map.has(key)) map.set(key, { ...it.vendor, offerings: [], aiRead: !!it.aiRead });
      if (it.offering && !map.get(key).offerings.some((o) => o.url === it.offering.url)) map.get(key).offerings.push(it.offering);
    }
    return [...map.values()];
  }

  // ── Product page ────────────────────────────────────────────────────────────────────────────
  async function saveThisPage(btn, forceAi) {
    const here = location.href.split('#')[0];
    if (forceAi) setStatus('The AI is reading this page', '', { code: 'ai.reading', state: 'running' });
    const parsed = forceAi ? await aiRead(document, here) : await readProduct(document, here);
    if (!parsed) {
      reportRun({ read: 1, failed: 1, readerBroken: true, url: location.href.split('#')[0], error: 'No supplier card found on a product page' });
      return setStatus('Could not read the supplier on this page. VentaIQ was told the site may have changed.', 'warn', { state: 'error' });
    }
    btn.disabled = true;
    setStatus(`Saving ${parsed.vendor.company}`, '', { state: 'running' });
    try {
      const result = await importVendors(groupByCompany([parsed]));
      reportRun({ read: 1, saved: (result.created || 0) + (result.updated || 0), skipped: result.skipped || 0, url: location.href.split('#')[0] });
      const d = describe(result);
      await markSeen([location.href.split('#')[0]]);
      return setStatus(d.msg, d.tone, { state: 'done' });
    } catch (err) {
      return setStatus(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ── List page ───────────────────────────────────────────────────────────────────────────────
  async function seenSet() {
    const { seen } = await store.get('seen');
    return new Set(Array.isArray(seen) ? seen : []);
  }
  async function markSeen(urls) {
    const s = await seenSet();
    for (const u of urls) s.add(u);
    // Keep the newest 20,000 so storage stays small.
    await store.set({ seen: [...s].slice(-20000) });
  }

  async function saveAll(btnStart, btnStop) {
    if (running) return;
    const st = await send({ type: 'status' });
    if (!st.ok || !st.data.connected) return setStatus('Not connected.', 'error');
    const { dailyLimit, delaySeconds } = st.data;
    let today = st.data.today;

    const seen = await seenSet();
    const links = site.listProductLinks(document).filter((u) => !seen.has(u));
    if (!links.length) return setStatus('Everything on this page is already saved. Go to the next page.', 'ok');

    running = true;
    stopRequested = false;
    btnStart.disabled = true;
    btnStop.disabled = false;
    let pending = [];
    let saved = 0;
    let read = 0;
    let unreadable = 0;
    let lastUnreadable = '';
    const flush = async () => {
      if (!pending.length) return;
      const vendors = groupByCompany(pending);
      const result = await importVendors(vendors);
      saved += (result.created || 0) + (result.updated || 0);
      await markSeen(pending.map((p) => p.offering?.url).filter(Boolean));
      pending = [];
    };

    try {
      for (const url of links) {
        if (stopRequested) break;
        if (today >= dailyLimit) {
          setStatus(`Daily limit of ${dailyLimit} pages reached. Continue tomorrow, or raise the limit in Settings.`, 'warn');
          break;
        }
        setStatus(`Reading ${read + 1} of ${links.length} (${saved} saved)`, '', { code: 'save.batch', vars: { done: read + 1, total: links.length, saved }, progress: { done: read + 1, total: links.length, saved } });
        const html = await (await fetch(url, { credentials: 'include' })).text();
        today = (await send({ type: 'countPages', n: 1 })).data?.today ?? today + 1;
        if (site.isChallenge(html)) {
          setStatus('The site is asking for a check. Open any product page, complete the check yourself, then press Save all again.', 'warn');
          break;
        }
        const parsed = await readProduct(new DOMParser().parseFromString(html, 'text/html'), url);
        read++;
        if (parsed) pending.push(parsed);
        else {
          unreadable++;
          lastUnreadable = url;
        }
        if (pending.length >= BATCH) await flush();
        // A person's pace: the set delay plus up to 4 random seconds.
        await sleep((delaySeconds + Math.random() * 4) * 1000);
      }
      await flush();
      // Three or more product pages in a row of a run that read nothing: the site probably changed.
      const broken = read >= 3 && unreadable >= 3 && unreadable === read;
      reportRun({
        read,
        saved,
        failed: unreadable,
        readerBroken: broken,
        url: broken ? lastUnreadable : undefined,
        error: broken ? 'No supplier card found on any product page of this run' : undefined,
      });
      running = false;
      if (!stopRequested && lastTone !== 'warn') {
        setStatus(`Done: read ${read} products, ${saved} saved. Go to the next page and press Save all again.`, 'ok');
      } else if (stopRequested) {
        setStatus(`Stopped: read ${read} products, ${saved} saved.`, 'ok');
      } else {
        // The run ended on a limit or a check: say it once more as the last line.
        setStatus(lastMsg, 'warn');
      }
    } catch (err) {
      running = false;
      setStatus(`${err.message} (read ${read}, saved ${saved})`, 'error');
    } finally {
      running = false;
      btnStart.disabled = false;
      btnStop.disabled = true;
    }
  }

  // ── List page of a detail recipe: rows into a data set, not vendors ─────────────────────────
  async function saveAllDetail(btnStart, btnStop) {
    if (running) return;
    const st = await send({ type: 'status' });
    if (!st.ok || !st.data.connected) return setStatus('Not connected.', 'error');
    const { dailyLimit, delaySeconds } = st.data;
    let today = st.data.today;
    const pageUrl = location.href.split('#')[0];
    // keyColumns is ['url'] (datasetKeyColumns in backend/src/modules/vendors/capture-recipe.util.ts),
    // and site.detail.maxPerRun falls back to DETAIL_DEFAULT_PER_RUN (100) there: keep them the same.
    const { rows, detailUrls, keyColumns } = site.linkRows(document, pageUrl);
    if (!rows.length) return setStatus('No product links on this site were found on this page.', 'warn');

    running = true;
    stopRequested = false;
    btnStart.disabled = true;
    btnStop.disabled = false;
    let done = 0;
    let merged = 0;
    let unreadable = 0;
    // Pages that opened but had none of the detail fields (a broken reader, not a page that failed to open).
    let noFields = 0;
    let pending = [];
    let ended = '';
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const flush = async () => {
      while (pending.length) {
        const items = pending.slice(0, 10);
        const res = await send({ type: 'saveDetail', key: site.key, items });
        if (!res.ok) throw new Error(res.error || 'Could not reach VentaIQ');
        merged += res.data.merged || 0;
        pending = pending.slice(items.length);
      }
    };
    try {
      setStatus(`Saving ${rows.length} products into the data set`);
      const saved = await send({ type: 'saveRows', key: site.key, label: site.name, site: location.host, url: pageUrl, keyColumns, rows, detailUrls });
      if (!saved.ok) throw new Error(saved.error || 'Could not reach VentaIQ');
      const added = saved.data.added || 0;
      const queue = (Array.isArray(saved.data.needDetail) ? saved.data.needDetail : []).filter((it) => it && it.rowKey && it.url).slice(0, site.detail.maxPerRun);
      for (const item of queue) {
        if (stopRequested) {
          ended = 'stopped';
          break;
        }
        if (today >= dailyLimit) {
          ended = 'limit';
          setStatus(`Daily limit of ${dailyLimit} pages reached. Continue tomorrow, or raise the limit in Settings.`, 'warn');
          break;
        }
        setStatus(`Details ${done + 1} of ${queue.length} (${added} new products, ${merged} with details)`, '', { code: 'detail.reading', vars: { done: done + 1, total: queue.length, row: '' }, progress: { done: done + 1, total: queue.length } });
        let read = await site.readDetailPage(item.url);
        // Only a real bot check stops; a product that hit one on an earlier run too is saved as blocked.
        if (read.challenge) {
          if (!(await site.botCheckAgain(item.rowKey, runId))) {
            ended = 'check';
            setStatus('The site is asking for a check. Open any product page, complete the check yourself, then press Save all again.', 'warn');
            break;
          }
          read = { error: 'Blocked by a bot check' };
        }
        today = (await send({ type: 'countPages', n: 1 })).data?.today ?? today + 1;
        done++;
        if (read.error) unreadable++;
        if (read.error && read.emptyColumns) noFields++;
        pending.push(read.error ? { rowKey: item.rowKey, url: item.url, error: read.error } : { rowKey: item.rowKey, url: item.url, values: read.values });
        if (pending.length >= 10) await flush();
        // A person's pace: the set delay plus up to 4 random seconds.
        if (done < queue.length) await sleep((delaySeconds + Math.random() * 4) * 1000);
      }
      await flush();
      const broken = done >= 3 && noFields === done;
      reportRun({
        kind: 'list',
        read: done,
        saved: added,
        failed: unreadable,
        readerBroken: broken,
        url: pageUrl,
        error: broken ? 'No detail fields found on any product page of this run' : undefined,
      });
      running = false;
      if (ended === 'stopped') setStatus(`Stopped: ${added} new products, details read for ${merged} of ${done}.`, 'ok');
      else if (!ended)
        setStatus(
          queue.length
            ? `Done: ${added} new products, details read for ${merged} of ${done}. Go to the next page and press Save all again.`
            : `Done: ${added} new products; every product here already has its details. Go to the next page.`,
          'ok',
        );
      else setStatus(lastMsg, 'warn');
    } catch (err) {
      await flush().catch(() => undefined);
      running = false;
      setStatus(`${err.message} (details read for ${merged} of ${done})`, 'error');
    } finally {
      running = false;
      btnStart.disabled = false;
      btnStop.disabled = true;
    }
  }

  // ── Commands from the panel (through the worker) ──────────────────────────────────────────
  // The old buttons took the button to switch off while they worked; a plain object stands in.
  const fake = () => ({ disabled: false });

  function info() {
    if (!site) return { site: false };
    const here = location.href.split('#')[0];
    const product = site.isProductPage(document);
    const detailMode = !!site.linkRows;
    const links = product ? 0 : detailMode ? site.linkRows(document, here).rows.length : site.listProductLinks(document).length;
    return { site: true, key: site.key || site.name, label: site.name, product, links, detailMode, running, importAs };
  }

  async function command(msg) {
    if (!site) throw new Error('This site has no reader yet. Use "Teach this site" first.');
    if (msg.type === 'saveInfo') return info();
    if (msg.type === 'saveStop') {
      stopRequested = true;
      if (running) setStatus('Stopping after this product', '', { code: 'save.stopping' });
      return { stopping: running };
    }
    const gate = await send({ type: 'captureGate' });
    if (gate.ok && gate.data.blocked) throw new Error(`This version (${gate.data.version}) is too old. Update VentaIQ Capture to ${gate.data.latest} from VentaIQ → Web capture.`);
    const st = await send({ type: 'status' });
    if (!st.ok || !st.data.connected) throw new Error('Not connected.');
    importAs = msg.importAs === 'lead' || msg.importAs === 'vendor' ? msg.importAs : st.data.importAs === 'lead' ? 'lead' : 'vendor';
    if (msg.type === 'saveHere') {
      if (!site.isProductPage(document) && !msg.ai) throw new Error('This page does not look like a supplier page. Try "Read this page with AI".');
      return saveThisPage(fake(), !!msg.ai);
    }
    if (msg.type === 'saveAllHere') {
      if (running) return { already: true };
      const detailMode = !!site.linkRows;
      const n = detailMode ? site.linkRows(document, location.href.split('#')[0]).rows.length : site.listProductLinks(document).length;
      if (!n) throw new Error('No product links were found on this page.');
      // Runs on its own; the panel follows it through the events.
      (detailMode ? saveAllDetail(fake(), fake()) : saveAll(fake(), fake())).catch((err) => setStatus(err.message, 'error'));
      return { started: true, total: n };
    }
    throw new Error('Unknown command.');
  }

  const ready = (async () => {
    // A site read by recipe gets its reader from VentaIQ first (recipe-boot.js).
    if (!window.VentaiqSite && window.__viqRecipeBoot) await window.__viqRecipeBoot();
    site = window.VentaiqSite || null;
  })().catch(() => undefined);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !['saveInfo', 'saveHere', 'saveAllHere', 'saveStop'].includes(msg.type)) return undefined;
    ready
      .then(() => command(msg))
      .then(
        (data) => sendResponse({ ok: true, data }),
        (err) => sendResponse({ ok: false, error: err?.message || String(err) }),
      );
    return true;
  });
})();
