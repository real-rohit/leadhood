// VentaIQ Capture 1.10.0 — Google Flow, the part that runs inside the Flow page (Video Studio B-roll
// in the person's own signed-in Chrome, with their own Google AI plan credits).
//
// Every selector and text the playbook needs lives in FLOW_UI below, nowhere else: when Google
// changes the page, this is the one place to fix, and every step that cannot find what it needs
// answers `page_changed` with the name of the control, so the person sees a clear message instead
// of a stuck run. Flow is moving from labs.google/fx/tools/flow to flow.google.com: both are known.
//
// Injected with chrome.scripting.executeScript({files: ['agent/flow-page.js']}) into the Flow tab
// (ISOLATED world, top frame), then called with func: (name, args) => VentaiqFlowPage.run(name, args).
// It never reads or types into a password, never opens the Google sign-in page and never presses
// anything outside the Flow composer, the settings menu and the upload control.
(function (root) {
  if (root.VentaiqFlowPage && root.VentaiqFlowPage.version === 1) return;

  // ───────── the Flow page, in one place ─────────
  const FLOW_UI = {
    /** Flow's own addresses. Anything else (accounts.google.com above all) is not Flow. */
    hosts: ['flow.google.com', 'flow.google', 'labs.google'],
    labsPath: /^\/fx(\/[a-z]{2}(-[a-z]{2,4})?)?\/tools\/flow(\/|$)/i,
    startUrls: ['https://flow.google.com/', 'https://labs.google/fx/tools/flow'],
    projectPath: /\/project\/[^/?#]+/,
    /** The page the playbook works on: a project's composer. */
    composer: {
      prompt: ['textarea[placeholder*="create" i]', 'textarea[aria-label*="prompt" i]', 'textarea', '[contenteditable="true"][role="textbox"]', '[contenteditable="true"]'],
    },
    newProject: { selectors: ['[aria-label*="New project" i]'], text: /^\s*(\+\s*)?new project\s*$/i },
    /** The chip / button that opens the generation settings (mode, model, ratio, count). */
    settingsTrigger: {
      selectors: ['button[aria-label*="Settings trigger" i]', 'button[aria-label*="generation settings" i]', 'button[aria-label*="settings" i]', 'button[aria-label*="tune" i]'],
      text: /(veo|nano\s*banana|imagen|omni|video|image|\b\d+:\d+\b)/i,
    },
    /** Options inside the open settings menu / panel. */
    menuRoots: ['.cdk-overlay-pane', '[role="dialog"]', '[role="menu"]', '[role="listbox"]'],
    optionSelectors: ['[role="option"]', '[role="menuitem"]', '[role="menuitemradio"]', '[role="radio"]', '[role="tab"]', 'button', 'li'],
    modes: { video: /^\s*video\s*$/i, image: /^\s*image\s*$/i },
    referenceModes: { ingredients: /ingredients$/i, frames: /frames$/i },
    aspects: { '16:9': /^\s*16\s*:\s*9\s*$|landscape/i, '9:16': /^\s*9\s*:\s*16\s*$|portrait/i },
    quantityOne: /^\s*[x×]\s*1\s*$/i,
    durations: { 4: /^\s*4\s*s\s*$/i, 6: /^\s*6\s*s\s*$/i, 8: /^\s*8\s*s\s*$/i },
    /** VentaIQ model ids → the names Flow shows. */
    models: {
      'flow-veo-3.1-fast': /veo\s*3(\.1)?\b.*fast/i,
      'flow-veo-3.1-quality': /veo\s*3(\.1)?\b.*quality/i,
      'nano-banana': /nano\s*banana/i,
    },
    upload: {
      addIngredients: { selectors: ['[aria-label*="Add ingredients" i]', '[aria-label*="Add media" i]', '[aria-label*="add image" i]'], text: /^\s*(add ingredients?|add media|\+)\s*$/i },
      uploadMedia: { selectors: ['[aria-label*="Upload media" i]', '[aria-label*="Upload image" i]'], text: /^\s*upload (media|image|from computer)\s*$/i },
      frameStart: { selectors: ['.frame-trigger button[aria-label*="Start" i]', '[aria-label*="start frame" i]', '[aria-label*="first frame" i]'], text: /^\s*(start|first frame)\s*$/i },
      frameEnd: { selectors: ['.frame-trigger button[aria-label*="End" i]', '[aria-label*="end frame" i]', '[aria-label*="last frame" i]'], text: /^\s*(end|last frame)\s*$/i },
      fileInput: 'input[type="file"]',
      pending: /uploading|processing/i,
    },
    generate: {
      selectors: ['button[aria-label*="Start generation" i]', 'button[aria-label*="Generate" i]', 'button[aria-label*="Create" i]', 'button[aria-label="Send" i]', 'button[aria-label*="Submit" i]'],
      text: /^\s*(generate|create|arrow_forward|send)\s*$/i,
    },
    results: {
      video: ['flow-video-tile video', 'video[src*="flow-content.google"]', 'video[src*="googleusercontent"]', 'video[src*="storage.googleapis.com"]', '[data-kind="video"] video', 'video'],
      image: ['flow-image-tile img', 'img[src*="flow-content.google/image"]', '[data-kind="image"] img'],
      busy: ['mat-progress-bar', '[role="progressbar"]', 'mat-spinner', '.generating', '[aria-label*="Generating" i]'],
      percent: /(\d{1,3})\s*%/,
    },
    /** Words that tell the outcome when no clip appears. */
    texts: {
      signIn: /^\s*(sign in|log in|get started)\s*$/i,
      signedOutPage: /(sign in to (continue|use)|sign in with google|to use flow, sign in)/i,
      noCredits: /(not enough|out of|no) (ai )?credits|upgrade (your|to) (plan|google ai)|credit limit/i,
      policy: /(violates?|against our|policy|policies|couldn'?t generate .* (prompt|image)|not allowed|unsafe)/i,
      failed: /(generation failed|failed to generate|something went wrong|couldn'?t (generate|create)|try again later)/i,
      unavailable: /(not available in your (country|region)|isn'?t available)/i,
    },
    /** The prompt box may never take more than this. */
    promptMax: 2000,
  };

  // ───────── small helpers (also used by the specs with jsdom) ─────────
  const textOf = (el) => String((el && (el.getAttribute && el.getAttribute('aria-label'))) || '').trim() + ' ' + String((el && el.textContent) || '').trim();
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.closest('[hidden],[aria-hidden="true"]')) return false;
    const view = el.ownerDocument && el.ownerDocument.defaultView;
    const st = view && view.getComputedStyle ? view.getComputedStyle(el) : null;
    if (st && (st.display === 'none' || st.visibility === 'hidden')) return false;
    return true;
  };
  const enabled = (el) => !!el && !el.disabled && el.getAttribute('aria-disabled') !== 'true';

  function isFlowUrl(raw) {
    let u;
    try {
      u = new URL(String(raw || ''));
    } catch {
      return false;
    }
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'flow.google.com' || host === 'flow.google') return true;
    return host === 'labs.google' && FLOW_UI.labsPath.test(u.pathname);
  }

  const isSignInUrl = (raw) => /^https:\/\/accounts\.google\.com\//i.test(String(raw || ''));

  /** The first visible element of a selector list (each selector tried in order). */
  function first(doc, selectors, test) {
    for (const sel of selectors) {
      let list;
      try {
        list = doc.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of list) if (visible(el) && (!test || test(el))) return el;
    }
    return null;
  }

  /** A control by its selectors, else by its own words (aria-label or text). */
  function control(doc, spec, scope) {
    const base = scope || doc;
    const bySel = first(base, spec.selectors || []);
    if (bySel) return bySel;
    if (!spec.text) return null;
    for (const el of base.querySelectorAll('button, [role="button"], [role="menuitem"], [role="option"], a, li')) {
      if (!visible(el)) continue;
      const label = String(el.getAttribute('aria-label') || '').trim();
      const own = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if (spec.text.test(label) || spec.text.test(own)) return el;
    }
    return null;
  }

  function promptBox(doc) {
    return first(doc, FLOW_UI.composer.prompt, (el) => el.type !== 'password');
  }

  const bodyText = (doc) => String((doc.body && (doc.body.innerText || doc.body.textContent)) || '').replace(/\s+/g, ' ');

  /**
   * What the page is: signed_out (a Sign in button or text and no composer), project (composer
   * visible), home (Flow, no composer: a New project button), loading, or not_flow.
   */
  function classify(doc, url) {
    if (isSignInUrl(url)) return { state: 'signed_out', reason: 'sign_in_page' };
    if (!isFlowUrl(url)) return { state: 'not_flow' };
    const text = bodyText(doc);
    const prompt = promptBox(doc);
    const signIn = control(doc, { text: FLOW_UI.texts.signIn });
    if (!prompt && (signIn || FLOW_UI.texts.signedOutPage.test(text))) return { state: 'signed_out', reason: 'sign_in_button' };
    if (FLOW_UI.texts.unavailable.test(text) && !prompt) return { state: 'unavailable' };
    if (prompt) return { state: 'project', project: FLOW_UI.projectPath.test(new URL(url).pathname) };
    if (control(doc, FLOW_UI.newProject)) return { state: 'home' };
    return { state: 'loading' };
  }

  /** Every result source on the page now (to tell the new clip from older ones). */
  function resultSources(doc, kind) {
    const sels = kind === 'image' ? FLOW_UI.results.image : FLOW_UI.results.video;
    const out = [];
    for (const sel of sels) {
      let list;
      try {
        list = doc.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of list) {
        const src = el.currentSrc || el.getAttribute('src') || (el.querySelector && el.querySelector('source') && el.querySelector('source').getAttribute('src')) || '';
        if (src && !out.includes(src)) out.push(src);
      }
      if (out.length) break;
    }
    return out;
  }

  /** After Generate: done (a new source), failed (an error text), or still working. */
  function progress(doc, kind, before) {
    const now = resultSources(doc, kind);
    const fresh = now.filter((s) => !(before || []).includes(s));
    if (fresh.length) return { state: 'done', src: fresh[0] };
    const text = bodyText(doc);
    if (FLOW_UI.texts.noCredits.test(text)) return { state: 'failed', code: 'no_credits' };
    if (FLOW_UI.texts.policy.test(text) && /generat|prompt|image|video/i.test(text)) return { state: 'failed', code: 'policy_blocked' };
    if (FLOW_UI.texts.failed.test(text)) return { state: 'failed', code: 'generation_failed' };
    const busy = first(doc, FLOW_UI.results.busy);
    const pct = text.match(FLOW_UI.results.percent);
    return { state: 'working', busy: !!busy, percent: pct ? Math.min(100, Number(pct[1])) : null };
  }

  const changed = (msg, control) => Object.assign(new Error(msg), { code: 'page_changed', control });

  // ───────── acting (only inside the Flow page) ─────────
  function click(el) {
    if (!el) return false;
    el.scrollIntoView && el.scrollIntoView({ block: 'center' });
    const opts = { bubbles: true, cancelable: true, composed: true, view: el.ownerDocument.defaultView };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      try {
        el.dispatchEvent(new (el.ownerDocument.defaultView.PointerEvent || el.ownerDocument.defaultView.MouseEvent)(type, opts));
      } catch {
        el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent(type, opts));
      }
    }
    el.click();
    return true;
  }

  /** Types the prompt the way the page's own editor expects (React / Angular see an input event). */
  function setPrompt(doc, text) {
    const box = promptBox(doc);
    if (!box) throw changed('The Flow prompt box was not found.', 'prompt');
    const value = String(text || '').slice(0, FLOW_UI.promptMax);
    box.focus && box.focus();
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
      const proto = Object.getPrototypeOf(box);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
      if (setter) setter.call(box, value);
      else box.value = value;
      box.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
      box.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
      return box.value === value;
    }
    // contenteditable: select all, then insert as typed text.
    const sel = doc.getSelection && doc.getSelection();
    if (sel && doc.createRange) {
      const r = doc.createRange();
      r.selectNodeContents(box);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    const ok = doc.execCommand && doc.execCommand('insertText', false, value);
    if (!ok) {
      box.textContent = value;
      box.dispatchEvent(new doc.defaultView.InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
    }
    return String(box.textContent || '').trim() === value.trim();
  }

  /** The open menu / panel: the newest visible one of the first kind that is on the page. */
  function openMenuRoot(doc) {
    for (const sel of FLOW_UI.menuRoots) {
      const list = doc.querySelectorAll(sel);
      for (let j = list.length - 1; j >= 0; j--) if (visible(list[j])) return list[j];
    }
    return null;
  }

  /** An option of the open settings menu whose own words match `re`. */
  function findOption(scope, re) {
    for (const sel of FLOW_UI.optionSelectors) {
      for (const el of scope.querySelectorAll(sel)) {
        if (!visible(el)) continue;
        const label = String(el.getAttribute('aria-label') || '').trim();
        const own = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if (re.test(label) || re.test(own)) return el;
      }
    }
    return null;
  }

  const isOn = (el) =>
    el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true' || /\b(selected|active|checked)\b/.test(String(el.className || ''));

  /**
   * Picks one option in Flow's settings menu: opens it (the chip next to the prompt), clicks the
   * option unless it is already on. `optional`: a missing option is not an error (older layouts).
   */
  function pickOption(doc, kind, re, optional) {
    let scope = openMenuRoot(doc);
    if (!scope || !findOption(scope, re)) {
      const trigger = control(doc, FLOW_UI.settingsTrigger);
      if (!trigger) {
        if (optional) return { ok: true, skipped: true, kind };
        throw changed('The Flow settings button was not found.', 'settings');
      }
      click(trigger);
      scope = openMenuRoot(doc) || doc;
    }
    const opt = findOption(scope, re);
    if (!opt) {
      if (optional) return { ok: true, skipped: true, kind };
      throw changed(`The Flow "${kind}" option was not found.`, kind);
    }
    if (!isOn(opt)) click(opt);
    return { ok: true, kind };
  }

  function closeMenu(doc) {
    const view = doc.defaultView;
    doc.body && doc.body.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { ok: true };
  }

  /** Opens the upload control (Add ingredients → Upload media, or a frame slot) and hands the files to its file input. */
  function attachFiles(doc, files, slot) {
    const view = doc.defaultView;
    const list = (files || []).slice(0, 3);
    if (!list.length) return { ok: true, attached: 0 };
    const before = new Set(doc.querySelectorAll(FLOW_UI.upload.fileInput));
    let entry = null;
    if (slot === 'first') entry = control(doc, FLOW_UI.upload.frameStart);
    else if (slot === 'last') entry = control(doc, FLOW_UI.upload.frameEnd);
    else entry = control(doc, FLOW_UI.upload.addIngredients);
    if (entry) click(entry);
    const upload = control(doc, FLOW_UI.upload.uploadMedia);
    if (upload) click(upload);
    const inputs = [...doc.querySelectorAll(FLOW_UI.upload.fileInput)];
    const input = inputs.find((i) => !before.has(i)) || inputs[inputs.length - 1];
    if (!input) throw changed('The Flow upload control was not found.', slot === 'first' || slot === 'last' ? 'frame' : 'upload');
    const dt = new view.DataTransfer();
    for (const f of input.multiple ? list : list.slice(0, 1)) {
      const bin = view.atob(f.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      dt.items.add(new view.File([bytes], f.name || 'photo.jpg', { type: f.mime || 'image/jpeg' }));
    }
    input.files = dt.files;
    input.dispatchEvent(new view.Event('input', { bubbles: true }));
    input.dispatchEvent(new view.Event('change', { bubbles: true }));
    return { ok: true, attached: dt.files.length, multiple: !!input.multiple };
  }

  function uploadsPending(doc) {
    return !!first(doc, ['mat-spinner', '[role="progressbar"]'], (el) => FLOW_UI.upload.pending.test(textOf(el.closest('div') || el)));
  }

  function submit(doc) {
    let btn = first(doc, FLOW_UI.generate.selectors, enabled);
    if (!btn) btn = control(doc, { text: FLOW_UI.generate.text });
    if (!btn) throw changed('The Flow Generate button was not found.', 'generate');
    if (!enabled(btn)) return { ok: false, disabled: true };
    click(btn);
    return { ok: true };
  }

  /** Reads a blob: / same-page result as base64 in pieces (for a clip the worker cannot fetch itself). */
  async function readResult(doc, src, offset, size) {
    const res = await doc.defaultView.fetch(src, { credentials: 'include' });
    if (!res.ok) throw Object.assign(new Error(`The clip could not be read (${res.status}).`), { code: 'download_failed' });
    const buf = new Uint8Array(await res.arrayBuffer());
    const part = buf.subarray(offset || 0, (offset || 0) + (size || 1024 * 1024));
    let bin = '';
    for (let i = 0; i < part.length; i += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
    return { total: buf.length, b64: doc.defaultView.btoa(bin), mime: res.headers.get('content-type') || '' };
  }

  /** One named step, called by the worker. Errors carry a code the job is closed with. */
  async function run(name, args) {
    const doc = root.document;
    const a = args || {};
    try {
      switch (name) {
        case 'classify':
          return { ok: true, ...classify(doc, root.location.href) };
        case 'newProject': {
          const btn = control(doc, FLOW_UI.newProject);
          if (!btn) throw changed('The Flow "New project" button was not found.', 'new_project');
          click(btn);
          return { ok: true };
        }
        case 'pickMode':
          return pickOption(doc, 'mode', FLOW_UI.modes[a.kind === 'image' ? 'image' : 'video'], true);
        case 'pickReferenceMode':
          return pickOption(doc, 'reference_mode', FLOW_UI.referenceModes[a.mode === 'frames' ? 'frames' : 'ingredients'], a.mode !== 'frames');
        case 'pickModel': {
          const re = FLOW_UI.models[a.model];
          if (!re) return { ok: true, skipped: true };
          return pickOption(doc, 'model', re, !!a.optional);
        }
        case 'pickAspect':
          return pickOption(doc, 'aspect', FLOW_UI.aspects[a.aspect === '16:9' ? '16:9' : '9:16'], true);
        case 'pickOne':
          return pickOption(doc, 'quantity', FLOW_UI.quantityOne, true);
        case 'pickDuration':
          return FLOW_UI.durations[a.seconds] ? pickOption(doc, 'duration', FLOW_UI.durations[a.seconds], true) : { ok: true, skipped: true };
        case 'closeMenu':
          return closeMenu(doc);
        case 'attach':
          return attachFiles(doc, a.files, a.slot);
        case 'uploadsPending':
          return { ok: true, pending: uploadsPending(doc) };
        case 'setPrompt':
          return { ok: setPrompt(doc, a.text) };
        case 'results':
          return { ok: true, sources: resultSources(doc, a.kind) };
        case 'submit':
          return submit(doc);
        case 'progress':
          return { ok: true, ...progress(doc, a.kind, a.before) };
        case 'readResult':
          return { ok: true, ...(await readResult(doc, a.src, a.offset, a.size)) };
        default:
          return { ok: false, code: 'page_changed', message: `Unknown Flow step ${name}` };
      }
    } catch (err) {
      return { ok: false, code: err.code || 'page_changed', control: err.control || null, message: String((err && err.message) || err).slice(0, 300) };
    }
  }

  const api = { version: 1, FLOW_UI, isFlowUrl, isSignInUrl, classify, resultSources, progress, promptBox, control, setPrompt, pickOption, attachFiles, submit, run };
  Object.defineProperty(root, 'VentaiqFlowPage', { value: Object.freeze(api), writable: false, configurable: true });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
