// VentaIQ Capture 1.8.0 — runs one browser-hands command (WS8 plan §6, §7a, §10).
// Default path: chrome.scripting.executeScript in the ISOLATED world (agent/page-agent.js), top frame
// only. With the optional Chrome debugger on (side panel), clicks and typing use Chrome's own input
// events (agent/cdp.js) after the same checks.
//
// Before every command, in this order (the extension's own rules win over anything the server sends):
//   1. attended: the side panel is open (viq-panel port) and a local click started or extended this
//      session within 30 minutes, and the command is for this session; else `unattended`
//   2. the tab belongs to the session, and VentaIQ may see it (site allowed in Chrome)
//   3. never-touch on the tab's real address → `blocked_origin`
//   4. the tab's real origin equals the command's origin → else `origin_mismatch`
//   5. guide-only / own-app sites: look-only tools only → `guide_only`
//   6. approve-every-step sites: an acting step without an approved hold → `needs_approval`
//   7. in the page, in the same tick as the act: fingerprint (else re-find by role + name, §7a), the
//      field rule (never password / OTP / card / UPI / IBAN / Aadhaar / PAN / file), the commit rule
//      (a commit without an approved hold → `needs_approval`)
// A forged "approved" flag from the server changes none of this: only `holdId` marks an approved
// step, and it never lifts rules 1–5 or the field rule.
const VentaiqExecutor = (() => {
  const AGENT = 'agent/page-agent.js';
  const ACTIONS = { browser_click: 'click', browser_type: 'type', browser_select: 'select' };
  const SUPPORTED = new Set([
    'browser_open_tab',
    'browser_read_page',
    'browser_screenshot',
    'browser_scroll',
    'browser_wait_for',
    'browser_click',
    'browser_type',
    'browser_select',
    'browser_run_recipe',
    'browser_highlight',
    'browser_hand_over',
  ]);
  const MAX_TABS = 3;
  const SHOT_MAX_BYTES = 600 * 1024;
  const ATTENDED_MS = 30 * 60_000;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (v, max = 300) =>
    String(v == null ? '' : v)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  function timeoutFor(tool, requested) {
    const cap = tool === 'browser_run_recipe' ? 120_000 : tool === 'browser_open_tab' || tool === 'browser_wait_for' ? 60_000 : 30_000;
    const n = Number(requested);
    if (Number.isFinite(n) && n > 0) return Math.min(Math.round(n), cap);
    // Same as the server's cmdTimeoutFor: a recipe or a new tab gets its whole cap.
    return tool === 'browser_run_recipe' || tool === 'browser_open_tab' ? cap : Math.min(30_000, cap);
  }

  const normOrigin = (o) => {
    try {
      return new URL(String(o)).origin;
    } catch {
      return '';
    }
  };

  const fail = (error, message, data) => ({ ok: false, error, message, ...(data ? { data } : {}) });
  const ok = (data, extra = {}) => ({ ok: true, data, ...extra });

  const MSG = {
    unattended: 'The VentaIQ side panel is closed, or nobody clicked in it in the last 30 minutes. Nothing was done.',
    stopped: 'The person pressed Stop. Nothing more was done.',
    blocked: 'VentaIQ never works on this site (banking, payments, mail, passwords, government ID or browser pages). Hand this step to the person.',
    guide: 'This site is guide-only: show the person with browser_highlight instead.',
    mismatch: 'The tab is not on the origin this step was made for. Read the page again.',
    secret:
      'VentaIQ never types into, clicks or selects password, OTP, card, UPI, IBAN, Aadhaar, PAN or file fields. Hand this step to the person with browser_hand_over.',
    commit: 'This submits or commits. Call again with commit:true, fp, snap and screenshotId.',
    every: 'Every step on this site waits for the person. Call again with commit:true, fp, snap and screenshotId.',
    stale: 'The page changed since this step was approved. Nothing was clicked; the person is asked again.',
    staleRef: 'The page changed: read it again with browser_read_page.',
    notAllowed: (o) => `VentaIQ is not allowed on ${o || 'this site'} yet. The person must press Allow in the side panel; then try again.`,
  };

  // ───────── page calls ─────────
  async function page(tabId, fn, arg) {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, world: 'ISOLATED', files: [AGENT] });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      args: [fn, arg == null ? {} : arg],
      func: async (name, a) => {
        try {
          const agent = globalThis.__viqAgent;
          if (!agent || typeof agent[name] !== 'function') return { __err: 'agent_missing' };
          return await agent[name](a);
        } catch (e) {
          return { __err: String((e && e.message) || e) };
        }
      },
    });
    const res = r ? r.result : undefined;
    if (res && res.__err) throw new Error(res.__err);
    return res;
  }

  async function waitLoad(tabId, timeoutMs) {
    const until = Date.now() + timeoutMs;
    await sleep(300);
    while (Date.now() < until) {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (!t) return null;
      if (t.status === 'complete') return t;
      await sleep(300);
    }
    return chrome.tabs.get(tabId).catch(() => null);
  }

  async function hasHost(origin) {
    try {
      return await chrome.permissions.contains({ origins: [`${origin}/*`] });
    } catch {
      return false;
    }
  }

  const mapPageError = (r) => {
    if (!r) return fail('failed', 'The page did not answer.');
    if (r.error === 'origin_mismatch') return fail('origin_mismatch', MSG.mismatch, { origin: r.origin });
    if (r.error === 'stale') return fail('stale', MSG.staleRef, { reason: r.why || 'stale_ref' });
    if (r.error) return fail('failed', clean(r.why || r.error, 200), { reason: r.why || r.error });
    return null;
  };

  // ───────── screenshots ─────────
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function scale(dataUrl, max, quality) {
    const blob = await (await fetch(dataUrl)).blob();
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    return { bytes: new Uint8Array(await out.arrayBuffer()), width: w, height: h };
  }

  /** Blur secret fields, take a JPEG (≤1280 px, ≤600 KB), restore in finally, upload. */
  async function capture(tab, cmd, ctx, purpose) {
    const cdpOk = await ctx.useCdp(tab.id);
    if (!tab.active && !cdpOk) throw Object.assign(new Error('tab_not_visible'), { reason: 'tab_not_visible' });
    let blurred = 0;
    let shot;
    let thumb;
    try {
      const b = await page(tab.id, 'blur');
      blurred = (b && b.blurredFields) || 0;
      const dataUrl = tab.active
        ? await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 60 })
        : `data:image/jpeg;base64,${await VentaiqCdp.screenshot(tab.id)}`;
      shot = await scale(dataUrl, 1280, 0.6);
      if (shot.bytes.length > SHOT_MAX_BYTES) shot = await scale(dataUrl, 1024, 0.45);
      if (shot.bytes.length > SHOT_MAX_BYTES) shot = await scale(dataUrl, 800, 0.35);
      thumb = await scale(dataUrl, 240, 0.5);
    } finally {
      await page(tab.id, 'unblur').catch(() => undefined);
    }
    const up = await ctx.upload(shot.bytes, { idemKey: cmd.idemKey, blurred, width: shot.width, height: shot.height, origin: normOrigin(tab.url), ...(purpose ? { purpose } : {}) });
    if (up && up.screenshotId) await ctx.saveThumb(up.screenshotId, `data:image/jpeg;base64,${b64(thumb.bytes)}`);
    return { screenshotId: up && up.screenshotId, blurredFields: blurred, width: shot.width, height: shot.height };
  }

  /** purpose 'step': the picture after a done step (VentaIQ refuses it when screenshots is holds_only). */
  async function safeCapture(tab, cmd, ctx, purpose) {
    try {
      return await capture(tab, cmd, ctx, purpose);
    } catch {
      return {};
    }
  }

  // ───────── the checks before a command ─────────
  /** Steps 2–6 of the header. Returns a failure, or {real, rule} when the tab may be used. */
  async function checkTab(tab, cmd, tool, ctx) {
    const org = ctx.orgRules();
    const expected = normOrigin((cmd.args && cmd.args.origin) || (cmd.target && cmd.target.origin));
    if (!tab.url) {
      if (expected) await ctx.card({ kind: 'allow_site', origin: expected });
      return { fail: fail('failed', MSG.notAllowed(expected), { reason: 'site_not_allowed', origin: expected || null }) };
    }
    const rule = VentaiqSiteRules.ruleFor(tab.url, org);
    if (rule.rule === 'never') return { fail: fail('blocked_origin', MSG.blocked) };
    const real = normOrigin(tab.url);
    if (!expected || expected !== real) return { fail: fail('origin_mismatch', MSG.mismatch, { origin: real }) };
    if (!(await hasHost(real))) {
      await ctx.card({ kind: 'allow_site', origin: real });
      return { fail: fail('failed', MSG.notAllowed(real), { reason: 'site_not_allowed', origin: real }) };
    }
    const site = VentaiqSiteRules.browserToolAllowedOnSite(tool, tab.url, org);
    if (!site.allowed) return { fail: fail(site.reason, site.reason === 'blocked_origin' ? MSG.blocked : MSG.guide) };
    if (site.mustAsk && ACTIONS[tool] && (cmd.kind || 'tool') === 'tool' && !cmd.holdId) {
      return { fail: fail('needs_approval', MSG.every, { reason: 'approve_every_step' }), mustAsk: true };
    }
    return { real, rule: rule.rule };
  }

  // ───────── tools ─────────
  async function openTab(cmd, a, ctx) {
    const args = cmd.args || {};
    const org = ctx.orgRules();
    let u;
    try {
      u = new URL(String(args.url || ''));
    } catch {
      return fail('failed', 'Not a web address.', { reason: 'bad_url' });
    }
    if (VentaiqSiteRules.ruleFor(u.href, org).rule === 'never') return fail('blocked_origin', MSG.blocked);
    const origin = u.origin;
    if (!(await hasHost(origin))) {
      await ctx.card({ kind: 'allow_site', origin });
      return fail('failed', MSG.notAllowed(origin), { reason: 'site_not_allowed', origin });
    }
    let tab = null;
    if (args.reuse) {
      for (const id of a.session.tabs) {
        const t = await chrome.tabs.get(id).catch(() => null);
        if (t && t.url && normOrigin(t.url) === origin) {
          tab = t;
          break;
        }
      }
    }
    if (tab) {
      await chrome.tabs.update(tab.id, { url: u.href, active: true });
    } else {
      const live = [];
      for (const id of a.session.tabs) if (await chrome.tabs.get(id).catch(() => null)) live.push(id);
      if (live.length >= MAX_TABS) return fail('failed', 'A helper session may use at most 3 tabs. Reuse one with reuse:true.', { reason: 'tab_limit' });
      tab = await chrome.tabs.create({ windowId: a.session.windowId, url: u.href, active: true });
      await ctx.addTab(tab.id);
    }
    const done = (await waitLoad(tab.id, 45_000)) || (await chrome.tabs.get(tab.id).catch(() => null));
    if (!done) return fail('failed', 'The tab was closed.', { reason: 'tab_closed' });
    const finalUrl = done.url || '';
    if (!finalUrl) return fail('failed', 'The page moved to a site VentaIQ is not allowed on. Nothing was read there.', { reason: 'redirected_unknown', tabId: tab.id });
    if (VentaiqSiteRules.ruleFor(finalUrl, org).rule === 'never') return fail('blocked_origin', 'The page went to a site VentaIQ never touches. Nothing was read there.');
    return ok({ tabId: tab.id, origin: normOrigin(finalUrl), url: finalUrl, title: clean(done.title, 200) }, { origin: normOrigin(finalUrl), tabId: tab.id });
  }

  async function handOver(cmd, ctx) {
    const args = cmd.args || {};
    const checklist = (Array.isArray(args.checklist) ? args.checklist : []).slice(0, 8).map((c) => clean(c, 160)).filter(Boolean);
    await ctx.card({ kind: 'your_turn', taskId: cmd.taskId || null, message: clean(args.message, 300), checklist });
    return ok({ shown: true }, { origin: normOrigin(args.origin || (cmd.target && cmd.target.origin)) || '' });
  }

  async function acting(cmd, tab, real, ctx) {
    const args = cmd.args || {};
    const action = ACTIONS[cmd.tool];
    if (action === 'type' && String(args.text == null ? '' : args.text).length > 2000) return fail('failed', 'Text is longer than 2000 characters.', { reason: 'too_long' });
    const spec = {
      origin: real,
      action,
      snapshotId: args.snapshotId,
      ref: args.ref,
      text: args.text,
      clear: args.clear !== false,
      submit: !!args.submit,
      value: args.value,
      label: args.label,
      expectedFp: cmd.expectedFp || args.fp || null,
      expectedSnap: cmd.expectedSnap || args.snap || null,
      expectedTarget: cmd.expectedTarget || args.target || null,
      approved: !!cmd.holdId,
    };
    const cdp = action !== 'select' && (await ctx.useCdp(tab.id));
    let r = await page(tab.id, 'act', { ...spec, dryRun: cdp });
    let reopened = false;
    // §7a: an approved step whose page changed: reopen the hold's page and find the target again by
    // role and name. Never a blind click.
    if (r && r.stale && cmd.holdId && spec.expectedTarget && spec.expectedTarget.url && normOrigin(spec.expectedTarget.url) === real) {
      reopened = true;
      await chrome.tabs.update(tab.id, { url: spec.expectedTarget.url });
      const again = await waitLoad(tab.id, 20_000);
      await sleep(500);
      if (!again || !again.url || normOrigin(again.url) !== real || VentaiqSiteRules.ruleFor(again.url, ctx.orgRules()).rule === 'never') {
        r = { stale: true, why: 'page_gone' };
      } else {
        r = await page(tab.id, 'act', { ...spec, snapshotId: null, ref: null, expectedFp: null, expectedSnap: null, dryRun: cdp });
      }
    }
    const pageErr = r && r.error ? mapPageError(r) : null;
    if (pageErr) return pageErr;
    if (r && r.refused) return fail('failed', MSG.secret, { reason: 'secret_field', kind: r.kind });
    const now = (await chrome.tabs.get(tab.id).catch(() => null)) || tab;
    if (r && r.needsApproval) {
      await page(tab.id, 'outline', { snapshotId: args.snapshotId, ref: args.ref }).catch(() => undefined);
      const shot = await safeCapture(now, cmd, ctx);
      await page(tab.id, 'removeOutline').catch(() => undefined);
      return fail('needs_approval', MSG.commit, { fp: r.fp, snap: r.snap, why: r.commit && r.commit.why, screenshotId: shot.screenshotId || null, target: r.target, tfp: r.tfp, field: r.field });
    }
    if (!r || r.stale) {
      const shot = await safeCapture(now, cmd, ctx);
      return fail('stale', cmd.holdId ? MSG.stale : MSG.staleRef, { reason: (r && r.why) || 'stale_ref', reopened, screenshotId: shot.screenshotId || null });
    }
    if (ctx.stopped()) return fail('stopped', MSG.stopped);
    const before = now.url;
    if (r.ready && cdp) {
      // Checks passed in the page; Chrome's own input events do the act, right after one more check
      // of the same element (the page may move another control under the point, or move the focus
      // to another field, between the dry run and the input).
      const check = await page(tab.id, 'cdpCheck', { token: r.cdpToken, origin: real, clear: action === 'type' && spec.clear }).catch(() => null);
      if (!check || !check.ok) {
        if (check && check.why === 'secret_field') return fail('failed', MSG.secret, { reason: 'secret_field', kind: check.kind });
        const shot = await safeCapture(now, cmd, ctx);
        return fail('stale', cmd.holdId ? MSG.stale : MSG.staleRef, { reason: (check && check.why) || 'changed', reopened, screenshotId: shot.screenshotId || null });
      }
      if (action === 'click') {
        await VentaiqCdp.click(tab.id, check.x, check.y);
      } else {
        await VentaiqCdp.insertText(tab.id, String(args.text == null ? '' : args.text));
        if (spec.submit) await VentaiqCdp.pressEnter(tab.id);
      }
    }
    await sleep(600);
    const after = (await chrome.tabs.get(tab.id).catch(() => null)) || now;
    const navigated = !!after.url && after.url !== before;
    let screenshotId = null;
    if (ctx.settings().screenshots !== 'holds_only' && after.url && VentaiqSiteRules.ruleFor(after.url, ctx.orgRules()).rule !== 'never') {
      screenshotId = (await safeCapture(after, cmd, ctx, 'step')).screenshotId || null;
    }
    const data =
      action === 'click'
        ? { navigated, url: after.url || null, changed: navigated || r.matched === 'refound', matched: r.matched }
        : action === 'type'
          ? { typed: true, matched: r.matched }
          : { selected: true, matched: r.matched };
    // _label is for the panel's step list only (never posted: see resultBody in bridge.js).
    return ok(data, { origin: real, tabId: tab.id, fp: r.fp, _label: r.label, ...(screenshotId ? { screenshotId } : {}) });
  }

  /**
   * A look-only check before an acting step (the server sends it with tool browser_read_page). Two forms:
   *   {snapshotId, ref}: the element now (ProbeData: fp, snap, commit, field, role, name, formFields…)
   *   {find:{role, name}, reload?}: §7a after approval — reload the hold's page (same origin only),
   *     find the element again by role and name; {found:false} when it is gone or not unique.
   */
  async function probe(cmd, tab, real, ctx) {
    const args = cmd.args || {};
    const action = ACTIONS[cmd.tool] || (['click', 'type', 'select'].includes(args.action) ? args.action : 'click');
    const spec = { origin: real, action, submit: !!args.submit, text: args.text, value: args.value, label: args.label, outline: true };
    let r;
    if (args.find && typeof args.find === 'object') {
      let here = tab;
      if (args.reload) {
        if (normOrigin(args.reload) !== real) return fail('origin_mismatch', MSG.mismatch, { origin: real });
        if (VentaiqSiteRules.ruleFor(String(args.reload), ctx.orgRules()).rule === 'never') return fail('blocked_origin', MSG.blocked);
        await chrome.tabs.update(tab.id, { url: String(args.reload) });
        here = await waitLoad(tab.id, 20_000);
        await sleep(500);
        if (!here || !here.url || normOrigin(here.url) !== real) return fail('origin_mismatch', MSG.mismatch, { origin: here && here.url ? normOrigin(here.url) : null });
      }
      r = await page(tab.id, 'find', { ...spec, role: args.find.role, name: args.find.name });
    } else {
      r = await page(tab.id, 'probe', { ...spec, snapshotId: args.snapshotId, ref: args.ref });
    }
    const err = r && r.error ? mapPageError(r) : null;
    if (err) {
      await page(tab.id, 'removeOutline').catch(() => undefined);
      return err;
    }
    if (r.found !== false && action === 'click' && (await ctx.useCdp(tab.id)) && (await VentaiqCdp.hasBeforeUnload(tab.id)) && !r.commit.reasons.includes('beforeunload')) {
      const reasons = [...r.commit.reasons, 'beforeunload'];
      r.commit = { is: true, why: reasons.join(','), reasons };
    }
    let shot = {};
    try {
      shot = await safeCapture(tab, cmd, ctx);
    } finally {
      await page(tab.id, 'removeOutline').catch(() => undefined);
    }
    return ok({ ...r, screenshotId: shot.screenshotId || null }, { origin: real, tabId: tab.id, fp: r.fp, _label: r.label, ...(shot.screenshotId ? { screenshotId: shot.screenshotId } : {}) });
  }

  /**
   * The saved list recipe's rows on up to `maxPages` pages of this tab, pressing the recipe's own Next
   * control (the same rule as clickInPage) at a person's pace. `live()` false stops paging;
   * `beforePage()` false (a page cap) stops before reading the next page; `afterPage()` counts it.
   */
  async function readListPages(tab, real, host, recipe, maxPages, hooks) {
    const live = hooks.live;
    const columns = (recipe.list.columns || []).map((c) => c.name);
    const pages = [];
    const filled = new Set();
    let challenge = false;
    let capped = false;
    const readPage = async () => {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, world: 'ISOLATED', files: ['sites/recipe-reader.js'] });
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: 'ISOLATED',
        args: [recipe],
        func: (rec) => {
          const site = window.__viqMakeSite(rec);
          if (site.isChallenge(document.documentElement.outerHTML)) return { challenge: true };
          const r = site.listRowsWithDetail ? site.listRowsWithDetail(document, location.href) : { rows: site.listRows(document, location.href) };
          return { ...r, next: site.nextControl ? !!site.nextControl(document) : false, url: location.href };
        },
      });
      return (res && res.result) || {};
    };
    while (pages.length < maxPages && live()) {
      if (hooks.beforePage && !(await hooks.beforePage())) {
        capped = true;
        break;
      }
      const read = await readPage();
      if (read.challenge) {
        challenge = true;
        break;
      }
      const rows = Array.isArray(read.rows) ? read.rows : [];
      if (!rows.length) {
        if (!pages.length) pages.push({ url: read.url, rows: [] });
        break;
      }
      for (const r of rows) for (const c of columns) if (r[c]) filled.add(c);
      pages.push({ url: read.url, rows, ...(Array.isArray(read.detailUrls) ? { detailUrls: read.detailUrls } : {}) });
      if (hooks.afterPage) await hooks.afterPage();
      if (!read.next || pages.length >= maxPages || !live()) break;
      const first = JSON.stringify(rows[0]);
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: 'MAIN',
        args: [recipe.list.next, host],
        func: (sel, expectedHost) => {
          if (location.hostname.toLowerCase() !== expectedHost) return false;
          const el = document.querySelector(sel);
          if (!el) return false;
          el.scrollIntoView({ block: 'center' });
          el.click();
          return true;
        },
      });
      const until = Date.now() + 20_000;
      let moved = false;
      while (Date.now() < until && live()) {
        await sleep(800);
        const t = await chrome.tabs.get(tab.id).catch(() => null);
        if (!t || !t.url || normOrigin(t.url) !== real) return { fail: fail('origin_mismatch', MSG.mismatch) };
        if (t.status !== 'complete') continue;
        const peek = await readPage().catch(() => ({}));
        if (Array.isArray(peek.rows) && peek.rows.length && JSON.stringify(peek.rows[0]) !== first) {
          moved = true;
          break;
        }
      }
      if (!moved) break;
      // A person's pace between pages.
      await sleep(8000 + Math.round(Math.random() * 4000));
    }
    // A page with no rows read (the empty first page) is kept only for the counts below.
    const withRows = pages.filter((p) => p.rows.length);
    return { pages: withRows, firstPageRows: pages.length ? pages[0].rows.length : 0, read: pages.length, emptyColumns: columns.filter((c) => !filled.has(c)), challenge, capped };
  }

  /**
   * browser_run_recipe: reads the saved list recipe's rows on up to 5 pages (pressing the recipe's
   * own Next control) and returns them to VentaIQ, which saves them into the data set and gives the
   * model counts only. The recipe comes with the command (args.recipe) or from the cached sources; it
   * must be for this tab's host, and never runs on a never-touch or guide-only site.
   */
  async function runRecipe(cmd, tab, real, ctx) {
    const args = cmd.args || {};
    const host = new URL(tab.url).hostname.toLowerCase();
    const why = VentaiqSiteRules.hostBlockReason(host, ctx.orgRules());
    if (why) return fail('guide_only', why);
    const key = String(args.recipeKey || '').toLowerCase();
    const sent = args.recipe && typeof args.recipe === 'object' ? args.recipe : null;
    const recipe = sent && (sent.hosts || []).map((h) => String(h).toLowerCase()).includes(host) ? { key, ...sent } : await ctx.recipeByKey(key, host);
    if (!recipe || !recipe.list) return fail('failed', 'There is no list recipe with that key for this site.', { reason: 'no_recipe' });
    if ((recipe.hosts || []).some((h) => VentaiqSiteRules.hostBlockReason(h, ctx.orgRules()))) return fail('guide_only', MSG.guide);
    const maxPages = Math.max(1, Math.min(5, Math.round(Number(args.maxPages) || 1)));
    // Stop paging before the time limit, so a late recipe never keeps clicking Next after the
    // server has given up on it.
    const deadline = Date.now() + timeoutFor('browser_run_recipe', args.timeoutMs) - 5_000;
    const out = await readListPages(tab, real, host, recipe, maxPages, {
      live: () => !ctx.stopped() && Date.now() < deadline,
      afterPage: () => ctx.countPages(1),
    });
    if (out.fail) return out.fail;
    return ok(
      { datasetKey: recipe.key || key, pages: out.pages, emptyColumns: out.emptyColumns, ...(out.challenge ? { challenge: true } : {}) },
      { origin: real, tabId: tab.id },
    );
  }

  // ───────── scheduled capture reads (kind `schedule`, unattended) ─────────
  const SCHEDULE_MS = 12 * 60_000;
  const TZ = 'Asia/Kolkata';
  const minutesIST = (now) => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    return (Number(parts.find((p) => p.type === 'hour').value) % 24) * 60 + Number(parts.find((p) => p.type === 'minute').value);
  };
  const hhmm = (v, dflt) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || ''));
    return m ? (Number(m[1]) % 24) * 60 + Number(m[2]) : dflt;
  };
  /** Quiet hours (India time); a range across midnight (21:00–08:00) works too. */
  function inQuietHours(now, quiet) {
    const from = hhmm(quiet && quiet.from, 21 * 60);
    const to = hhmm(quiet && quiet.to, 8 * 60);
    if (from === to) return false;
    const t = minutesIST(now);
    return from < to ? t >= from && t < to : t >= from || t < to;
  }
  const dayIST = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);

  /** One page of the per-site daily cap (storage.local, India day), or false when it is used up. */
  async function takeSchedulePage(host, cap) {
    const day = dayIST(new Date());
    const { viqSchedPages } = await chrome.storage.local.get('viqSchedPages');
    const st = viqSchedPages && viqSchedPages.day === day ? viqSchedPages : { day, hosts: {} };
    const used = Number(st.hosts[host]) || 0;
    if (used >= cap) return false;
    st.hosts[host] = used + 1;
    await chrome.storage.local.set({ viqSchedPages: st });
    return true;
  }

  /** The pinned background tab scheduled reads use (opened once, reused; never the person's tabs). */
  async function scheduleTab(url) {
    const { viqSchedTabId } = await chrome.storage.session.get('viqSchedTabId');
    let tab = viqSchedTabId ? await chrome.tabs.get(viqSchedTabId).catch(() => null) : null;
    if (tab) await chrome.tabs.update(tab.id, { url });
    else {
      tab = await chrome.tabs.create({ url, pinned: true, active: false });
      await chrome.storage.session.set({ viqSchedTabId: tab.id });
    }
    return waitLoad(tab.id, 45_000);
  }

  /**
   * A scheduled capture read (VentaIQ → Web capture → Schedules): no AI, no typing, read-only, no
   * attended session. It runs only on a saved recipe's site that the person allowed in Chrome, never
   * on a never-touch, guide-only or approve-every-step site, outside the quiet hours and within the
   * per-site daily page cap. Answer: VentaIQ's ScheduleDeviceResult (rows / detail, pages, checks).
   */
  async function runSchedule(cmd, ctx) {
    const args = cmd.args || {};
    const kind = args.kind === 'detail' ? 'detail' : args.kind === 'list' ? 'list' : String(args.kind || '');
    if (kind === 'lookup') return fail('failed', 'A scheduled phone lookup runs as a phone lookup job (Browser hands → Phone lookup), not from a schedule.', { reason: 'not_supported' });
    if (kind !== 'list' && kind !== 'detail') return fail('failed', 'Unknown scheduled read.', { reason: 'bad_kind' });
    if (ctx.stopped()) return fail('stopped', MSG.stopped);
    const limits = args.limits || {};
    if (inQuietHours(new Date(), limits.quietHours)) return fail('failed', 'quiet_hours', { reason: 'quiet_hours' });
    let u;
    try {
      u = new URL(String(args.url || ''));
    } catch {
      return fail('failed', 'Not a web address.', { reason: 'bad_url' });
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('failed', 'Not a web address.', { reason: 'bad_url' });
    const org = ctx.orgRules();
    const host = u.hostname.toLowerCase();
    const site = VentaiqSiteRules.browserToolAllowedOnSite('browser_run_recipe', u.href, org);
    if (!site.allowed) return fail(site.reason, site.reason === 'blocked_origin' ? MSG.blocked : MSG.guide);
    if (site.mustAsk || VentaiqSiteRules.hostBlockReason(host, org)) return fail('guide_only', MSG.guide);
    const recipe = await ctx.recipeByKey(String(args.recipeKey || '').toLowerCase(), host);
    if (!recipe || (kind === 'list' ? !recipe.list : !recipe.detail)) return fail('failed', `There is no ${kind} recipe with that key for this site.`, { reason: 'no_recipe' });
    if ((recipe.hosts || []).some((h) => VentaiqSiteRules.hostBlockReason(h, org))) return fail('guide_only', MSG.guide);
    if (!(await hasHost(u.origin))) return fail('failed', MSG.notAllowed(u.origin), { reason: 'site_not_allowed', origin: u.origin });
    const cap = Math.max(1, Math.min(500, Math.round(Number(limits.pagesPerSitePerDay) || 60)));
    if (!(await takeSchedulePage(host, cap))) return fail('failed', 'site_page_cap', { reason: 'site_page_cap' });
    const tab = await scheduleTab(u.href);
    if (!tab || !tab.url) return fail('failed', 'The page did not open.', { reason: 'tab_closed' });
    // A redirect: read only on the recipe's own sites, never on a blocked one.
    const real = normOrigin(tab.url);
    const atHost = new URL(tab.url).hostname.toLowerCase();
    if (VentaiqSiteRules.ruleFor(tab.url, org).rule === 'never') return fail('blocked_origin', MSG.blocked);
    if (!(recipe.hosts || []).map((h) => String(h).toLowerCase()).includes(atHost) || VentaiqSiteRules.hostBlockReason(atHost, org))
      return fail('origin_mismatch', MSG.mismatch, { origin: real });
    const deadline = Date.now() + SCHEDULE_MS - 10_000;
    const live = () => !ctx.stopped() && Date.now() < deadline;

    if (kind === 'detail') {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, world: 'ISOLATED', files: ['sites/recipe-reader.js'] });
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: 'ISOLATED',
        args: [recipe],
        func: (rec) => {
          const s = window.__viqMakeSite(rec);
          const html = document.documentElement.outerHTML;
          if (s.isChallenge(html)) return { challenge: true };
          return s.readDetail ? s.readDetail(document, location.href, html) : { values: {}, emptyColumns: [] };
        },
      });
      const d = (res && res.result) || {};
      if (d.challenge) return ok({ detail: [], pages: 1, firstPageRows: 0, emptyColumns: [], challenge: true }, { origin: real, tabId: tab.id });
      const values = d.values && typeof d.values === 'object' ? d.values : {};
      const has = Object.keys(values).length > 0;
      const item = { rowKey: String(args.rowKey || ''), url: tab.url, ...(has ? { values } : { error: 'No detail fields found on the page' }) };
      return ok({ detail: item.rowKey ? [item] : [], pages: 1, firstPageRows: has ? 1 : 0, emptyColumns: Array.isArray(d.emptyColumns) ? d.emptyColumns : [] }, { origin: real, tabId: tab.id });
    }

    const maxPages = Math.max(1, Math.min(20, Math.round(Number(args.maxPages) || 1)));
    let first = true;
    const out = await readListPages(tab, real, atHost, recipe, maxPages, {
      live,
      // The first page was counted above, before the tab opened.
      beforePage: async () => {
        if (first) {
          first = false;
          return true;
        }
        return takeSchedulePage(atHost, cap);
      },
    });
    if (out.fail) return out.fail;
    const rows = [];
    const detailUrls = [];
    let anyDetail = false;
    for (const p of out.pages) {
      for (let i = 0; i < p.rows.length; i++) {
        rows.push(p.rows[i]);
        const d = Array.isArray(p.detailUrls) ? p.detailUrls[i] || null : null;
        if (d) anyDetail = true;
        detailUrls.push(d);
      }
    }
    return ok(
      {
        rows,
        ...(anyDetail ? { detailUrls } : {}),
        pages: out.read,
        firstPageRows: out.firstPageRows,
        emptyColumns: out.emptyColumns,
        ...(out.challenge ? { challenge: true } : {}),
      },
      { origin: real, tabId: tab.id },
    );
  }

  async function control(cmd, ctx) {
    const tool = String(cmd.tool || (cmd.args && cmd.args.action) || '');
    if (tool === 'clear' || tool === 'clear_overlays') {
      await ctx.clearPages();
      return ok({ cleared: true });
    }
    if (tool === 'detach') {
      await VentaiqCdp.detachAll();
      return ok({ detached: true });
    }
    if (tool === 'end_session') {
      await ctx.endLocal('stopped');
      return ok({ ended: true });
    }
    return fail('failed', `Unknown control ${clean(tool, 40)}.`);
  }

  async function dispatch(cmd, ctx) {
    if (!cmd || typeof cmd.idemKey !== 'string' || !cmd.idemKey) return fail('failed', 'Bad command.');
    const kind = cmd.kind || 'tool';
    if (cmd.expiresAt && Date.parse(cmd.expiresAt) < Date.now()) return fail('timeout', 'This step came too late and was not run.');
    if (kind === 'lookup') return fail('failed', 'Lookup rows come through /api/device/lookup/next.');
    if (kind === 'control') return control(cmd, ctx);
    // A scheduled capture read: unattended by design (no AI, read-only), its own checks.
    if (kind === 'schedule') return runSchedule(cmd, ctx);
    if (kind !== 'tool' && kind !== 'probe') return fail('failed', 'Unknown command kind.');
    // 1. attended
    const a = await ctx.attended(cmd.sessionId);
    if (!a.ok) return fail('unattended', MSG.unattended, { reason: a.why });
    if (ctx.stopped()) return fail('stopped', MSG.stopped);
    const tool = cmd.tool;
    if (!SUPPORTED.has(tool)) return fail('failed', `${clean(tool, 40)} is not available in this extension.`, { reason: 'not_supported' });
    if (kind === 'tool' && tool === 'browser_open_tab') return openTab(cmd, a, ctx);
    if (kind === 'tool' && tool === 'browser_hand_over') return handOver(cmd, ctx);
    // 2. a tab of this session
    const args = cmd.args || {};
    const tabId = Number.isInteger(args.tabId) ? args.tabId : cmd.target && Number.isInteger(cmd.target.tabId) ? cmd.target.tabId : null;
    if (tabId == null || !a.session.tabs.includes(tabId)) return fail('failed', 'This tab is not part of the helper session. Open it with browser_open_tab.', { reason: 'not_session_tab' });
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return fail('failed', 'The tab was closed.', { reason: 'tab_closed' });
    // 3–6
    // A probe only looks (the acting step after it is checked again, here and on the server).
    const gate = await checkTab(tab, cmd, kind === 'probe' ? 'browser_read_page' : tool, ctx);
    if (gate.fail) {
      if (gate.mustAsk) {
        // approve-every-step: the hold shows what would happen; nothing is done.
        const r = await page(tab.id, 'probe', { origin: normOrigin(tab.url), snapshotId: args.snapshotId, ref: args.ref, action: ACTIONS[tool], text: args.text, outline: true }).catch(() => null);
        const shot = await safeCapture(tab, cmd, ctx);
        await page(tab.id, 'removeOutline').catch(() => undefined);
        if (r && !r.error) gate.fail.data = { ...gate.fail.data, fp: r.fp, snap: r.snap, target: r.target, tfp: r.tfp, screenshotId: shot.screenshotId || null };
      }
      return gate.fail;
    }
    const { real } = gate;
    if (kind === 'probe') return probe(cmd, tab, real, ctx);
    switch (tool) {
      case 'browser_read_page': {
        const r = await page(tab.id, 'snapshot', { mode: args.mode === 'text' ? 'text' : 'outline', maxChars: args.maxChars, near: args.near, nearSnapshotId: args.snapshotId });
        return ok(r, { origin: real, tabId: tab.id });
      }
      case 'browser_screenshot': {
        try {
          const shot = await capture(tab, cmd, ctx);
          return ok(shot, { origin: real, tabId: tab.id, screenshotId: shot.screenshotId });
        } catch (e) {
          if (e && e.reason === 'tab_not_visible') return fail('failed', 'The tab is not in front. Bring it to the front or turn on the Chrome debugger in the panel.', { reason: 'tab_not_visible' });
          throw e;
        }
      }
      case 'browser_scroll': {
        const r = await page(tab.id, 'scroll', { origin: real, snapshotId: args.snapshotId, ref: args.ref, dy: args.dy });
        return mapPageError(r) || ok({ scrolled: !!r.scrolled }, { origin: real, tabId: tab.id });
      }
      case 'browser_wait_for': {
        const r = await page(tab.id, 'waitFor', {
          origin: real,
          text: args.text,
          ref: args.ref,
          snapshotId: args.snapshotId,
          urlMatch: args.urlMatch,
          timeoutMs: Math.min(20_000, Number(args.timeoutMs) || 10_000),
        });
        return mapPageError(r) || ok({ met: !!r.met, url: r.url }, { origin: real, tabId: tab.id });
      }
      case 'browser_highlight': {
        const r = await page(tab.id, 'highlight', { origin: real, snapshotId: args.snapshotId, ref: args.ref, note: clean(args.note, 200) });
        return mapPageError(r) || ok({ shown: true }, { origin: real, tabId: tab.id });
      }
      case 'browser_run_recipe':
        return runRecipe(cmd, tab, real, ctx);
      default:
        if (ACTIONS[tool]) return acting(cmd, tab, real, ctx);
        return fail('failed', `${clean(tool, 40)} is not available in this extension.`);
    }
  }

  /** Runs a command with its time limit. Never throws: an error becomes {ok:false, error:'failed'}. */
  async function run(cmd, ctx) {
    const started = Date.now();
    const limit = cmd && cmd.kind === 'schedule' ? SCHEDULE_MS : timeoutFor(cmd && cmd.tool, cmd && cmd.args && cmd.args.timeoutMs) + 2_000;
    let timer;
    let out;
    try {
      out = await Promise.race([
        dispatch(cmd, ctx),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(fail('timeout', 'The step took too long.')), limit);
        }),
      ]);
    } catch (e) {
      out = fail('failed', clean((e && e.message) || e, 200));
    } finally {
      clearTimeout(timer);
    }
    out.durationMs = Date.now() - started;
    if (out.origin === undefined) out.origin = normOrigin((cmd && cmd.args && cmd.args.origin) || (cmd && cmd.target && cmd.target.origin)) || '';
    return out;
  }

  return { run, timeoutFor, ATTENDED_MS, _test: { dispatch, checkTab, normOrigin, inQuietHours, takeSchedulePage } };
})();
