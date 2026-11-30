// VentaIQ Capture 1.10.0 — Google Flow for the Video Studio, the worker side.
//
// VentaIQ's Studio queues B-roll clips for "Google Flow (your Chrome)". This runner pulls them over
// signed HTTP (/api/device/flow/*, the same device key and rules as browser hands), shows each batch
// in the panel as a confirm card (it spends the person's own Google AI plan credits, so only their
// own click on that card says yes), then makes one clip at a time in the Flow tab:
//   open Flow → signed in? → project → mode / model / shape → photos → prompt → Generate → wait
//   → download the MP4 → upload to VentaIQ → (thumbnail) → done
// Every step is a line in the job's log on VentaIQ and in the panel. A step that cannot find its
// control stops with `page_changed`; a Flow page that wants a sign-in stops with `signed_out` and the
// panel says "Sign in to Flow in Chrome". The runner never opens accounts.google.com, never types a
// password and never stores anything about the Google account.
//
// Generate is pressed at most once per job: the press is noted in storage.session first, so a worker
// that restarts in the middle only waits for the clip and never pays for it twice.
const VentaiqFlow = (() => {
  const KEY = 'viqFlow';
  const RUN = 'viqFlowRun';
  const ORIGINS = ['https://flow.google.com/*', 'https://labs.google/*', 'https://flow-content.google/*'];
  const PULL_MS = 60_000;
  // Pauses between steps (Flow animates its menus) and the waits. Specs shorten them (_test.timing).
  const T = { step: 1_200, short: 600, load: 60_000, generate: 8 * 60_000, poll: 5_000, settle: 1_500 };
  const MAX_BYTES = 120 * 1024 * 1024;
  const CHUNK = 1024 * 1024;

  let running = null;
  let stopAsked = false;
  let pulling = null;
  let lastPull = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const version = () => chrome.runtime.getManifest().version;
  const sget = async (k) => (await chrome.storage.session.get(k))[k];
  const sset = (k, v) => chrome.storage.session.set({ [k]: v });
  const flowErr = (code, message) => Object.assign(new Error(message || code), { code });

  async function allowed() {
    try {
      return await chrome.permissions.contains({ origins: ORIGINS });
    } catch {
      return false;
    }
  }

  async function call(path, body, opts = {}) {
    return VentaiqDeviceKey.signedFetch(path, body, { ...opts, headers: { 'x-viq-ext-version': version(), ...(opts.headers || {}) } });
  }

  // ───────── state for the panel ─────────
  async function state() {
    const s = (await sget(KEY)) || {};
    return { ...s, allowed: await allowed(), running: (await sget(RUN)) || null };
  }

  async function save(patch) {
    const s = (await sget(KEY)) || {};
    const next = { ...s, ...patch, at: Date.now() };
    await sset(KEY, next);
    tell();
    return next;
  }

  function tell() {
    try {
      if (typeof VentaiqBridge !== 'undefined') VentaiqBridge.panelPost({ type: 'flow' });
    } catch {
      // no panel
    }
  }

  function activity(job, text, st = 'running', extra = {}) {
    if (typeof VentaiqActivity === 'undefined') return;
    VentaiqActivity.emit({
      jobId: `flow:${job.id}`,
      kind: 'flow',
      code: `flow.${extra.code || 'step'}`,
      text,
      state: st,
      controls: st === 'running' ? ['stop'] : [],
      meta: { flowJobId: job.id },
    }).catch(() => undefined);
  }

  // ───────── pull ─────────
  async function pull(reason) {
    if (pulling) return pulling;
    pulling = (async () => {
      try {
        const dev = await VentaiqDeviceKey.current().catch(() => null);
        if (!dev) return save({ usable: false, paired: false, batches: [] });
        lastPull = Date.now();
        let r;
        try {
          r = (await call('/api/device/flow/pull', {})) || {};
        } catch (err) {
          const code = (err.body && err.body.code) || err.code || '';
          return save({ paired: true, usable: false, offCode: code || 'error', offText: String(err.message || '').slice(0, 200), batches: [] });
        }
        await save({
          paired: true,
          usable: r.usable === true,
          offCode: r.usable ? null : 'flow_off',
          dailyCap: r.dailyCap || 0,
          usedToday: r.usedToday || 0,
          thumbnails: r.thumbnails === true,
          notice: r.notice || '',
          batches: Array.isArray(r.batches) ? r.batches.slice(0, 10) : [],
          pulledFor: reason || null,
        });
        if (r.job && !running) {
          running = runJob(r.job, r.thumbnails === true).finally(() => {
            running = null;
            // The next queued job (one at a time).
            setTimeout(() => pull('next').catch(() => undefined), 2_000);
          });
        }
      } finally {
        pulling = null;
      }
    })();
    return pulling;
  }

  /** The person's own click on the confirm card (the panel passes only trusted clicks). */
  async function confirm(batchId) {
    if (!(await allowed())) throw flowErr('not_allowed', 'Allow Google Flow first.');
    const out = await call(`/api/device/flow/batches/${encodeURIComponent(batchId)}/confirm`, {});
    await pull('confirm');
    return out;
  }

  async function decline(batchId) {
    const out = await call(`/api/device/flow/batches/${encodeURIComponent(batchId)}/decline`, {});
    await pull('decline');
    return out;
  }

  async function stop() {
    stopAsked = true;
    const run = await sget(RUN);
    if (run && run.jobId) {
      await call(`/api/device/flow/jobs/${run.jobId}/finish`, { ok: false, code: 'stopped', message: 'Stopped in Chrome.' }).catch(() => undefined);
      await chrome.storage.session.remove(RUN);
    }
    tell();
    return { stopped: true };
  }

  // ───────── one job ─────────
  async function step(job, stepName, text) {
    activity(job, text);
    const run = (await sget(RUN)) || {};
    await sset(RUN, { ...run, jobId: job.id, step: stepName, text, at: Date.now() });
    tell();
    await call(`/api/device/flow/jobs/${job.id}/progress`, { step: stepName, text }).catch(() => undefined);
    if (stopAsked) throw flowErr('stopped', 'Stopped in Chrome.');
  }

  async function inPage(tabId, name, args) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['agent/flow-page.js'] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (n, a) => globalThis.VentaiqFlowPage.run(n, a),
      args: [name, args || {}],
    });
    const out = res && res.result;
    if (!out) throw flowErr('page_changed', `The Flow page did not answer (${name}).`);
    if (out.ok === false && out.code) throw flowErr(out.code, out.message);
    return out;
  }

  async function tabUrl(tabId) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw flowErr('stopped', 'The Flow tab was closed.');
    return tab.url || tab.pendingUrl || '';
  }

  /** A Flow tab: the one this runner used, any open Flow tab, or a new pinned one. */
  async function flowTab(run) {
    if (run && run.tabId) {
      const t = await chrome.tabs.get(run.tabId).catch(() => null);
      if (t && (VentaiqFlowPage.isFlowUrl(t.url) || VentaiqFlowPage.isSignInUrl(t.url))) return t.id;
    }
    const tabs = await chrome.tabs.query({ url: ['https://flow.google.com/*', 'https://labs.google/fx/*'] }).catch(() => []);
    const open = tabs.find((t) => VentaiqFlowPage.isFlowUrl(t.url));
    if (open) return open.id;
    const created = await chrome.tabs.create({ url: VentaiqFlowPage.FLOW_UI.startUrls[0], active: false, pinned: true });
    return created.id;
  }

  /** Waits for the page to be a signed-in Flow page (project or home); stops on a sign-in page. */
  async function waitReady(tabId, job) {
    const until = Date.now() + T.load;
    let last = null;
    while (Date.now() < until) {
      const url = await tabUrl(tabId);
      if (VentaiqFlowPage.isSignInUrl(url)) throw flowErr('signed_out', 'Sign in to Flow in Chrome.');
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === 'complete' && VentaiqFlowPage.isFlowUrl(url)) {
        last = await inPage(tabId, 'classify').catch(() => null);
        if (last && last.state === 'signed_out') throw flowErr('signed_out', 'Sign in to Flow in Chrome.');
        if (last && last.state === 'unavailable') throw flowErr('generation_failed', 'Google Flow is not available for this Google account here.');
        if (last && (last.state === 'project' || last.state === 'home')) return last;
      }
      await sleep(T.settle);
    }
    if (job) activity(job, 'The Flow page did not load.', 'running');
    throw flowErr('page_changed', 'The Flow page did not load or has changed.');
  }

  async function bytesOfRef(job, i) {
    const out = await call(`/api/device/flow/jobs/${job.id}/refs/${i}`, {}, { binary: true });
    const bytes = out.bytes;
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
    const mime = (out.mime || 'image/jpeg').split(';')[0];
    return { b64: btoa(bin), mime, name: `photo-${i + 1}.${mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg'}` };
  }

  /** The finished file: fetched by this worker (Flow's content host is allowed), else read in the page. */
  async function download(tabId, src) {
    if (/^https:\/\//i.test(src)) {
      try {
        const res = await fetch(src, { credentials: 'include' });
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length > MAX_BYTES) throw flowErr('download_failed', 'The clip is too big.');
          return { bytes: buf, mime: (res.headers.get('content-type') || '').split(';')[0] };
        }
      } catch (err) {
        if (err.code) throw err;
        // Not reachable from here: read it in the page.
      }
    }
    const parts = [];
    let offset = 0;
    let total = Infinity;
    let mime = '';
    while (offset < total) {
      const r = await inPage(tabId, 'readResult', { src, offset, size: CHUNK });
      total = r.total;
      mime = mime || r.mime;
      if (total > MAX_BYTES) throw flowErr('download_failed', 'The clip is too big.');
      const bin = atob(r.b64);
      const part = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) part[i] = bin.charCodeAt(i);
      if (!part.length) break;
      parts.push(part);
      offset += part.length;
    }
    const bytes = new Uint8Array(offset);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    return { bytes, mime: (mime || '').split(';')[0] };
  }

  const fileMime = (kind, mime, bytes) => {
    if (kind === 'image') return /^image\/(png|jpeg|webp)$/.test(mime) ? mime : 'image/jpeg';
    if (/^video\/(mp4|webm|quicktime)$/.test(mime)) return mime;
    // A WebM starts with the EBML header; anything else Flow serves is MP4 (VentaIQ checks the bytes).
    return bytes.length > 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3 ? 'video/webm' : 'video/mp4';
  };

  /** Settings, photos, prompt and one press of Generate; then waits for the new result. */
  async function make(tabId, job, opts) {
    const kind = opts.kind;
    await step(job, 'mode', kind === 'image' ? 'Picking Image in Flow.' : 'Picking Video in Flow.');
    await inPage(tabId, 'pickMode', { kind });
    await sleep(T.step);
    if (kind === 'video' && opts.mode !== 'text') {
      await inPage(tabId, 'pickReferenceMode', { mode: opts.mode });
      await sleep(T.step);
    }
    await step(job, 'model', `Picking the model (${opts.model}).`);
    await inPage(tabId, 'pickModel', { model: opts.model, optional: kind === 'image' });
    await sleep(T.step);
    await step(job, 'aspect', `Picking the shape ${job.aspect}.`);
    await inPage(tabId, 'pickAspect', { aspect: job.aspect });
    await sleep(T.short);
    await inPage(tabId, 'pickOne', {});
    if (kind === 'video') await inPage(tabId, 'pickDuration', { seconds: job.seconds });
    await inPage(tabId, 'closeMenu', {});
    await sleep(T.short);

    const refs = opts.refs || [];
    if (refs.length) {
      await step(job, 'refs', `Adding ${refs.length} product photo${refs.length === 1 ? '' : 's'}.`);
      if (opts.mode === 'frames') {
        for (const r of refs) {
          await inPage(tabId, 'attach', { files: [await bytesOfRef(job, r.index)], slot: r.role === 'last' ? 'last' : 'first' });
          await sleep(T.step * 2);
        }
      } else {
        const files = [];
        for (const r of refs) files.push(await bytesOfRef(job, r.index));
        const out = await inPage(tabId, 'attach', { files, slot: null });
        // A single-file input: the others one by one.
        if (!out.multiple) for (const f of files.slice(1)) await inPage(tabId, 'attach', { files: [f], slot: null }).catch(() => undefined);
      }
      // Wait for Flow to finish its own upload of the photos.
      for (let i = 0; i < 30; i++) {
        const p = await inPage(tabId, 'uploadsPending', {});
        if (!p.pending) break;
        await sleep(T.settle);
      }
    }

    await step(job, 'prompt', 'Typing the prompt.');
    const typed = await inPage(tabId, 'setPrompt', { text: opts.prompt });
    if (!typed.ok) throw flowErr('page_changed', 'The prompt could not be typed into Flow.');
    await sleep(T.short);

    const run = (await sget(RUN)) || {};
    const key = `${job.id}:${kind}`;
    let before = run.submitted && run.submitted[key] ? run.submitted[key].before : null;
    if (!before) {
      before = (await inPage(tabId, 'results', { kind })).sources || [];
      // Noted before the press: a restarted worker never presses Generate again for this job.
      await sset(RUN, { ...run, jobId: job.id, tabId, submitted: { ...(run.submitted || {}), [key]: { before, at: Date.now() } } });
      await step(job, 'generate', kind === 'image' ? 'Making the thumbnail in Flow.' : 'Starting the clip in Flow.');
      const pressed = await inPage(tabId, 'submit', {});
      if (!pressed.ok) throw flowErr('page_changed', 'The Flow Generate button stays off (the prompt or photos were not taken).');
    }
    const until = Date.now() + T.generate;
    let lastNote = 0;
    while (Date.now() < until) {
      await sleep(T.poll);
      if (stopAsked) throw flowErr('stopped', 'Stopped in Chrome.');
      const p = await inPage(tabId, 'progress', { kind, before });
      if (p.state === 'done') return p.src;
      if (p.state === 'failed') throw flowErr(p.code || 'generation_failed');
      if (Date.now() - lastNote > 30_000) {
        lastNote = Date.now();
        await step(job, 'wait', p.percent != null ? `Flow is making it: ${p.percent}%.` : 'Flow is making it.');
      }
    }
    throw flowErr('timeout', 'Google Flow took too long.');
  }

  async function upload(job, file, part) {
    await call(`/api/device/flow/jobs/${job.id}/upload?mimeType=${encodeURIComponent(file.mime)}&part=${part}`, { raw: file.bytes, contentType: 'application/octet-stream' });
  }

  async function runJob(job, thumbnails) {
    stopAsked = false;
    const prev = (await sget(RUN)) || {};
    await sset(RUN, { ...(prev.jobId === job.id ? prev : {}), jobId: job.id, step: 'open', at: Date.now() });
    try {
      if (!(await allowed())) throw flowErr('not_allowed', 'Allow Google Flow in the VentaIQ Capture panel first.');
      await step(job, 'open', 'Opening Google Flow in this Chrome.');
      const tabId = await flowTab(prev.jobId === job.id ? prev : null);
      await sset(RUN, { ...((await sget(RUN)) || {}), tabId });
      let page = await waitReady(tabId, job);
      await step(job, 'signed_in', 'Signed in to Flow.');
      if (page.state === 'home') {
        await step(job, 'project', 'Making a new Flow project.');
        await inPage(tabId, 'newProject', {});
        await sleep(T.settle * 2);
        page = await waitReady(tabId, job);
        if (page.state !== 'project') throw flowErr('page_changed', 'The new Flow project did not open.');
      }
      if (!job.hasResult) {
        const src = await make(tabId, job, { kind: job.kind === 'image' ? 'image' : 'video', mode: job.mode, model: job.kind === 'image' ? 'nano-banana' : job.model, prompt: job.prompt, refs: job.refs || [] });
        await step(job, 'download', 'Downloading the finished file.');
        const got = await download(tabId, src);
        if (!got.bytes.length) throw flowErr('download_failed');
        const file = { bytes: got.bytes, mime: fileMime(job.kind, got.mime, got.bytes) };
        await step(job, 'upload', `Sending it to VentaIQ (${Math.round(file.bytes.length / 1024)} KB).`);
        await upload(job, file, 'main').catch((err) => {
          throw flowErr('upload_failed', err.message);
        });
      }
      if (thumbnails && job.kind === 'video') {
        // Best effort: a thumbnail that fails never fails the clip.
        try {
          await step(job, 'thumbnail', 'Making a thumbnail with Nano Banana.');
          const src = await make(tabId, job, { kind: 'image', mode: 'text', model: 'nano-banana', prompt: `Thumbnail still for a short video: ${job.prompt}`, refs: [] });
          const got = await download(tabId, src);
          if (got.bytes.length) await upload(job, { bytes: got.bytes, mime: fileMime('image', got.mime, got.bytes) }, 'thumbnail');
        } catch (err) {
          if (err.code === 'stopped') throw err;
          await call(`/api/device/flow/jobs/${job.id}/progress`, { step: 'thumbnail', text: `No thumbnail: ${String(err.message || err.code).slice(0, 120)}` }).catch(() => undefined);
        }
      }
      await call(`/api/device/flow/jobs/${job.id}/finish`, { ok: true });
      activity(job, 'Done: the clip is in the Studio.', 'done', { code: 'done' });
      await save({ lastError: null });
    } catch (err) {
      const code = err.code || 'generation_failed';
      const message = String(err.message || code).slice(0, 300);
      await call(`/api/device/flow/jobs/${job.id}/finish`, { ok: false, code, message }).catch(() => undefined);
      activity(job, code === 'signed_out' ? 'Sign in to Flow in Chrome, then try again.' : message, 'failed', { code: 'failed' });
      await save({ lastError: { code, message, at: Date.now(), jobId: job.id } });
    } finally {
      await chrome.storage.session.remove(RUN).catch(() => undefined);
      tell();
    }
  }

  /** The viqFlow alarm and the socket's `cmd` nudge. */
  function tick(reason) {
    if (!running && Date.now() - lastPull > 5_000) pull(reason).catch(() => undefined);
  }

  function startAlarm() {
    chrome.alarms.create('viqFlow', { periodInMinutes: 1 });
  }
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === 'viqFlow') tick('alarm');
  });

  return { ORIGINS, PULL_MS, state, pull, confirm, decline, stop, tick, startAlarm, allowed, _test: { runJob, make, download, fileMime, timing: (t) => Object.assign(T, t) } };
})();
