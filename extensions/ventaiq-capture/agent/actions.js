// VentaIQ Capture 1.9.0 — everything the extension can do, as named actions
// (docs/extension/agent-panel-v2.md §4). The same list lives in the backend
// (backend/src/modules/vendors/capture-agent-actions.ts); test/actions.spec.js keeps the names equal.
//
// A chip, a submitted form and an answer of the chat AI all go through run(). run() never trusts
// where the request came from:
//   • an unknown action, or one the page type does not offer, is refused;
//   • params are cleaned against this catalogue (types, ranges, lists; other keys are dropped);
//   • an action marked `confirm` always comes back as a confirm card first. Only the panel's own
//     trusted click on that card may pass `confirmed: true`. Whatever the AI answered, it cannot
//     skip the card;
//   • an action the chat AI named (ctx.fromAi) runs without a card only when it is in AI_DIRECT:
//     reading, showing, pausing and stopping. Anything that saves into VentaIQ, spends AI, changes a
//     setting or writes on a page gets a confirm card first, because the AI also reads text the page
//     controls (its title, the selection) and must not be steered by it;
//   • an action marked `manager` needs an owner, admin or manager. A role this browser does not know
//     (it is only told once the browser is paired) is not refused here: VentaIQ checks it.
// The work itself is done by handlers the panel passes in (they call the worker's messages, so tool
// scopes and VentaIQ's own checks apply as before).
(function (root) {
  if (root.VentaiqActions) return;

  const N = (min, max, dflt) => ({ type: 'number', min, max, ...(dflt != null ? { default: dflt } : {}) });
  const S = (max = 200) => ({ type: 'text', max });
  const E = (...options) => ({ type: 'select', options });
  const B = () => ({ type: 'checkbox' });
  const L = (max = 30) => ({ type: 'tags', max });
  const req = (spec) => ({ ...spec, required: true });

  // confirm: a confirm card first. manager: owner / admin / manager only. needs: what must be true
  // before it can run ('connected' = signed in, 'tab' = a web page in the active tab, 'device' = this
  // browser is paired for browser hands).
  const CATALOG = {
    'connect': { params: {} },
    'disconnect': { confirm: true, danger: true, params: {} },
    'settings.save': {
      params: {
        importAs: E('vendor', 'lead'),
        tags: S(500),
        callTask: B(),
        dailyLimit: N(10, 1000),
        delaySeconds: N(8, 60),
        language: E('english', 'hinglish', 'hindi'),
      },
    },
    'site.allow': { confirm: true, needs: ['connected'], params: { hosts: req(L(10)) } },
    'recipe.teach': {
      manager: true,
      needs: ['connected', 'tab'],
      params: { want: req(E('product', 'list', 'detail')), fields: L(30), listRecipeKey: S(60) },
    },
    'recipe.save': { confirm: true, manager: true, needs: ['connected'], params: { proposalId: S(60) } },
    'list.capture': { needs: ['connected', 'tab'], params: { maxPages: req(N(1, 1000, 50)) } },
    'job.stop': { params: { jobId: req(S(80)) } },
    'job.pause': { params: { jobId: req(S(80)) } },
    'job.resume': { params: { jobId: req(S(80)), morePages: N(1, 1000) } },
    'page.save': { needs: ['connected', 'tab'], params: { importAs: E('vendor', 'lead') } },
    'page.saveAll': { needs: ['connected', 'tab'], params: {} },
    'page.aiRead': { needs: ['connected', 'tab'], params: {} },
    'dataset.show': { needs: ['connected'], params: { key: req(S(60)) } },
    'lookup.start': {
      confirm: true,
      needs: ['connected', 'device'],
      params: {
        datasetKey: req(S(60)),
        nameColumn: req(S(60)),
        cityColumn: S(60),
        limitRows: N(1, 100000),
        sources: { type: 'multiselect', options: ['google', 'justdial', 'indiamart'] },
      },
    },
    'lookup.pause': { needs: ['connected', 'device'], params: { jobId: S(80) } },
    'lookup.resume': { needs: ['connected', 'device'], params: { jobId: S(80) } },
    'lookup.cancel': { confirm: true, danger: true, needs: ['connected'], params: { jobId: S(80) } },
    'lookup.status': { needs: ['connected'], params: {} },
    'dataset.saveAsLeads': {
      confirm: true,
      manager: true,
      needs: ['connected'],
      params: {
        key: req(S(60)),
        mapping: { type: 'map', keys: ['name', 'phone', 'email', 'company', 'city', 'state'] },
        tags: L(10),
        limit: N(1, 2000),
      },
    },
    'buylead.check': { needs: ['connected', 'tab'], params: {} },
    'buylead.buy': { confirm: true, needs: ['connected', 'tab'], params: { key: req(S(200)) } },
    'buylead.buyPicks': { confirm: true, needs: ['connected', 'tab'], params: {} },
    'buylead.pause': { needs: ['connected'], params: {} },
    'buylead.status': { needs: ['connected'], params: {} },
    'comment.start': { needs: ['connected'], params: { platform: E('instagram', 'facebook') } },
    'comment.add': { needs: ['connected', 'tab'], params: { open: B() } },
    'comment.next': { needs: ['connected'], params: {} },
    'comment.skip': { needs: ['connected'], params: {} },
    'comment.redraft': { needs: ['connected'], params: {} },
    'comment.stop': { params: {} },
    'linkedin.start': { needs: ['connected'], params: {} },
    'linkedin.add': { needs: ['connected', 'tab'], params: { open: B() } },
    'linkedin.next': { needs: ['connected'], params: {} },
    'linkedin.skip': { needs: ['connected'], params: {} },
    'linkedin.redraft': { needs: ['connected'], params: {} },
    'linkedin.stop': { params: {} },
    'device.pair': { confirm: true, needs: ['connected'], params: {} },
    'device.disconnect': { confirm: true, danger: true, params: {} },
    'hands.start': { confirm: true, needs: ['connected', 'device', 'tab'], params: { goal: req(S(2000)) } },
    'hands.stop': { params: {} },
    'help': { params: {} },
  };

  const MANAGER_ROLES = new Set(['owner', 'admin', 'manager', 'super_admin']);
  const names = () => Object.keys(CATALOG);
  const has = (name) => Object.prototype.hasOwnProperty.call(CATALOG, String(name));
  const needsConfirm = (name) => has(name) && !!CATALOG[name].confirm;
  const managerOnly = (name) => has(name) && !!CATALOG[name].manager;
  const roleAllows = (name, role) => !managerOnly(name) || !role || MANAGER_ROLES.has(String(role).toLowerCase());
  // What the chat AI may start without a confirm card (nothing here saves, spends or changes a setting).
  const AI_DIRECT = new Set(['help', 'connect', 'list.capture', 'job.stop', 'job.pause', 'job.resume', 'dataset.show', 'lookup.status', 'lookup.pause', 'buylead.status', 'buylead.pause', 'hands.stop', 'comment.stop', 'linkedin.stop']);
  const aiNeedsConfirm = (name) => has(name) && !CATALOG[name].confirm && !AI_DIRECT.has(name);

  const text = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  const toList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => text(x, 120)).filter(Boolean);

  /** One value against its spec: {ok, value} | {ok:false}. A missing value is {ok:true, value:undefined}. */
  function cleanValue(spec, v) {
    if (v === undefined || v === null || v === '') return { ok: true, value: undefined };
    if (spec.type === 'number') {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n)) return { ok: false };
      return { ok: true, value: Math.max(spec.min, Math.min(spec.max, n)) };
    }
    if (spec.type === 'checkbox') return { ok: true, value: v === true || v === 'true' || v === 1 || v === 'on' };
    if (spec.type === 'select') {
      const s = text(v, 60).toLowerCase();
      return spec.options.includes(s) ? { ok: true, value: s } : { ok: false };
    }
    if (spec.type === 'multiselect') {
      const list = [...new Set(toList(v).map((x) => x.toLowerCase()))].filter((x) => spec.options.includes(x));
      return { ok: true, value: list.length ? list : undefined };
    }
    if (spec.type === 'tags') {
      const list = [...new Set(toList(v))].slice(0, spec.max);
      return { ok: true, value: list.length ? list : undefined };
    }
    if (spec.type === 'map') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false };
      const out = {};
      for (const k of spec.keys) if (typeof v[k] === 'string' && v[k].trim()) out[k] = text(v[k], 60);
      return { ok: true, value: Object.keys(out).length ? out : undefined };
    }
    const s = text(v, spec.max || 200);
    return { ok: true, value: s || undefined };
  }

  /**
   * Params cleaned against the catalogue: unknown keys dropped, numbers clamped, defaults filled.
   * → { params, missing: [names of required params without a value], invalid: [names] }
   */
  function cleanParams(name, raw) {
    const out = { params: {}, missing: [], invalid: [] };
    if (!has(name)) return out;
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    for (const [key, spec] of Object.entries(CATALOG[name].params)) {
      const r = cleanValue(spec, src[key]);
      if (!r.ok) {
        out.invalid.push(key);
        if (spec.required) out.missing.push(key);
        continue;
      }
      if (r.value !== undefined) out.params[key] = r.value;
      else if (spec.required) out.missing.push(key);
    }
    return out;
  }

  /** The form card that asks for an action's params. Labels are extPanel.form.<action>.<param> keys. */
  function formFor(name, known = {}, only = null) {
    if (!has(name)) return null;
    const fields = [];
    for (const [key, spec] of Object.entries(CATALOG[name].params)) {
      if (only && !only.includes(key)) continue;
      if (spec.type === 'map') continue;
      const field = {
        name: key,
        type: spec.type,
        labelKey: `extPanel.form.${name}.${key}`,
        required: !!spec.required,
        ...(spec.min != null ? { min: spec.min, max: spec.max } : {}),
        ...(spec.options ? { options: spec.options.map((value) => ({ value, labelKey: `extPanel.opt.${value}` })) } : {}),
      };
      const value = known[key] !== undefined ? known[key] : spec.default;
      if (value !== undefined) field.default = value;
      fields.push(field);
    }
    return { id: `f_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, action: name, titleKey: `extPanel.action.${name}`, fields, known: { ...known } };
  }

  const newId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  /**
   * What happens with a request to run `name` (pure, no side effect):
   *   { kind: 'refuse', code }                      unknown | not_offered | manager_only | needs_<x>
   *   { kind: 'form', form }                         a required param is missing
   *   { kind: 'confirm', confirm: {id, action, params, danger} }   the action needs the person's yes
   *   { kind: 'run', params }                        go
   * ctx: { role, offered?: string[], confirmed?: boolean, fromAi?: boolean, have?: {connected, tab, device} }
   */
  function plan(name, raw, ctx = {}) {
    if (!has(name)) return { kind: 'refuse', code: 'unknown', action: String(name || '') };
    if (Array.isArray(ctx.offered) && !ctx.offered.includes(name)) return { kind: 'refuse', code: 'not_offered', action: name };
    if (!roleAllows(name, ctx.role)) return { kind: 'refuse', code: 'manager_only', action: name };
    const have = ctx.have || {};
    for (const need of CATALOG[name].needs || []) {
      if (have[need] === false) return { kind: 'refuse', code: `needs_${need}`, action: name };
    }
    const { params, missing } = cleanParams(name, raw);
    if (missing.length) return { kind: 'form', form: formFor(name, params), missing };
    // Only the panel's trusted click sets confirmed === true (a truthy string from anywhere else is not enough).
    const fromChat = ctx.fromAi === true && aiNeedsConfirm(name);
    if ((CATALOG[name].confirm || fromChat) && ctx.confirmed !== true) {
      return { kind: 'confirm', confirm: { id: newId('c'), action: name, params, danger: !!CATALOG[name].danger, titleKey: `extPanel.action.${name}`, ...(fromChat ? { fromChat: true } : {}) } };
    }
    return { kind: 'run', params };
  }

  /**
   * Runs an action through its handler. ctx.handlers[name](params, ctx) does the work.
   * → the plan (refuse / form / confirm) when it may not run yet, else { kind: 'done', action, params, result }.
   */
  async function run(name, raw, ctx = {}) {
    const p = plan(name, raw, ctx);
    if (p.kind !== 'run') return p;
    const handler = ctx.handlers && ctx.handlers[name];
    if (typeof handler !== 'function') return { kind: 'refuse', code: 'no_handler', action: name };
    const result = await handler(p.params, ctx);
    return { kind: 'done', action: name, params: p.params, result };
  }

  /**
   * An answer of the chat endpoint, made safe before the panel acts on it (pure):
   *   reply   → text + chips whose actions exist and are offered (their params cleaned)
   *   form    → only for a known, offered action; fields limited to known types
   *   confirm → kept as a request to run that action: plan() builds the real card
   *   action  → { name, params } + up to 2 follow-ups; plan() still forces confirm cards
   */
  function safeAnswer(ans, offered) {
    const a = ans && typeof ans === 'object' ? ans : {};
    const ok = (n) => has(n) && (!Array.isArray(offered) || offered.includes(n));
    const out = { kind: 'reply', text: text(a.text, 1200), chips: [] };
    // One of the server's fixed lines: the panel shows its own translation of the key.
    if (typeof a.textKey === 'string' && /^extPanel\.chat\.[a-zA-Z]{1,30}$/.test(a.textKey)) out.textKey = a.textKey;
    const chips = (Array.isArray(a.chips) ? a.chips : []).slice(0, 6);
    for (const c of chips) {
      if (!c || !ok(c.action)) continue;
      // The chip shows the panel's own name of the action (labelKey) when it has one, so a label the
      // AI wrote can never say one thing while the chip does another.
      out.chips.push({ label: text(c.label, 60) || c.action, labelKey: `extPanel.action.${c.action}`, action: c.action, params: cleanParams(c.action, c.params).params });
    }
    if (a.kind === 'action' && a.action && ok(a.action.name)) {
      const then = (Array.isArray(a.then) ? a.then : [])
        .slice(0, 2)
        .filter((t) => t && ok(t.name))
        .map((t) => ({ name: t.name, params: cleanParams(t.name, t.params).params }));
      return { ...out, kind: 'action', action: { name: a.action.name, params: cleanParams(a.action.name, a.action.params).params }, then };
    }
    if (a.kind === 'confirm' && a.confirm && ok(a.confirm.action)) {
      // The server's lines (an estimate, counts) are shown as plain text on the card plan() builds.
      const lines = (Array.isArray(a.confirm.lines) ? a.confirm.lines : []).slice(0, 6).map((l) => text(l, 240)).filter(Boolean);
      return { ...out, kind: 'action', action: { name: a.confirm.action, params: cleanParams(a.confirm.action, a.confirm.params).params }, then: [], lines };
    }
    if (a.kind === 'form' && a.form && ok(a.form.action)) {
      const spec = CATALOG[a.form.action].params;
      const fields = (Array.isArray(a.form.fields) ? a.form.fields : [])
        .slice(0, 12)
        .filter((f) => f && typeof f.name === 'string' && spec[f.name] && spec[f.name].type !== 'map')
        .map((f) => {
          const s = spec[f.name];
          // A text param the server sent with choices (the columns of the data set) stays a select.
          const choices = s.type === 'text' && Array.isArray(f.options) ? [...new Set(f.options.map((o) => text(o && typeof o === 'object' ? o.value : o, 60)).filter(Boolean))].slice(0, 40) : [];
          if (choices.length) {
            const dflt = text(f.default, 60);
            return {
              name: f.name,
              type: 'select',
              label: text(f.label, 80) || f.name,
              labelKey: `extPanel.form.${a.form.action}.${f.name}`,
              required: !!s.required,
              options: choices.map((value) => ({ value, label: value })),
              ...(choices.includes(dflt) ? { default: dflt } : {}),
            };
          }
          return {
            name: f.name,
            type: s.type,
            label: text(f.label, 80) || f.name,
            labelKey: `extPanel.form.${a.form.action}.${f.name}`,
            required: !!s.required,
            ...(s.min != null ? { min: s.min, max: s.max } : {}),
            ...(s.options ? { options: s.options.map((value) => ({ value, labelKey: `extPanel.opt.${value}` })) } : {}),
            ...(f.default !== undefined && cleanValue(s, f.default).ok ? { default: cleanValue(s, f.default).value } : s.default != null ? { default: s.default } : {}),
            ...(f.help ? { help: text(f.help, 200) } : {}),
            ...(f.placeholder ? { placeholder: text(f.placeholder, 80) } : {}),
          };
        });
      // What the server already knows (its defaults for params the form does not show, such as the
      // mapping of "Save as leads") travels with the form, cleaned like any other params.
      const known = {};
      for (const f of Array.isArray(a.form.fields) ? a.form.fields.slice(0, 40) : []) {
        if (!f || typeof f.name !== 'string' || f.default === undefined || f.default === null || f.default === '') continue;
        const [head, sub] = f.name.split('.');
        if (sub && spec[head] && spec[head].type === 'map') known[head] = { ...(known[head] || {}), [sub]: f.default };
      }
      if (fields.length || Object.keys(known).length) {
        return { ...out, kind: 'form', form: { id: newId('f'), action: a.form.action, title: text(a.form.title, 80), titleKey: `extPanel.action.${a.form.action}`, fields, known: cleanParams(a.form.action, known).params } };
      }
    }
    return out;
  }

  // ── Chips: one tap = one action, no AI (docs §2 table) ──
  const CHIPS = {
    list: ['list.capture', 'list.captureAll', 'lookup.find', 'dataset.leads', 'dataset.show'],
    list_untaught: ['recipe.teach.list', 'page.aiRead', 'hands.help'],
    detail: ['page.save', 'page.saveLead', 'page.aiRead', 'recipe.teach.detail'],
    indiamart_buyleads: ['buylead.check', 'buylead.buyPicks', 'buylead.pause', 'buylead.status'],
    stonecontact: ['page.save', 'page.saveAll', 'settings.importAs'],
    linkedin: ['linkedin.start', 'linkedin.add', 'linkedin.addOpen', 'linkedin.next', 'linkedin.skip', 'linkedin.redraft', 'linkedin.stop'],
    social: ['comment.start', 'comment.add', 'comment.addOpen', 'comment.redraft', 'comment.skip', 'comment.stop'],
    ventaiq_app: ['app.capture', 'app.datasets', 'lookup.status', 'hands.help'],
    blocked: [],
    generic: ['recipe.teach.any', 'page.aiRead', 'hands.help', 'help'],
  };
  const ALWAYS = ['settings.open', 'help'];
  // A chip id → the action it runs and its fixed params (a chip without `action` opens something in the panel).
  const CHIP_DEFS = {
    'list.capture': { action: 'list.capture', params: {}, form: true },
    'list.captureAll': { action: 'list.capture', params: { maxPages: 1000 } },
    'lookup.find': { flow: 'lookup' },
    'dataset.leads': { flow: 'leads' },
    'dataset.show': { flow: 'dataset' },
    'recipe.teach.list': { action: 'recipe.teach', params: { want: 'list' } },
    'recipe.teach.detail': { action: 'recipe.teach', params: { want: 'detail' }, form: true },
    'recipe.teach.any': { action: 'recipe.teach', params: {}, form: true },
    'page.save': { action: 'page.save', params: {} },
    'page.saveLead': { action: 'page.save', params: { importAs: 'lead' } },
    'page.saveAll': { action: 'page.saveAll', params: {} },
    'page.aiRead': { action: 'page.aiRead', params: {} },
    'settings.importAs': { action: 'settings.save', params: {}, form: ['importAs'] },
    'settings.open': { flow: 'settings' },
    'buylead.check': { action: 'buylead.check', params: {} },
    'buylead.buyPicks': { action: 'buylead.buyPicks', params: {} },
    'buylead.pause': { action: 'buylead.pause', params: {} },
    'buylead.status': { action: 'buylead.status', params: {} },
    'linkedin.start': { action: 'linkedin.start', params: {} },
    'linkedin.add': { action: 'linkedin.add', params: {} },
    'linkedin.addOpen': { action: 'linkedin.add', params: { open: true } },
    'linkedin.next': { action: 'linkedin.next', params: {} },
    'linkedin.skip': { action: 'linkedin.skip', params: {} },
    'linkedin.redraft': { action: 'linkedin.redraft', params: {} },
    'linkedin.stop': { action: 'linkedin.stop', params: {} },
    'comment.start': { action: 'comment.start', params: {} },
    'comment.add': { action: 'comment.add', params: {} },
    'comment.addOpen': { action: 'comment.add', params: { open: true } },
    'comment.redraft': { action: 'comment.redraft', params: {} },
    'comment.skip': { action: 'comment.skip', params: {} },
    'comment.stop': { action: 'comment.stop', params: {} },
    'app.capture': { flow: 'open', path: '/dashboard/web-capture' },
    'app.datasets': { flow: 'open', path: '/dashboard/web-capture' },
    'lookup.status': { action: 'lookup.status', params: {} },
    'hands.help': { flow: 'hands' },
    help: { action: 'help', params: {} },
    connect: { action: 'connect', params: {} },
  };

  /** The chip ids for a page: { page: [...], always: [...] } (pure). */
  function chipsFor(page, state = {}) {
    if (!state.connected) return { page: ['connect'], always: ['help'] };
    const p = page || {};
    let key = CHIPS[p.siteType] ? p.siteType : 'generic';
    if (key === 'list' && !(p.recipe && p.recipe.hasList)) key = 'list_untaught';
    return { page: [...CHIPS[key]], always: key === 'generic' ? ['settings.open'] : [...ALWAYS] };
  }

  /** The action names the chat may answer with on this page (sent as `actions`; the server filters to them). */
  function offeredActions(page, state = {}) {
    if (!state.connected) return ['connect', 'help'];
    const out = new Set(['settings.save', 'job.stop', 'job.pause', 'job.resume', 'lookup.status', 'lookup.pause', 'lookup.resume', 'lookup.cancel', 'dataset.show', 'buylead.status', 'buylead.pause', 'help', 'disconnect', 'hands.stop', 'comment.stop', 'linkedin.stop', 'comment.start', 'linkedin.start']);
    const { page: chips } = chipsFor(page, state);
    for (const id of chips) if (CHIP_DEFS[id] && CHIP_DEFS[id].action) out.add(CHIP_DEFS[id].action);
    const type = (page && page.siteType) || 'generic';
    if (type === 'list' || type === 'ventaiq_app') for (const a of ['lookup.start', 'dataset.saveAsLeads']) out.add(a);
    if (type !== 'blocked') {
      out.add('site.allow');
      if (state.devicePaired) out.add('hands.start');
      else out.add('device.pair');
    }
    if (type === 'indiamart_buyleads') out.add('buylead.buy');
    if (type === 'social') for (const a of ['comment.next', 'comment.add', 'comment.skip', 'comment.redraft']) out.add(a);
    if (type === 'linkedin') for (const a of ['linkedin.next', 'linkedin.add', 'linkedin.skip', 'linkedin.redraft']) out.add(a);
    return [...out].filter(has);
  }

  /**
   * The few things a typed message can mean without the AI (used only when VentaIQ's chat does not
   * answer, so typing still works offline): → { name, params } | { flow } | null. English and the
   * common Hinglish words; anything else stays unanswered and the chips are offered.
   */
  function localIntent(message, state = {}) {
    const m = ` ${String(message || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()} `;
    const any = (...words) => words.some((w) => m.includes(` ${w} `) || m.includes(` ${w}`));
    const job = (state.jobs || []).find((j) => ['running', 'waiting', 'paused', 'needs_you'].includes(j.state));
    if (any('stop', 'ruk', 'roko', 'band karo', 'cancel') && job) return { name: 'job.stop', params: { jobId: job.jobId } };
    if (any('pause', 'thoda ruk') && job) return { name: 'job.pause', params: { jobId: job.jobId } };
    if (any('resume', 'continue', 'chalu', 'aage') && job) return { name: 'job.resume', params: { jobId: job.jobId } };
    if (any('connect', 'login', 'sign in', 'jodo')) return { name: 'connect', params: {} };
    if (any('setting', 'settings')) return { flow: 'settings' };
    if (any('phone', 'number', 'mobile', 'contact')) return { flow: 'lookup' };
    if (any('lead', 'leads')) return { flow: 'leads' };
    if (any('data set', 'dataset', 'rows dikha', 'show data')) return { flow: 'dataset' };
    const pages = / (\d{1,4}) (page|pages|panne)/.exec(m);
    if (any('all pages', 'sab page', 'saare page', 'sare page', 'every page', 'poori list', 'puri list')) return { name: 'list.capture', params: { maxPages: 1000 } };
    if (any('capture', 'scrape', 'utha', 'nikaal', 'nikal', 'read this list', 'list padh')) return { name: 'list.capture', params: pages ? { maxPages: Number(pages[1]) } : {} };
    if (any('teach', 'sikha')) return { name: 'recipe.teach', params: {} };
    if (any('help', 'kya kar', 'what can you')) return { name: 'help', params: {} };
    return null;
  }

  root.VentaiqActions = { CATALOG, CHIP_DEFS, AI_DIRECT, names, has, needsConfirm, aiNeedsConfirm, managerOnly, roleAllows, cleanParams, formFor, plan, run, safeAnswer, chipsFor, offeredActions, localIntent };
})(typeof window !== 'undefined' ? window : globalThis);
