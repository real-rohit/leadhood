// VentaIQ Capture 1.8.0 — the page side of the browser hands.
// Injected by agent/executor.js with chrome.scripting.executeScript into the top frame, in the
// ISOLATED world: page scripts cannot see, call or patch anything here. The executor then calls
// globalThis.__viqAgent.<fn>(args). Nothing here talks to the network.
//
// What it does: a text outline of the page with refs (snapshot), the probe before an acting step
// (element fingerprint, region hash, commit detection, field kind), the act itself with the last local
// checks (origin, fingerprint, re-find by role + name, field rule, commit rule), blur before
// screenshots, and highlight overlays. The DOM decides what is a commit; a label only raises it.
(() => {
  const VERSION = '1.8.0';
  if (globalThis.__viqAgent && globalThis.__viqAgent.version === VERSION) return;

  // ───────── small helpers ─────────
  const clean = (v, max = 200) =>
    String(v == null ? '' : v)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const SECRET_RE = /sk-ant-[A-Za-z0-9_-]{6,}|AIza[0-9A-Za-z_-]{20,}|\bEAA[A-Za-z0-9]{20,}/g;
  const SECRET_TEST = /sk-ant-[A-Za-z0-9_-]{6,}|AIza[0-9A-Za-z_-]{20,}|\bEAA[A-Za-z0-9]{20,}/;
  const stripSecrets = (s) => String(s == null ? '' : s).replace(SECRET_RE, '[removed]');
  const MASK = '•••';

  /** Synchronous SHA-256 (hex), so a check and the act it guards run in the same tick. */
  function sha256(str) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be,
      0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
      0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
      0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
      0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
      0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const bytes = new TextEncoder().encode(String(str));
    const len = bytes.length;
    const total = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(total);
    buf.set(bytes);
    buf[len] = 0x80;
    const bits = len * 8;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 4, bits >>> 0);
    dv.setUint32(total - 8, Math.floor(bits / 0x100000000));
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + t1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0;
      H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0;
      H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0;
      H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0;
      H[7] = (H[7] + h) >>> 0;
    }
    return H.map((x) => x.toString(16).padStart(8, '0')).join('');
  }

  const text = (el) => clean((el && (el.innerText !== undefined && el.innerText !== null ? el.innerText : el.textContent)) || '', 400);

  // ───────── visibility ─────────
  // jsdom (the specs) has no layout: every rect is 0. Then only CSS decides.
  const hasLayout = () => {
    const r = document.documentElement.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };

  function visible(el) {
    if (!el || !el.isConnected || el.nodeType !== 1) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || n.getAttribute('aria-hidden') === 'true') return false;
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      if (cs.opacity !== '' && cs.opacity != null && Number(cs.opacity) < 0.05) return false;
    }
    if (!hasLayout()) return true;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    // Pushed off the page (left:-9999px and the like).
    if (r.right + window.scrollX < 0 || r.bottom + window.scrollY < 0) return false;
    return true;
  }

  // ───────── roles and names ─────────
  const TEXT_INPUTS = new Set(['', 'text', 'email', 'tel', 'url', 'search', 'password', 'number', 'date', 'datetime-local', 'month', 'week', 'time']);
  const ROLE_ATTR = new Set([
    'button',
    'link',
    'checkbox',
    'radio',
    'tab',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'switch',
    'combobox',
    'textbox',
    'searchbox',
    'slider',
    'spinbutton',
    'listbox',
    'treeitem',
  ]);

  function roleOf(el) {
    const explicit = (el.getAttribute('role') || '').trim().split(/\s+/)[0].toLowerCase();
    if (ROLE_ATTR.has(explicit)) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'input') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (t === 'hidden') return null;
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'button';
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'file') return 'file';
      if (t === 'range') return 'slider';
      if (TEXT_INPUTS.has(t)) return 'textbox';
      return 'textbox';
    }
    if (tag === 'select') return el.multiple ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (el.isContentEditable || el.getAttribute('contenteditable') === '' || el.getAttribute('contenteditable') === 'true') return 'textbox';
    if (el.hasAttribute('onclick')) return 'button';
    return null;
  }

  function labelText(el) {
    const parts = [];
    if (el.id) {
      try {
        const esc = globalThis.CSS && CSS.escape ? CSS.escape(el.id) : String(el.id).replace(/["\\]/g, '\\$&');
        for (const l of document.querySelectorAll(`label[for="${esc}"]`)) parts.push(text(l));
      } catch {
        // odd id
      }
    }
    const wrap = el.closest && el.closest('label');
    if (wrap) parts.push(text(wrap));
    return clean(parts.join(' '), 120);
  }

  function nameOf(el) {
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by
        .split(/\s+/)
        .map((id) => text(document.getElementById(id)))
        .join(' ');
      if (clean(t)) return stripSecrets(clean(t, 120));
    }
    const aria = el.getAttribute('aria-label');
    if (clean(aria)) return stripSecrets(clean(aria, 120));
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && (t === 'button' || t === 'submit' || t === 'reset')) return stripSecrets(clean(el.value || el.getAttribute('value') || t, 120));
      if (tag === 'input' && t === 'image') return stripSecrets(clean(el.getAttribute('alt') || el.getAttribute('title') || 'image', 120));
      const l = labelText(el);
      if (l) return stripSecrets(l);
      return stripSecrets(clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '', 120));
    }
    if (tag === 'img') return stripSecrets(clean(el.getAttribute('alt') || '', 120));
    const t = text(el) || clean(el.getAttribute('title') || '');
    if (t) return stripSecrets(clean(t, 120));
    const img = el.querySelector && el.querySelector('img[alt]');
    return stripSecrets(clean(img ? img.getAttribute('alt') : '', 120));
  }

  // ───────── field kinds (the field rule) ─────────
  // Fields no AI command may type into, click or select: password, OTP / PIN, card, IBAN, UPI,
  // Aadhaar, PAN, file. "Pin code" / "PIN code" (the postal code) is not a PIN.
  const KIND_RULES = [
    ['otp', /\botp\b|one.?time|passcode|verification code|ओटीपी/i],
    ['pin', /\b[mt]?pin\b/i],
    ['password', /password|passwd|\bpwd\b|पासवर्ड/i],
    ['card', /\bcvv\b|\bcvc\b|card.?(num|no\b)|credit.?card|debit.?card|card.?expir|\bccnum\b/i],
    ['iban', /\biban\b/i],
    ['upi', /\bupi\b|\bvpa\b|upi.?id/i],
    ['aadhaar', /aadhaar|aadhar|आधार/i],
    ['pan', /\bpan( ?no| ?number| ?card)?\b/i],
  ];
  const POSTAL = /pin\s*-?\s*code|pincode|postal|\bzip\b/i;
  const REFUSED_KINDS = new Set(['password', 'otp', 'card', 'iban', 'upi', 'aadhaar', 'pan', 'file']);
  const isField = (el) => {
    const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!(el && el.isContentEditable) || (el && el.getAttribute && el.getAttribute('contenteditable') === 'true');
  };

  function fieldKind(el) {
    if (!el || !isField(el)) return 'none';
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && type === 'file') return 'file';
    if (tag === 'input' && type === 'password') return 'password';
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('one-time-code')) return 'otp';
    if (ac.includes('current-password') || ac.includes('new-password')) return 'password';
    if (/(^|\s)cc-/.test(ac)) return 'card';
    const hay = [el.getAttribute('name'), el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('title'), labelText(el), ac]
      .filter(Boolean)
      .join(' ');
    for (const [kind, re] of KIND_RULES) {
      if (!re.test(hay)) continue;
      // A PIN is a secret; a pin code / PIN code / postal code is an address field.
      if (kind === 'pin') {
        if (POSTAL.test(hay)) continue;
        return 'otp';
      }
      return kind;
    }
    return 'text';
  }

  // ───────── commit detection ─────────
  const COMMIT_LABEL = /send|submit|pay|buy|purchase|place order|delete|remove|confirm|publish|post|transfer|subscribe|upgrade|save/i;

  function commitInfo(el, opts = {}) {
    const why = [];
    const action = opts.action || 'click';
    if (!el) return { is: false, why };
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (action === 'type' && opts.submit) why.push('submit_enter');
    if (action === 'click') {
      if (tag === 'input' && (type === 'submit' || type === 'image')) why.push('submit_input');
      if (tag === 'button') {
        const form = el.form || el.closest('form');
        if (form && type !== 'button' && type !== 'reset') why.push('form_button');
      }
      const js = `${el.getAttribute('href') || ''} ${el.getAttribute('onclick') || ''}`;
      if (/__doPostBack/.test(js) && !/Page\$/.test(js)) why.push('postback');
      if (document.body && (document.body.getAttribute('onbeforeunload') || document.documentElement.getAttribute('onbeforeunload'))) why.push('beforeunload');
    }
    if (action !== 'type' || opts.submit) {
      const name = nameOf(el);
      if (COMMIT_LABEL.test(name)) why.push('label');
    }
    return { is: why.length > 0, why };
  }

  // ───────── fingerprints ─────────
  function nthPath(el) {
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && n !== document.body && i < 6; n = n.parentElement, i++) {
      let k = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === n.tagName) k++;
      parts.unshift(`${n.tagName.toLowerCase()}:${k}`);
    }
    return parts.join('>');
  }

  const r8 = (n) => Math.round(n / 8) * 8;
  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  }

  function originPath(href) {
    try {
      const u = new URL(href, location.href);
      return `${u.origin}${u.pathname}`;
    } catch {
      return '';
    }
  }

  /** sha256 of {tag, role, name, id, nameAttr, type, formAction, href origin+path, rect (page coords, 8 px), nth-path}. */
  function fingerprint(el) {
    const r = el.getBoundingClientRect();
    const form = el.form || (el.closest && el.closest('form'));
    return sha256(
      JSON.stringify({
        tag: el.tagName.toLowerCase(),
        role: roleOf(el),
        name: nameOf(el),
        id: el.id || '',
        nameAttr: el.getAttribute('name') || '',
        type: (el.getAttribute('type') || '').toLowerCase(),
        formAction: form ? originPath(form.getAttribute('action') || location.href) : '',
        href: el.getAttribute('href') ? originPath(el.getAttribute('href')) : '',
        rect: [r8(r.left + window.scrollX), r8(r.top + window.scrollY), r8(r.width), r8(r.height)],
        nth: nthPath(el),
      }),
    );
  }

  function regionOf(el) {
    const form = el.form || (el.closest && el.closest('form'));
    if (form) return form;
    let n = el;
    for (let i = 0; i < 3 && n.parentElement && n.parentElement !== document.documentElement; i++) n = n.parentElement;
    return n;
  }

  /** The enclosing form (or a 3-ancestor container) outline plus the URL. */
  function snapHash(el) {
    const region = regionOf(el);
    const parts = [`${location.origin}${location.pathname}${location.search}`];
    for (const n of region.querySelectorAll('*')) {
      if (parts.length > 400) break;
      const role = roleOf(n);
      if (role && visible(n)) parts.push(`${role}|${nameOf(n)}`);
    }
    return sha256(parts.join('\n'));
  }

  // The same folding as target-fingerprint.util.ts on the server (role, name, field names lower-case,
  // whitespace folded; path without a trailing slash).
  const fold = (v) =>
    String(v == null ? '' : v)
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  const pathOf = (p) => String(p || '').replace(/\/+$/, '') || '/';
  const formOf = (el) => el.form || (el.closest && el.closest('form')) || null;
  const formControls = (form) =>
    form ? Array.from(form.querySelectorAll('input, select, textarea')).filter((c) => (c.getAttribute('type') || '').toLowerCase() !== 'hidden') : [];

  function formFieldNames(el) {
    const names = formControls(formOf(el))
      .map((c) => fold(c.getAttribute('name') || c.id || ''))
      .filter(Boolean);
    return [...new Set(names)].sort();
  }

  /** Current values of the form's ordinary fields by name. Secret fields (and passwords) are never included. */
  function formValuesOf(el) {
    const out = {};
    for (const c of formControls(formOf(el))) {
      const n = c.getAttribute('name') || c.id || '';
      if (!n || REFUSED_KINDS.has(fieldKind(c))) continue;
      const type = (c.getAttribute('type') || '').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') continue;
      if ((type === 'checkbox' || type === 'radio') && !c.checked) continue;
      out[n] = stripSecrets(String(c.value == null ? '' : c.value)).slice(0, 200);
    }
    return out;
  }

  /** The values a step types / selects (stepValues() on the server). */
  function stepValuesOf(action, a) {
    if (action === 'type' && a.text != null) return { text: String(a.text) };
    if (action === 'select') {
      const v = {};
      if (a.value != null) v.value = String(a.value);
      if (a.label != null) v.label = String(a.label);
      return Object.keys(v).length ? v : undefined;
    }
    return undefined;
  }

  function sameMap(x, y) {
    const kx = Object.keys(x || {}).sort();
    const ky = Object.keys(y || {}).sort();
    return kx.length === ky.length && kx.every((k, i) => k === ky[i] && String(x[k]) === String(y[k]));
  }

  /** What §7a compares after approval (TargetFingerprint): origin + path, role, name, the form's field names and values, the values to type. */
  function targetOf(el, action, a = {}) {
    const t = { origin: location.origin, path: pathOf(location.pathname), url: location.href, role: fold(roleOf(el)), name: fold(nameOf(el)), formFields: formFieldNames(el) };
    if (formOf(el)) t.formValues = formValuesOf(el);
    const values = stepValuesOf(action, a);
    if (values) t.values = values;
    return t;
  }
  const sortObj = (o) => Object.fromEntries(Object.entries(o || {}).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  /** Same string as fingerprintHash() on the server. */
  const targetHash = (t) =>
    sha256(
      JSON.stringify({
        origin: t.origin,
        path: t.path,
        role: t.role,
        name: t.name,
        formFields: [...(t.formFields || [])].sort(),
        formValues: sortObj(t.formValues),
        values: sortObj(t.values),
      }),
    );

  // ───────── snapshots and refs ─────────
  const state = { snaps: new Map(), order: [], overlays: new Set(), blurred: new Map(), found: new Map(), cdp: null };

  function newSnapshotId() {
    const a = new Uint8Array(6);
    crypto.getRandomValues(a);
    return `s${Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  function remember(snapshotId, refs) {
    state.snaps.set(snapshotId, refs);
    state.order.push(snapshotId);
    while (state.order.length > 3) state.snaps.delete(state.order.shift());
  }

  function resolve(snapshotId, ref) {
    // A ref from find() (after a reload) is not tied to a snapshot.
    if (typeof ref === 'string' && ref.startsWith('f') && state.found.has(ref)) {
      const el = state.found.get(ref);
      return el && el.isConnected ? el : null;
    }
    // No snapshot id (highlight, scroll, wait_for name only a ref): the latest snapshot of this page.
    const refs = state.snaps.get(snapshotId || state.order[state.order.length - 1]);
    if (!refs) return null;
    const el = refs.get(String(ref));
    return el && el.isConnected ? el : null;
  }

  function valueOf(el, role) {
    const tag = el.tagName.toLowerCase();
    const kind = fieldKind(el);
    if (role === 'checkbox' || role === 'radio' || role === 'switch') return undefined;
    if (tag === 'select') {
      if (REFUSED_KINDS.has(kind)) return el.value ? MASK : '';
      const opt = el.selectedOptions && el.selectedOptions[0];
      return opt ? stripSecrets(clean(opt.textContent, 80)) : '';
    }
    if (tag === 'input' || tag === 'textarea') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return undefined;
      return el.value ? MASK : '';
    }
    if (el.isContentEditable) return text(el) ? MASK : '';
    return undefined;
  }

  function stateOf(el, role) {
    const s = [];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s.push('disabled');
    if ((role === 'checkbox' || role === 'radio' || role === 'switch') && (el.checked || el.getAttribute('aria-checked') === 'true')) s.push('checked');
    if (el.getAttribute('aria-expanded') === 'true') s.push('expanded');
    if (el.required) s.push('required');
    const kind = fieldKind(el);
    if (REFUSED_KINDS.has(kind)) s.push(`secret:${kind}`);
    return s.length ? s.join(',') : undefined;
  }

  function iframeOrigin(f) {
    try {
      return new URL(f.getAttribute('src') || 'about:blank', location.href).origin;
    } catch {
      return 'null';
    }
  }

  function visibleText(maxChars) {
    const body = document.body;
    if (!body) return '';
    const raw = body.innerText !== undefined && body.innerText !== null ? body.innerText : body.textContent;
    return stripSecrets(String(raw || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()).slice(0, maxChars);
  }

  /**
   * A text outline of the page. Input values are masked (•••), secret-looking tokens removed,
   * iframes listed read-only ({role:'iframe', origin}, no ref), hidden elements left out.
   */
  function snapshot(opts = {}) {
    const maxChars = Math.max(500, Math.min(6000, Number(opts.maxChars) || 4000));
    const snapshotId = newSnapshotId();
    const refs = new Map();
    const nodes = [];
    let used = 0;
    let truncated = false;
    let root = document.body || document.documentElement;
    if (opts.near && opts.nearSnapshotId) {
      const n = resolve(opts.nearSnapshotId, opts.near);
      if (n) root = regionOf(n);
    }
    let i = 0;
    for (const el of root.querySelectorAll('*')) {
      if (++i > 8000) {
        truncated = true;
        break;
      }
      const tag = el.tagName.toLowerCase();
      if (tag === 'iframe' || tag === 'frame') {
        if (!visible(el)) continue;
        const node = { role: 'iframe', origin: iframeOrigin(el) };
        used += 40;
        nodes.push(node);
        continue;
      }
      const role = roleOf(el);
      if (!role || !visible(el)) continue;
      const ref = `e${refs.size + 1}`;
      const node = { ref, role, name: nameOf(el) };
      const value = valueOf(el, role);
      if (value !== undefined && value !== '') node.value = value;
      const st = stateOf(el, role);
      if (st) node.state = st;
      const size = JSON.stringify(node).length;
      if (used + size > maxChars) {
        truncated = true;
        break;
      }
      used += size;
      refs.set(ref, el);
      nodes.push(node);
    }
    remember(snapshotId, refs);
    const out = {
      snapshotId,
      url: stripSecrets(location.href),
      origin: location.origin,
      title: stripSecrets(clean(document.title, 200)),
      nodes,
      truncated,
    };
    if (opts.mode === 'text') out.text = visibleText(Math.max(0, maxChars - used));
    return out;
  }

  // ───────── probe, re-find and act ─────────
  /** ProbeData (device-channel.service.ts): what the element is now, plus its TargetFingerprint. */
  function describe(el, action, a = {}) {
    const target = targetOf(el, action, a);
    return {
      found: true,
      fp: fingerprint(el),
      snap: snapHash(el),
      origin: location.origin,
      url: stripSecrets(location.href),
      role: roleOf(el),
      name: nameOf(el),
      label: nameOf(el),
      formFields: target.formFields,
      ...(target.formValues ? { formValues: target.formValues } : {}),
      field: { kind: fieldKind(el) },
      rect: rectOf(el),
      target,
      tfp: targetHash(target),
    };
  }

  const commitOut = (c) => ({ is: c.is, why: c.why.join(','), reasons: c.why });

  /** Before an acting step: what the element is, whether it commits, and its fingerprints. */
  function probe(a = {}) {
    if (a.origin && a.origin !== location.origin) return { error: 'origin_mismatch', origin: location.origin };
    const el = resolve(a.snapshotId, a.ref);
    if (!el || !visible(el)) return { error: 'stale', why: 'stale_ref' };
    const d = describe(el, a.action || 'click', a);
    d.commit = commitOut(commitInfo(el, { action: a.action || 'click', submit: !!a.submit }));
    if (a.ref) d.ref = String(a.ref);
    if (a.outline) outline(el);
    return d;
  }

  /**
   * §7a probe after a reload: find the approved element again by role and name only (the server then
   * compares the form fields and values). A new ref (f…) is returned for the act.
   */
  function find(a = {}) {
    if (a.origin && a.origin !== location.origin) return { error: 'origin_mismatch', origin: location.origin };
    const role = fold(a.role);
    const name = fold(a.name);
    if (!role || !name) return { found: false, why: 'no_target', origin: location.origin, url: stripSecrets(location.href) };
    const hits = [];
    for (const el of document.querySelectorAll(INTERACTIVE_SEL)) {
      if (fold(roleOf(el)) !== role || fold(nameOf(el)) !== name || !visible(el)) continue;
      hits.push(el);
      if (hits.length > 1) break;
    }
    if (hits.length !== 1) return { found: false, why: hits.length ? 'ambiguous' : 'not_found', origin: location.origin, url: stripSecrets(location.href) };
    const el = hits[0];
    const ref = `f${newSnapshotId().slice(1)}`;
    state.found.set(ref, el);
    if (state.found.size > 20) state.found.delete(state.found.keys().next().value);
    const d = describe(el, a.action || 'click', a);
    d.commit = commitOut(commitInfo(el, { action: a.action || 'click', submit: !!a.submit }));
    d.ref = ref;
    if (a.outline) outline(el);
    return d;
  }

  const norm = (s) => clean(s, 200).toLowerCase();
  const INTERACTIVE_SEL =
    'a[href], button, summary, input, select, textarea, [role], [contenteditable], [onclick], h1, h2, h3, h4, h5, h6';

  /**
   * §7a: search the page again for the approved target by role and name (never by position or ref).
   * Found only when the page (origin + path), role, name, form field names and value all match and
   * exactly one element does.
   */
  /** Do the step's values equal the approved ones (`values`, or the 1.8.0 draft's single `value`)? */
  function valuesMatch(t, values) {
    if (t.values && typeof t.values === 'object') return sameMap(t.values, values || {});
    if (t.value !== undefined) {
      const v = values ? values.text ?? values.value ?? values.label : undefined;
      return v === undefined || String(t.value) === String(v);
    }
    return true;
  }

  function refind(t, values) {
    if (!t || !t.role || !t.name) return { el: null, why: 'no_target' };
    if (t.origin && fold(t.origin) !== fold(location.origin)) return { el: null, why: 'other_origin' };
    if (t.path && pathOf(t.path).toLowerCase() !== pathOf(location.pathname).toLowerCase()) return { el: null, why: 'other_page' };
    if (!valuesMatch(t, values)) return { el: null, why: 'values_changed' };
    const role = fold(t.role);
    const want = fold(t.name);
    const fields = JSON.stringify([...(t.formFields || [])].map(fold).sort());
    const hits = [];
    for (const el of document.querySelectorAll(INTERACTIVE_SEL)) {
      if (fold(roleOf(el)) !== role || fold(nameOf(el)) !== want || !visible(el)) continue;
      if (JSON.stringify(formFieldNames(el)) !== fields) continue;
      if (t.formValues && !sameMap(t.formValues, formValuesOf(el))) continue;
      hits.push(el);
      if (hits.length > 1) break;
    }
    if (hits.length === 1) return { el: hits[0], why: null };
    return { el: null, why: hits.length ? 'ambiguous' : 'not_found' };
  }

  function nativeSet(el, value) {
    const proto = el.tagName.toLowerCase() === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
  }

  function fire(el, type, init = {}) {
    const Ctor = type.startsWith('pointer') && typeof PointerEvent === 'function' ? PointerEvent : type.startsWith('key') ? KeyboardEvent : type === 'input' ? (typeof InputEvent === 'function' ? InputEvent : Event) : type.startsWith('mouse') ? MouseEvent : Event;
    el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  }

  function doClick(el) {
    try {
      el.scrollIntoView({ block: 'center', inline: 'center' });
    } catch {
      // jsdom
    }
    if (typeof el.focus === 'function') el.focus();
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) fire(el, t, { button: 0 });
    el.click();
  }

  function doType(el, value, clear, submit) {
    if (typeof el.focus === 'function') el.focus();
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      nativeSet(el, clear === false ? `${el.value}${value}` : value);
      fire(el, 'input', { data: value, inputType: 'insertText' });
      fire(el, 'change');
    } else {
      if (clear !== false) {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, value);
      if (!ok) {
        el.textContent = clear === false ? `${el.textContent}${value}` : value;
        fire(el, 'input', { data: value, inputType: 'insertText' });
      }
    }
    if (submit) {
      fire(el, 'keydown', { key: 'Enter', code: 'Enter', keyCode: 13 });
      fire(el, 'keyup', { key: 'Enter', code: 'Enter', keyCode: 13 });
      const form = el.form || el.closest('form');
      if (form) {
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.submit();
      }
    }
  }

  function doSelect(el, value, label) {
    if (el.tagName.toLowerCase() !== 'select') return false;
    const opts = Array.from(el.options);
    const opt =
      (value !== undefined && value !== null && opts.find((o) => o.value === String(value))) ||
      (label !== undefined && label !== null && opts.find((o) => norm(o.textContent) === norm(label)));
    if (!opt) return false;
    el.value = opt.value;
    fire(el, 'input');
    fire(el, 'change');
    return true;
  }

  /**
   * The acting step, with the last local checks in the same tick:
   * origin → element (same fingerprint, else re-find by role + name per §7a) → field rule → commit
   * rule (a commit needs an approved hold) → act. dryRun stops before the act (the CDP path clicks
   * with Chrome's own input events at the returned rect).
   */
  function act(a = {}) {
    if (a.origin && a.origin !== location.origin) return { error: 'origin_mismatch', origin: location.origin };
    const action = a.action;
    if (action !== 'click' && action !== 'type' && action !== 'select') return { error: 'failed', why: 'unknown_action' };
    const value = action === 'type' ? String(a.text == null ? '' : a.text) : undefined;
    const values = stepValuesOf(action, a);
    // The values to type / select must be the approved ones, whatever the page looks like.
    if (a.expectedTarget && !valuesMatch(a.expectedTarget, values)) return { stale: true, why: 'values_changed' };
    let el = a.ref ? resolve(a.snapshotId, a.ref) : null;
    let matched = null;
    if (el && visible(el)) {
      matched = 'same';
      if (a.expectedFp && fingerprint(el) !== a.expectedFp) matched = null;
      if (matched && a.expectedSnap && snapHash(el) !== a.expectedSnap) matched = null;
    }
    if (!matched && a.expectedTarget) {
      const r = refind(a.expectedTarget, values);
      if (!r.el) return { stale: true, why: r.why };
      el = r.el;
      matched = 'refound';
    }
    if (!matched) return { stale: true, why: el ? 'changed' : 'stale_ref' };
    const kind = fieldKind(el);
    if (REFUSED_KINDS.has(kind)) return { refused: 'secret_field', kind };
    // Clicking or selecting inside a secret field is refused too (no focus, no paste).
    const commit = commitOut(commitInfo(el, { action, submit: !!a.submit }));
    const d = describe(el, action, a);
    if (commit.is && !a.approved) return { needsApproval: true, commit, ...d };
    if (el.disabled) return { error: 'failed', why: 'disabled', ...d };
    if (a.dryRun) {
      if (action === 'type' && typeof el.focus === 'function') el.focus();
      try {
        el.scrollIntoView({ block: 'center', inline: 'center' });
      } catch {
        // jsdom
      }
      // The CDP path checks this same element again right before Chrome's input (cdpCheck). The
      // element is kept here, in the extension's own world, where the page cannot swap it.
      const t = new Uint8Array(8);
      crypto.getRandomValues(t);
      const cdpToken = Array.from(t, (b) => b.toString(16).padStart(2, '0')).join('');
      state.cdp = { el, action, token: cdpToken, approved: !!a.approved, submit: !!a.submit };
      return { ready: true, matched, commit, ...d, rect: rectOf(el), cdpToken };
    }
    if (action === 'click') doClick(el);
    else if (action === 'type') doType(el, value, a.clear, !!a.submit);
    else if (!doSelect(el, a.value, a.label)) return { error: 'failed', why: 'no_such_option', ...d };
    return { done: true, matched, commit, ...d };
  }

  /**
   * The last check before a CDP click / insertText, in the same element the dry run checked: still
   * on the page and visible, same origin, not a refused field, no new commit, and for a click the
   * element (or its child) is what sits under the point Chrome will press; for typing, after the
   * optional clear, the element holds the focus. Any change → no input at all.
   */
  function cdpCheck(a = {}) {
    const c = state.cdp;
    state.cdp = null;
    if (!c || !a.token || c.token !== a.token) return { ok: false, why: 'changed' };
    if (a.origin && a.origin !== location.origin) return { ok: false, why: 'origin_mismatch' };
    const el = c.el;
    if (!el || !el.isConnected || !visible(el)) return { ok: false, why: 'changed' };
    if (REFUSED_KINDS.has(fieldKind(el))) return { ok: false, why: 'secret_field', kind: fieldKind(el) };
    const commit = commitOut(commitInfo(el, { action: c.action, submit: c.submit }));
    if (commit.is && !c.approved) return { ok: false, why: 'commit' };
    if (c.action === 'click') {
      const r = el.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
      if (!hit || !(hit === el || el.contains(hit))) return { ok: false, why: 'covered' };
      return { ok: true, x, y };
    }
    if (typeof el.focus === 'function') el.focus();
    if (a.clear) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea') {
        nativeSet(el, '');
        fire(el, 'input', { inputType: 'deleteContentBackward' });
      } else {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        if (!(typeof document.execCommand === 'function' && document.execCommand('delete', false))) el.textContent = '';
      }
    }
    const active = document.activeElement;
    if (!active || !(active === el || el.contains(active))) return { ok: false, why: 'focus_moved' };
    if (REFUSED_KINDS.has(fieldKind(active))) return { ok: false, why: 'secret_field', kind: fieldKind(active) };
    return { ok: true };
  }

  // ───────── scroll and wait ─────────
  function scroll(a = {}) {
    if (a.origin && a.origin !== location.origin) return { error: 'origin_mismatch', origin: location.origin };
    if (a.ref) {
      const el = resolve(a.snapshotId, a.ref);
      if (!el) return { error: 'stale', why: 'stale_ref' };
      try {
        el.scrollIntoView({ block: 'center' });
      } catch {
        // jsdom
      }
      return { scrolled: true, y: Math.round(window.scrollY) };
    }
    const dy = Math.max(-5000, Math.min(5000, Number(a.dy) || 600));
    window.scrollBy(0, dy);
    return { scrolled: true, y: Math.round(window.scrollY) };
  }

  function waitFor(a = {}) {
    if (a.origin && a.origin !== location.origin) return { error: 'origin_mismatch', origin: location.origin };
    const timeoutMs = Math.max(100, Math.min(20000, Number(a.timeoutMs) || 10000));
    const want = a.text ? norm(a.text) : '';
    const met = () => {
      if (a.urlMatch && !location.href.includes(String(a.urlMatch))) return false;
      if (want && !norm(visibleText(200000)).includes(want)) return false;
      if (a.ref) {
        const el = resolve(a.snapshotId, a.ref);
        if (!el || !visible(el)) return false;
      }
      return true;
    };
    if (met()) return { met: true, url: location.href };
    return new Promise((done) => {
      let finished = false;
      const finish = (ok) => {
        if (finished) return;
        finished = true;
        obs.disconnect();
        clearInterval(poll);
        clearTimeout(timer);
        done({ met: ok, url: location.href });
      };
      const obs = new MutationObserver(() => met() && finish(true));
      obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
      const poll = setInterval(() => met() && finish(true), 500);
      const timer = setTimeout(() => finish(met()), timeoutMs);
    });
  }

  // ───────── overlays (outline, highlight) ─────────
  function overlayBox(rect, color, note) {
    const host = document.createElement('div');
    host.setAttribute('data-viq-overlay', '1');
    Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: '0', height: '0', zIndex: '2147483647', pointerEvents: 'none' });
    const root = host.attachShadow ? host.attachShadow({ mode: 'closed' }) : host;
    const box = document.createElement('div');
    Object.assign(box.style, {
      position: 'fixed',
      left: `${rect.x - 4}px`,
      top: `${rect.y - 4}px`,
      width: `${rect.w + 8}px`,
      height: `${rect.h + 8}px`,
      border: `3px solid ${color}`,
      borderRadius: '6px',
      boxSizing: 'border-box',
      pointerEvents: 'none',
    });
    root.appendChild(box);
    if (note) {
      const tag = document.createElement('div');
      tag.textContent = note;
      Object.assign(tag.style, {
        position: 'fixed',
        left: `${Math.max(4, rect.x - 4)}px`,
        top: `${rect.y + rect.h + 8}px`,
        maxWidth: '320px',
        padding: '6px 8px',
        background: '#3d342b',
        color: '#fff',
        font: '13px/1.4 -apple-system, Segoe UI, Roboto, sans-serif',
        borderRadius: '6px',
        pointerEvents: 'none',
      });
      root.appendChild(tag);
    }
    (document.body || document.documentElement).appendChild(host);
    state.overlays.add(host);
    return host;
  }

  function outline(el) {
    removeOutline();
    const host = overlayBox(rectOf(el), '#d9480f', '');
    host.setAttribute('data-viq-outline', '1');
    return true;
  }

  function removeOutline() {
    for (const h of [...state.overlays]) {
      if (h.getAttribute('data-viq-outline')) {
        h.remove();
        state.overlays.delete(h);
      }
    }
    return true;
  }

  function highlight(a = {}) {
    if (a.origin && a.origin !== location.origin) return { error: 'origin_mismatch', origin: location.origin };
    const el = resolve(a.snapshotId, a.ref);
    if (!el || !visible(el)) return { error: 'stale', why: 'stale_ref' };
    try {
      el.scrollIntoView({ block: 'center' });
    } catch {
      // jsdom
    }
    const host = overlayBox(rectOf(el), '#2f6b3a', clean(stripSecrets(a.note || ''), 200));
    setTimeout(() => {
      host.remove();
      state.overlays.delete(host);
    }, 120000);
    return { shown: true };
  }

  function clearOverlays() {
    for (const h of state.overlays) h.remove();
    state.overlays.clear();
    unblur();
    return true;
  }

  // ───────── blur before screenshots ─────────
  const BLUR_NAME = /otp|cvv|cvc|card.?num|iban|upi|vpa|\bpin\b|passcode|aadhaar|aadhar|\bpan( ?no| number)?\b|password|पासवर्ड|ओटीपी/i;

  function blurDoc(doc) {
    let fields = 0;
    const mark = (el) => {
      if (state.blurred.has(el)) return false;
      state.blurred.set(el, el.style.filter);
      el.style.filter = 'blur(10px)';
      return true;
    };
    for (const el of doc.querySelectorAll('input, textarea, select, [contenteditable]')) {
      const kind = fieldKind(el);
      const hay = [el.getAttribute('name'), el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('autocomplete'), labelText(el)]
        .filter(Boolean)
        .join(' ');
      if ((REFUSED_KINDS.has(kind) && kind !== 'file') || BLUR_NAME.test(hay)) if (mark(el)) fields++;
    }
    if (doc.body) {
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let n = 0;
      for (let t = walker.nextNode(); t && n < 20000; t = walker.nextNode(), n++) {
        if (SECRET_TEST.test(t.nodeValue || '') && t.parentElement) mark(t.parentElement);
      }
      // Values typed into ordinary fields can hold a key too.
      for (const el of doc.querySelectorAll('input, textarea')) if (SECRET_TEST.test(el.value || '')) mark(el);
    }
    return fields;
  }

  /** Blurs secret fields (top frame and same-origin frames) and secret-looking text. Returns the field count. */
  function blur() {
    let fields = blurDoc(document);
    for (const f of document.querySelectorAll('iframe, frame')) {
      try {
        if (f.contentDocument) fields += blurDoc(f.contentDocument);
      } catch {
        // cross-origin frame: not ours to touch (it has no refs either)
      }
    }
    return { blurredFields: fields, marked: state.blurred.size };
  }

  function unblur() {
    for (const [el, prev] of state.blurred) el.style.filter = prev || '';
    state.blurred.clear();
    return true;
  }

  function pageInfo() {
    return { url: location.href, origin: location.origin, title: clean(document.title, 200), ready: document.readyState };
  }

  const api = {
    version: VERSION,
    sha256,
    snapshot,
    probe,
    act,
    cdpCheck,
    find,
    refind: (t, values) => {
      const r = refind(t, values);
      return { found: !!r.el, why: r.why };
    },
    scroll,
    waitFor,
    highlight,
    outline: (a = {}) => {
      const el = resolve(a.snapshotId, a.ref);
      return el ? outline(el) : false;
    },
    removeOutline,
    clearOverlays,
    blur,
    unblur,
    pageInfo,
    // For the specs and the probe.
    fieldKind,
    commitInfo,
    fingerprint,
    snapHash,
    targetOf,
    targetHash,
    resolve,
    visibleText,
  };
  Object.defineProperty(globalThis, '__viqAgent', { value: Object.freeze(api), writable: false, configurable: true });
})();
