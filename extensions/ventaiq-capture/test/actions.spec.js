/**
 * @jest-environment node
 *
 * agent/actions.js: the action catalogue (the same names as the backend's
 * capture-agent-actions.ts), the dispatcher every chip, form and chat answer goes through (params
 * cleaned, confirm cards forced, manager-only kept), the chips of each page type, and
 * agent/page-context.js's page type.
 */
const fs = require('fs');
const path = require('path');
const { load, REPO, EXT } = require('./helpers');

load('agent/actions.js');
const A = globalThis.VentaiqActions;

// docs/extension/agent-panel-v2.md §4 "Action list": C = confirm card required, M = manager only.
const CONFIRM = ['disconnect', 'site.allow', 'recipe.save', 'lookup.start', 'lookup.cancel', 'dataset.saveAsLeads', 'buylead.buy', 'buylead.buyPicks', 'device.pair', 'device.disconnect', 'hands.start'];
const MANAGER = ['recipe.teach', 'recipe.save', 'dataset.saveAsLeads'];
const NAMES = [
  'connect', 'disconnect', 'settings.save', 'site.allow', 'recipe.teach', 'recipe.save', 'list.capture',
  'job.stop', 'job.pause', 'job.resume', 'page.save', 'page.saveAll', 'page.aiRead', 'dataset.show',
  'lookup.start', 'lookup.pause', 'lookup.resume', 'lookup.cancel', 'lookup.status', 'dataset.saveAsLeads',
  'buylead.check', 'buylead.buy', 'buylead.buyPicks', 'buylead.pause', 'buylead.status',
  'comment.start', 'comment.add', 'comment.next', 'comment.skip', 'comment.redraft', 'comment.stop',
  'linkedin.start', 'linkedin.add', 'linkedin.next', 'linkedin.skip', 'linkedin.redraft', 'linkedin.stop',
  'device.pair', 'device.disconnect', 'hands.start', 'hands.stop', 'help',
];

describe('the catalogue', () => {
  it('names every action of the spec, with its confirm and manager marks', () => {
    expect(A.names().sort()).toEqual([...NAMES].sort());
    expect(A.names().filter(A.needsConfirm).sort()).toEqual([...CONFIRM].sort());
    expect(A.names().filter(A.managerOnly).sort()).toEqual([...MANAGER].sort());
  });

  it('is the same list as the backend catalogue (capture-agent-actions.ts)', () => {
    const file = path.join(REPO, 'backend/src/modules/vendors/capture-agent-actions.ts');
    // The backend half ships in the same release; without it there is nothing to compare.
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    // Plain actions are written a('name', …); the comment and LinkedIn verbs are built from a list
    // (`comment.${verb}` with start / add / next / skip / redraft / stop).
    const backend = new Set([...text.matchAll(/\ba\(\s*'([a-zA-Z.]+)'/g)].map((m) => m[1]));
    for (const group of ['comment', 'linkedin']) {
      if (!text.includes(`\`${group}.\${verb}\``)) continue;
      for (const verb of ['start', 'add', 'next', 'skip', 'redraft', 'stop']) if (new RegExp(`\\b${verb}: '`).test(text)) backend.add(`${group}.${verb}`);
    }
    expect([...backend].sort()).toEqual(A.names().sort());
  });

  it('every chip runs a known action, opens a form of one, or starts a flow of the panel', () => {
    for (const [id, def] of Object.entries(A.CHIP_DEFS)) {
      if (def.flow) continue;
      expect([id, A.has(def.action)]).toEqual([id, true]);
      expect(A.cleanParams(def.action, def.params).invalid).toEqual([]);
    }
  });

  it('the panel has a handler for every action, and text for every title, field and chip', () => {
    const panel = fs.readFileSync(path.join(EXT, 'sidepanel.js'), 'utf8');
    const handlers = panel.slice(panel.indexOf('const HANDLERS = {'), panel.indexOf('const REFUSALS'));
    const messages = JSON.parse(fs.readFileSync(path.join(EXT, 'i18n/panel.json'), 'utf8')).messages;
    for (const name of A.names()) {
      expect([name, new RegExp(`^  '?${name.replace('.', '\\.')}'?: `, 'm').test(handlers)]).toEqual([name, true]);
      expect([name, !!messages[`extPanel.action.${name}`]]).toEqual([name, true]);
      for (const [param, spec] of Object.entries(A.CATALOG[name].params)) {
        if (spec.type !== 'map') expect([`${name}.${param}`, !!messages[`extPanel.form.${name}.${param}`]]).toEqual([`${name}.${param}`, true]);
      }
    }
    for (const id of Object.keys(A.CHIP_DEFS)) {
      const m = messages[`extPanel.chip.${id}`];
      expect([id, !!(m && m.english && m.hinglish && m.hindi)]).toEqual([id, true]);
    }
  });
});

describe('params', () => {
  it('clamps numbers, drops unknown keys, keeps only listed choices', () => {
    expect(A.cleanParams('list.capture', { maxPages: 99999, evil: 'x' })).toEqual({ params: { maxPages: 1000 }, missing: [], invalid: [] });
    expect(A.cleanParams('list.capture', { maxPages: '7' }).params).toEqual({ maxPages: 7 });
    expect(A.cleanParams('settings.save', { dailyLimit: 1, delaySeconds: 600, importAs: 'LEAD', language: 'klingon' })).toMatchObject({ params: { dailyLimit: 10, delaySeconds: 60, importAs: 'lead' }, invalid: ['language'] });
    expect(A.cleanParams('lookup.start', { datasetKey: 'cpwd-contractors', nameColumn: 'contractor', sources: ['google', 'bing'] }).params).toEqual({ datasetKey: 'cpwd-contractors', nameColumn: 'contractor', sources: ['google'] });
    expect(A.cleanParams('dataset.saveAsLeads', { key: 'k', mapping: { phone: 'phone', name: 'contractor', secret: 'x' } }).params.mapping).toEqual({ name: 'contractor', phone: 'phone' });
  });

  it('a missing required param becomes a form card with what is known filled in', () => {
    const p = A.plan('list.capture', {}, { role: 'agent' });
    expect(p.kind).toBe('form');
    expect(p.form).toMatchObject({ action: 'list.capture', fields: [{ name: 'maxPages', type: 'number', default: 50, min: 1, max: 1000, required: true }] });
    const teach = A.plan('recipe.teach', { fields: 'company, phone' }, { role: 'owner' });
    expect(teach.kind).toBe('form');
    expect(teach.form.fields.find((f) => f.name === 'fields').default).toEqual(['company', 'phone']);
    expect(teach.form.fields.find((f) => f.name === 'want').options.map((o) => o.value)).toEqual(['product', 'list', 'detail']);
  });
});

describe('the dispatcher', () => {
  const handlers = Object.fromEntries(NAMES.map((n) => [n, jest.fn(async (params) => ({ ran: n, params }))]));
  const ctx = (over = {}) => ({ role: 'owner', handlers, ...over });
  const FULL = { 'site.allow': { hosts: ['cpwd.gov.in'] }, 'lookup.start': { datasetKey: 'cpwd-contractors', nameColumn: 'contractor' }, 'dataset.saveAsLeads': { key: 'cpwd-contractors', mapping: { phone: 'phone' } }, 'buylead.buy': { key: 'k1' }, 'hands.start': { goal: 'fill the form' } };

  beforeEach(() => Object.values(handlers).forEach((h) => h.mockClear()));

  it('runs a plain action straight away', async () => {
    const r = await A.run('list.capture', { maxPages: 1000 }, ctx());
    expect(r).toMatchObject({ kind: 'done', action: 'list.capture', params: { maxPages: 1000 } });
    expect(handlers['list.capture']).toHaveBeenCalledTimes(1);
  });

  it('every confirm action comes back as a confirm card and nothing runs', async () => {
    for (const name of CONFIRM) {
      const r = await A.run(name, FULL[name] || {}, ctx());
      expect([name, r.kind]).toEqual([name, 'confirm']);
      expect(r.confirm).toMatchObject({ action: name });
      expect(handlers[name]).not.toHaveBeenCalled();
    }
  });

  it('only confirmed === true (the card\'s own click) runs a confirm action', async () => {
    for (const fake of ['true', 1, 'yes', {}, undefined]) {
      const r = await A.run('lookup.start', FULL['lookup.start'], ctx({ confirmed: fake }));
      expect(r.kind).toBe('confirm');
    }
    expect(handlers['lookup.start']).not.toHaveBeenCalled();
    const r = await A.run('lookup.start', FULL['lookup.start'], ctx({ confirmed: true }));
    expect(r.kind).toBe('done');
    expect(handlers['lookup.start']).toHaveBeenCalledWith({ datasetKey: 'cpwd-contractors', nameColumn: 'contractor' }, expect.anything());
  });

  it('dangerous confirms are marked', () => {
    expect(A.plan('disconnect', {}, ctx()).confirm.danger).toBe(true);
    expect(A.plan('lookup.cancel', {}, ctx()).confirm.danger).toBe(true);
    expect(A.plan('lookup.start', FULL['lookup.start'], ctx()).confirm.danger).toBe(false);
  });

  it('refuses unknown actions, actions the page did not offer, and manager actions for an agent', async () => {
    expect(await A.run('leads.deleteAll', {}, ctx())).toMatchObject({ kind: 'refuse', code: 'unknown' });
    expect(await A.run('__proto__', {}, ctx())).toMatchObject({ kind: 'refuse', code: 'unknown' });
    expect(await A.run('constructor', {}, ctx())).toMatchObject({ kind: 'refuse', code: 'unknown' });
    expect(await A.run('list.capture', { maxPages: 5 }, ctx({ offered: ['help'] }))).toMatchObject({ kind: 'refuse', code: 'not_offered' });
    for (const name of MANAGER) {
      expect(await A.run(name, FULL[name] || { want: 'list' }, ctx({ role: 'agent', confirmed: true }))).toMatchObject({ kind: 'refuse', code: 'manager_only' });
      expect(handlers[name]).not.toHaveBeenCalled();
    }
    expect((await A.run('recipe.teach', { want: 'list' }, ctx({ role: 'manager' }))).kind).toBe('done');
  });

  it('says what is missing before it can run: signed in, a web page, a paired browser', () => {
    expect(A.plan('list.capture', { maxPages: 5 }, ctx({ have: { connected: false } }))).toMatchObject({ kind: 'refuse', code: 'needs_connected' });
    expect(A.plan('list.capture', { maxPages: 5 }, ctx({ have: { connected: true, tab: false } }))).toMatchObject({ kind: 'refuse', code: 'needs_tab' });
    expect(A.plan('lookup.start', FULL['lookup.start'], ctx({ have: { connected: true, device: false } }))).toMatchObject({ kind: 'refuse', code: 'needs_device' });
    expect(A.plan('connect', {}, ctx({ have: { connected: false } })).kind).toBe('run');
  });
});

describe('answers of the chat endpoint', () => {
  const offered = ['list.capture', 'lookup.start', 'recipe.teach', 'help'];

  it('an action keeps its cleaned params and at most two follow-ups; unknown ones are dropped', () => {
    const ans = A.safeAnswer(
      { kind: 'action', text: 'Starting the list.', action: { name: 'list.capture', params: { maxPages: 5000, x: 1 } }, then: [{ name: 'lookup.start', params: {} }, { name: 'leads.deleteAll', params: {} }, { name: 'help' }, { name: 'help' }] },
      offered,
    );
    expect(ans).toMatchObject({ kind: 'action', text: 'Starting the list.', action: { name: 'list.capture', params: { maxPages: 1000 } } });
    expect(ans.then.map((t) => t.name)).toEqual(['lookup.start']);
  });

  it('an action the panel did not offer becomes a plain reply', () => {
    expect(A.safeAnswer({ kind: 'action', text: 'ok', action: { name: 'disconnect', params: {} } }, offered)).toMatchObject({ kind: 'reply', text: 'ok' });
    expect(A.safeAnswer({ kind: 'action', action: { name: 'rm -rf', params: {} } }, offered).kind).toBe('reply');
    expect(A.safeAnswer(null, offered)).toMatchObject({ kind: 'reply', text: '' });
  });

  it('a confirm from the server is only a request: the dispatcher still builds the real card', async () => {
    const ans = A.safeAnswer({ kind: 'confirm', text: 'Please confirm.', confirm: { action: 'lookup.start', params: { datasetKey: 'cpwd-contractors', nameColumn: 'contractor' }, lines: ['About 1 hour for 29 rows.'], confirm: 'Start' } }, offered);
    expect(ans).toMatchObject({ kind: 'action', action: { name: 'lookup.start' }, lines: ['About 1 hour for 29 rows.'] });
    const handler = jest.fn();
    const r = await A.run(ans.action.name, ans.action.params, { role: 'owner', offered, handlers: { 'lookup.start': handler } });
    expect(r.kind).toBe('confirm');
    expect(handler).not.toHaveBeenCalled();
  });

  it('a form keeps only the fields of that action, with the catalogue\'s types and ranges', () => {
    const ans = A.safeAnswer({ kind: 'form', text: 'How many pages?', form: { title: 'Capture this list', action: 'list.capture', fields: [{ name: 'maxPages', type: 'text', label: 'Pages to read', default: 9999, min: -5 }, { name: 'password', type: 'text', label: 'Your password' }] } }, offered);
    expect(ans.kind).toBe('form');
    expect(ans.form.fields).toEqual([expect.objectContaining({ name: 'maxPages', type: 'number', min: 1, max: 1000, default: 1000, label: 'Pages to read' })]);
  });

  it('an action the chat AI named that saves, spends AI or changes a setting gets a confirm card first', async () => {
    const handlers = Object.fromEntries(A.names().map((n) => [n, jest.fn(async () => 'ran')]));
    const ai = { role: 'owner', handlers, fromAi: true };
    for (const name of ['page.save', 'page.saveAll', 'page.aiRead', 'settings.save', 'buylead.check', 'comment.start', 'linkedin.add', 'lookup.resume']) {
      const r = await A.run(name, { importAs: 'lead' }, ai);
      expect(r).toMatchObject({ kind: 'confirm', confirm: { action: name, fromChat: true } });
      expect(handlers[name]).not.toHaveBeenCalled();
      // The card's own trusted click runs it.
      expect((await A.run(name, r.confirm.params, { role: 'owner', handlers, confirmed: true })).kind).toBe('done');
    }
    expect(await A.run('recipe.teach', { want: 'list' }, ai)).toMatchObject({ kind: 'confirm', confirm: { fromChat: true } });
    // Reading, showing, pausing and stopping start at once; so does the same action from a chip.
    for (const name of ['list.capture', 'job.stop', 'dataset.show', 'lookup.status', 'help']) {
      expect((await A.run(name, { maxPages: 5, jobId: 'list:1', key: 'k' }, ai)).kind).toBe('done');
    }
    expect((await A.run('page.saveAll', {}, { role: 'owner', handlers })).kind).toBe('done');
    for (const name of A.AI_DIRECT) expect(A.needsConfirm(name)).toBe(false);
  });

  it('a role this browser does not know is left to VentaIQ; a known member role is refused', () => {
    expect(A.plan('recipe.teach', { want: 'list' }, { role: null }).kind).toBe('run');
    expect(A.roleAllows('dataset.saveAsLeads', undefined)).toBe(true);
    expect(A.plan('recipe.teach', { want: 'list' }, { role: 'agent' })).toMatchObject({ kind: 'refuse', code: 'manager_only' });
  });

  it('a form of the server keeps its column choices as a select and what it already knows of the mapping', () => {
    const ans = A.safeAnswer(
      {
        kind: 'form',
        form: {
          action: 'lookup.start',
          fields: [
            { name: 'datasetKey', type: 'text', label: 'Data set', default: 'cpwd-contractors' },
            { name: 'nameColumn', type: 'select', label: 'Column with the name', options: [{ value: 'contractor', label: 'contractor' }, { value: 'city', label: 'city' }], default: 'contractor' },
          ],
        },
      },
      offered,
    );
    expect(ans.form.fields[1]).toMatchObject({ name: 'nameColumn', type: 'select', default: 'contractor', options: [{ value: 'contractor', label: 'contractor' }, { value: 'city', label: 'city' }] });
    const leads = A.safeAnswer({ kind: 'form', form: { action: 'dataset.saveAsLeads', fields: [{ name: 'key', type: 'text', default: 'cpwd-contractors' }, { name: 'mapping.phone', type: 'select', default: 'phone' }, { name: 'mapping.secret', default: 'x' }] } }, ['dataset.saveAsLeads']);
    expect(leads.form.known).toEqual({ mapping: { phone: 'phone' } });
  });

  it('chips keep only offered actions; the server\'s fixed lines keep their text key', () => {
    const ans = A.safeAnswer({ kind: 'reply', text: 'I cannot do that on this page.', textKey: 'extPanel.chat.cannot', chips: [{ label: 'Capture all pages', action: 'list.capture', params: { maxPages: 1000 } }, { label: 'Sign out', action: 'disconnect' }] }, offered);
    expect(ans.textKey).toBe('extPanel.chat.cannot');
    expect(ans.chips).toEqual([{ label: 'Capture all pages', labelKey: 'extPanel.action.list.capture', action: 'list.capture', params: { maxPages: 1000 } }]);
    expect(A.safeAnswer({ kind: 'reply', text: 'x', textKey: 'extPanel.settings.disconnect' }, offered).textKey).toBeUndefined();
  });
});

describe('chips and offered actions per page', () => {
  const state = { connected: true, devicePaired: true };

  it('signed out: Connect only', () => {
    expect(A.chipsFor({ siteType: 'list' }, { connected: false })).toEqual({ page: ['connect'], always: ['help'] });
    expect(A.offeredActions({ siteType: 'list' }, { connected: false })).toEqual(['connect', 'help']);
  });

  it('a list with a recipe: capture, all pages, phone numbers, leads, data set', () => {
    expect(A.chipsFor({ siteType: 'list', recipe: { hasList: true } }, state).page).toEqual(['list.capture', 'list.captureAll', 'lookup.find', 'dataset.leads', 'dataset.show']);
    expect(A.offeredActions({ siteType: 'list', recipe: { hasList: true } }, state)).toEqual(expect.arrayContaining(['list.capture', 'lookup.start', 'dataset.saveAsLeads', 'job.stop', 'hands.start']));
  });

  it('a list without a recipe offers to teach it; a blocked page offers nothing of the page', () => {
    expect(A.chipsFor({ siteType: 'list', recipe: null }, state).page[0]).toBe('recipe.teach.list');
    expect(A.chipsFor({ siteType: 'blocked' }, state).page).toEqual([]);
    const offered = A.offeredActions({ siteType: 'blocked' }, state);
    expect(offered).not.toContain('hands.start');
    expect(offered).not.toContain('list.capture');
  });

  it('each site type has its own chips', () => {
    expect(A.chipsFor({ siteType: 'indiamart_buyleads' }, state).page).toEqual(['buylead.check', 'buylead.buyPicks', 'buylead.pause', 'buylead.status']);
    expect(A.chipsFor({ siteType: 'stonecontact' }, state).page).toContain('page.saveAll');
    expect(A.chipsFor({ siteType: 'linkedin' }, state).page).toContain('linkedin.start');
    expect(A.chipsFor({ siteType: 'social' }, state).page).toContain('comment.start');
    expect(A.chipsFor({ siteType: 'whatever' }, state).page).toContain('recipe.teach.any');
  });
});

describe('typing still works when the chat does not answer', () => {
  const jobs = [{ jobId: 'list:run1', state: 'running' }];

  it.each([
    ['capture all pages', { name: 'list.capture', params: { maxPages: 1000 } }],
    ['sab pages utha lo', { name: 'list.capture', params: { maxPages: 1000 } }],
    ['capture 20 pages', { name: 'list.capture', params: { maxPages: 20 } }],
    ['phone number nikaalo', { flow: 'lookup' }],
    ['make leads from this', { flow: 'leads' }],
    ['what can you do?', { name: 'help', params: {} }],
  ])('%s', (text, want) => {
    expect(A.localIntent(text, {})).toEqual(want);
  });

  it('stop / pause / resume name the running job', () => {
    expect(A.localIntent('stop', { jobs })).toEqual({ name: 'job.stop', params: { jobId: 'list:run1' } });
    expect(A.localIntent('ruk jao', { jobs })).toEqual({ name: 'job.stop', params: { jobId: 'list:run1' } });
    expect(A.localIntent('pause', { jobs })).toEqual({ name: 'job.pause', params: { jobId: 'list:run1' } });
    expect(A.localIntent('hello there', { jobs })).toBeNull();
  });
});

describe('page type (agent/page-context.js)', () => {
  const { VentaiqPageContext: C } = load('agent/page-context.js', ['VentaiqPageContext']);

  it('from the address', () => {
    expect(C.classify('https://seller.indiamart.com/bltxn/?pref=recent')).toBe('indiamart_buyleads');
    expect(C.classify('https://www.stonecontact.com/products-1/black-granite')).toBe('stonecontact');
    expect(C.classify('https://www.linkedin.com/in/someone/')).toBe('linkedin');
    expect(C.classify('https://www.instagram.com/p/abc/')).toBe('social');
    expect(C.classify('chrome://extensions')).toBe('blocked');
    expect(C.classify('https://netbanking.example/', { rule: 'never' })).toBe('blocked');
    expect(C.classify('https://app.ventaiq.ai/dashboard/leads', { rule: 'own_app' })).toBe('ventaiq_app');
  });

  it('a recipe with a list and rows on the page is a list; a big table without a recipe too', () => {
    const recipe = C.recipeFacts({ key: 'cpwd-contractors', label: 'CPWD contractors', hosts: ['cpwd.gov.in'], list: { rows: 'tr', columns: [] } });
    expect(recipe).toEqual({ key: 'cpwd-contractors', label: 'CPWD contractors', hasList: true, hasNext: false, hasDetail: false, hasProduct: false });
    expect(C.classify('https://cpwd.gov.in/Contractors/activecontractorlist.aspx', { recipe, rowsHere: 29, looked: true })).toBe('list');
    expect(C.classify('https://example.org/members', { tableRows: 40, looked: true })).toBe('list');
    expect(C.classify('https://example.org/about', { tableRows: 2, looked: true })).toBe('generic');
    expect(C.classify('https://example.org/p/1', { isProductPage: true })).toBe('detail');
  });
});
