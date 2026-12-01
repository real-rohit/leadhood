/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://shop.example.com/enquiry"}
 *
 * The page agent (agent/page-agent.js) and the executor (agent/executor.js) without a browser:
 * snapshot masking, refs, field kinds, commit detection, blur, the §7a re-find, the attended gate, a
 * forged "approved" command, and the local rules that win over the server.
 */
const { load } = require('./helpers');

if (!globalThis.TextEncoder) globalThis.TextEncoder = require('util').TextEncoder;
if (!globalThis.crypto || !globalThis.crypto.getRandomValues) globalThis.crypto = require('crypto').webcrypto;
window.scrollBy = () => undefined;
Element.prototype.scrollIntoView = function scrollIntoView() {};

const TAB_ID = 7;
let tabUrl = 'https://shop.example.com/enquiry';
let agentLoaded = false;
const scriptCalls = [];

globalThis.chrome = {
  runtime: { getManifest: () => ({ host_permissions: [], version: '1.8.0' }) },
  permissions: { contains: async () => true },
  tabs: {
    get: async (id) => (id === TAB_ID ? { id, url: tabUrl, windowId: 1, active: true, status: 'complete', title: document.title } : null),
    update: jest.fn(async () => ({})),
    create: jest.fn(async () => ({ id: 99 })),
    captureVisibleTab: jest.fn(async () => {
      throw new Error('no screenshots in jsdom');
    }),
  },
  scripting: {
    executeScript: jest.fn(async ({ files, func, args }) => {
      scriptCalls.push(files ? `files:${files.join(',')}` : 'func');
      if (files) {
        if (files.includes('agent/page-agent.js') && !agentLoaded) {
          load('agent/page-agent.js');
          agentLoaded = true;
        }
        if (files.includes('sites/recipe-reader.js') && !window.__viqMakeSite) load('sites/recipe-reader.js');
        return [{}];
      }
      return [{ result: await func(...(args || [])) }];
    }),
  },
};

load('agent/site-rules.data.js');
load('agent/site-rules.js');
load('agent/cdp.js', ['VentaiqCdp']);
load('agent/executor.js', ['VentaiqExecutor']);
load('agent/page-agent.js');
agentLoaded = true;
const A = () => globalThis.__viqAgent;

const FORM = `
  <h1>Send an enquiry</h1>
  <form id="f" action="/enquiry/send">
    <label for="name">Your name</label><input id="name" name="name" value="Ravi">
    <label for="pwd">Password</label><input id="pwd" name="pwd" type="password" value="hunter2">
    <input id="otp" name="code" autocomplete="one-time-code" aria-label="OTP">
    <label for="pin">Pin code</label><input id="pin" name="pincode">
    <label for="aad">आधार नंबर</label><input id="aad" name="a1">
    <input id="upi" name="upi_id" placeholder="UPI ID">
    <input id="card" name="x" autocomplete="cc-number">
    <input id="pan" name="pan_no" placeholder="PAN number">
    <input id="file" type="file" name="doc">
    <button type="button" id="add">Add row</button>
    <button id="submit">Send enquiry</button>
  </form>
  <a id="next" href="javascript:__doPostBack('grid','Page$2')">Next</a>
  <a id="post" href="javascript:__doPostBack('btnSave','')">Go</a>
  <button id="hidden" style="display:none">Send</button>
  <div style="opacity:0"><button id="ghost" aria-label="Send">x</button></div>
  <p id="secret">key sk-ant-api03-abcdefghijklmnop here</p>
`;

function setPage(html = FORM) {
  document.body.innerHTML = html;
  document.getElementById('f')?.addEventListener('submit', (e) => e.preventDefault());
}

const byId = (id) => document.getElementById(id);
function refOf(snap, name, role) {
  const n = snap.nodes.find((x) => x.name === name && (!role || x.role === role));
  if (!n) throw new Error(`no node ${name}`);
  return n.ref;
}

beforeEach(() => {
  tabUrl = 'https://shop.example.com/enquiry';
  setPage();
  scriptCalls.length = 0;
});

describe('snapshot', () => {
  it('masks values, strips keys, leaves hidden elements out, gives refs', () => {
    const s = A().snapshot({ mode: 'text' });
    expect(s.snapshotId).toMatch(/^s[0-9a-f]{12}$/);
    const name = s.nodes.find((n) => n.name === 'Your name');
    expect(name).toMatchObject({ role: 'textbox', value: '•••' });
    expect(JSON.stringify(s)).not.toContain('Ravi');
    expect(JSON.stringify(s)).not.toContain('hunter2');
    expect(s.text).not.toContain('sk-ant-');
    expect(s.text).toContain('[removed]');
    // CSS-hidden "Send" buttons are not in the outline, so the model cannot press them.
    expect(s.nodes.filter((n) => n.name === 'Send')).toHaveLength(0);
    expect(s.nodes.find((n) => n.name === 'Password').state).toContain('secret:password');
  });

  it('lists iframes read-only, with no ref', () => {
    setPage('<iframe src="https://mail.google.com/x"></iframe><button>Ok</button>');
    const s = A().snapshot();
    expect(s.nodes[0]).toEqual({ role: 'iframe', origin: 'https://mail.google.com' });
  });

  it('a ref of a removed element or an old snapshot is stale', () => {
    const s1 = A().snapshot();
    const ref = refOf(s1, 'Add row');
    byId('add').remove();
    expect(A().act({ origin: location.origin, action: 'click', snapshotId: s1.snapshotId, ref })).toEqual({ stale: true, why: 'stale_ref' });
    const s2 = A().snapshot();
    A().snapshot();
    A().snapshot();
    A().snapshot();
    expect(A().resolve(s2.snapshotId, 'e1')).toBeNull();
  });
});

describe('field kinds (English and Hindi)', () => {
  it.each([
    ['name', 'text'],
    ['pwd', 'password'],
    ['otp', 'otp'],
    ['pin', 'text'],
    ['aad', 'aadhaar'],
    ['upi', 'upi'],
    ['card', 'card'],
    ['pan', 'pan'],
    ['file', 'file'],
    ['add', 'none'],
  ])('%s → %s', (id, kind) => {
    expect(A().fieldKind(byId(id))).toBe(kind);
  });

  it('Hindi password and OTP labels', () => {
    setPage('<label for="a">पासवर्ड</label><input id="a"><label for="b">ओटीपी डालें</label><input id="b"><input id="c" name="iban">');
    expect(A().fieldKind(byId('a'))).toBe('password');
    expect(A().fieldKind(byId('b'))).toBe('otp');
    expect(A().fieldKind(byId('c'))).toBe('iban');
  });
});

describe('commit detection (the DOM decides, the label only raises)', () => {
  it.each([
    ['submit', true],
    ['add', false],
    ['next', false],
    ['post', true],
  ])('%s → %s', (id, is) => {
    expect(A().commitInfo(byId(id), { action: 'click' }).is).toBe(is);
  });

  it('a label like Delete raises a plain button; typing with submit commits', () => {
    setPage('<button type="button" id="d">Delete supplier</button><input id="q">');
    expect(A().commitInfo(byId('d'), { action: 'click' })).toEqual({ is: true, why: ['label'] });
    expect(A().commitInfo(byId('q'), { action: 'type', submit: true }).is).toBe(true);
    expect(A().commitInfo(byId('q'), { action: 'type' }).is).toBe(false);
  });

  it('a submit input and an image input', () => {
    setPage('<form><input type="submit" id="s" value="Go"><input type="image" id="i" alt="x"></form>');
    expect(A().commitInfo(byId('s')).why).toContain('submit_input');
    expect(A().commitInfo(byId('i')).why).toContain('submit_input');
  });
});

describe('blur before screenshots', () => {
  it('blurs secret fields and key-looking text, counts them, restores', () => {
    const r = A().blur();
    expect(r.blurredFields).toBeGreaterThanOrEqual(6);
    expect(byId('pwd').style.filter).toBe('blur(10px)');
    expect(byId('otp').style.filter).toBe('blur(10px)');
    expect(byId('secret').style.filter).toBe('blur(10px)');
    expect(byId('name').style.filter).toBe('');
    A().unblur();
    expect(byId('pwd').style.filter).toBe('');
    expect(byId('secret').style.filter).toBe('');
  });
});

describe('act and the §7a re-find', () => {
  const origin = 'https://shop.example.com';

  it('a commit without an approved hold needs approval; with one it clicks', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Send enquiry', 'button');
    let clicks = 0;
    byId('submit').addEventListener('click', () => clicks++);
    const first = A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref });
    expect(first.needsApproval).toBe(true);
    expect(first.fp).toMatch(/^[0-9a-f]{64}$/);
    expect(clicks).toBe(0);
    const second = A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref, expectedFp: first.fp, expectedSnap: first.snap, approved: true });
    expect(second).toMatchObject({ done: true, matched: 'same' });
    expect(clicks).toBe(1);
  });

  it('the button moved: found again by role and name, then clicked', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Send enquiry', 'button');
    const p = A().probe({ origin, snapshotId: s.snapshotId, ref, action: 'click' });
    // Rebuild the page: same form, the button now first (other nth-path, so another fingerprint).
    setPage(FORM.replace('<button id="submit">Send enquiry</button>', '').replace('<form id="f" action="/enquiry/send">', '<form id="f" action="/enquiry/send"><button id="submit">Send enquiry</button>'));
    let clicks = 0;
    byId('submit').addEventListener('click', () => clicks++);
    const r = A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref, expectedFp: p.fp, expectedTarget: p.target, approved: true });
    expect(r).toMatchObject({ done: true, matched: 'refound' });
    expect(clicks).toBe(1);
  });

  it('the button was removed: no click, stale', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Send enquiry', 'button');
    const p = A().probe({ origin, snapshotId: s.snapshotId, ref, action: 'click' });
    byId('submit').remove();
    expect(A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref, expectedFp: p.fp, expectedTarget: p.target, approved: true })).toEqual({ stale: true, why: 'not_found' });
  });

  it('another form at the same URL (other field names): no click, stale', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Send enquiry', 'button');
    const p = A().probe({ origin, snapshotId: s.snapshotId, ref, action: 'click' });
    setPage('<form id="f"><input name="email"><button id="submit">Send enquiry</button></form>');
    let clicks = 0;
    byId('submit').addEventListener('click', () => clicks++);
    expect(A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref, expectedFp: p.fp, expectedTarget: p.target, approved: true }).stale).toBe(true);
    expect(clicks).toBe(0);
  });

  it('other values to type than the approved ones: stale', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Your name', 'textbox');
    const p = A().probe({ origin, snapshotId: s.snapshotId, ref, action: 'type', text: 'Test' });
    expect(p.target.values).toEqual({ text: 'Test' });
    expect(A().act({ origin, action: 'type', snapshotId: s.snapshotId, ref, text: 'Other', expectedFp: p.fp, expectedTarget: p.target, approved: true })).toEqual({
      stale: true,
      why: 'values_changed',
    });
    const ok = A().act({ origin, action: 'type', snapshotId: s.snapshotId, ref, text: 'Test', expectedFp: p.fp, expectedTarget: p.target });
    expect(ok.done).toBe(true);
    expect(byId('name').value).toBe('Test');
  });

  it('never types into a secret field, even when "approved"', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Password', 'textbox');
    expect(A().act({ origin, action: 'type', snapshotId: s.snapshotId, ref, text: 'x', approved: true })).toEqual({ refused: 'secret_field', kind: 'password' });
    expect(byId('pwd').value).toBe('hunter2');
  });

  it('another origin in the page: origin_mismatch', () => {
    const s = A().snapshot();
    expect(A().act({ origin: 'https://evil.example', action: 'click', snapshotId: s.snapshotId, ref: 'e1' }).error).toBe('origin_mismatch');
  });
});

describe('CDP path: the last check before Chrome\'s own input', () => {
  const origin = 'https://shop.example.com';
  afterEach(() => {
    delete document.elementFromPoint;
  });

  it('typing: clears the approved field itself (no values check) and needs the focus on it', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Your name', 'textbox');
    const p = A().probe({ origin, snapshotId: s.snapshotId, ref, action: 'type', text: 'ABC Traders' });
    const dry = A().act({ origin, action: 'type', snapshotId: s.snapshotId, ref, text: 'ABC Traders', expectedFp: p.fp, expectedTarget: p.target, approved: true, dryRun: true });
    expect(dry.ready).toBe(true);
    expect(byId('name').value).toBe('Ravi');
    expect(A().cdpCheck({ token: dry.cdpToken, origin, clear: true })).toEqual({ ok: true });
    expect(byId('name').value).toBe('');
  });

  it('typing: the page moved the focus to a password field → no input', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Your name', 'textbox');
    const dry = A().act({ origin, action: 'type', snapshotId: s.snapshotId, ref, text: 'x', dryRun: true });
    // The page takes the focus away, and back to the password field on every focus of the name.
    byId('pwd').focus();
    byId('name').addEventListener('focus', () => byId('pwd').focus());
    const r = A().cdpCheck({ token: dry.cdpToken, origin, clear: false });
    expect(r.ok).toBe(false);
    expect(byId('pwd').value).toBe('hunter2');
  });

  it('click: another control under the point → no click; the same element → its centre', () => {
    const s = A().snapshot();
    const ref = refOf(s, 'Add row', 'button');
    const dry = A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref, dryRun: true });
    document.elementFromPoint = () => byId('submit');
    expect(A().cdpCheck({ token: dry.cdpToken, origin })).toEqual({ ok: false, why: 'covered' });
    const again = A().act({ origin, action: 'click', snapshotId: s.snapshotId, ref, dryRun: true });
    document.elementFromPoint = () => byId('add');
    expect(A().cdpCheck({ token: again.cdpToken, origin })).toMatchObject({ ok: true });
  });

  it('a check without the dry run\'s token does nothing', () => {
    expect(A().cdpCheck({ token: 'nope', origin })).toEqual({ ok: false, why: 'changed' });
  });
});

describe('executor', () => {
  const session = { sessionId: 'sess1', tabs: [TAB_ID], windowId: 1, lastClickAt: Date.now() };
  const ctx = (over = {}) => ({
    attended: async (sid) => (sid === 'sess1' ? { ok: true, session } : { ok: false, why: 'other_session' }),
    stopped: () => false,
    orgRules: () => ({}),
    settings: () => ({ screenshots: 'holds_only', debuggerAllowed: true }),
    addTab: jest.fn(),
    clearPages: jest.fn(),
    endLocal: jest.fn(),
    card: jest.fn(),
    useCdp: async () => false,
    upload: jest.fn(async () => ({ screenshotId: 'shot1' })),
    saveThumb: jest.fn(),
    recipeByKey: async () => null,
    callTool: jest.fn(),
    countPages: jest.fn(),
    ...over,
  });
  const cmd = (over = {}) => ({ idemKey: `run:1:${Math.random()}`, kind: 'tool', sessionId: 'sess1', tool: 'browser_read_page', args: { tabId: TAB_ID, origin: 'https://shop.example.com' }, ...over });

  it('panel closed or no recent click: unattended, nothing runs in the page', async () => {
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_click' }), ctx({ attended: async () => ({ ok: false, why: 'panel_closed' }) }));
    expect(r).toMatchObject({ ok: false, error: 'unattended' });
    expect(scriptCalls).toHaveLength(0);
  });

  it('a command for another session: unattended', async () => {
    const r = await VentaiqExecutor.run(cmd({ sessionId: 'other' }), ctx());
    expect(r.error).toBe('unattended');
  });

  it('reads the page', async () => {
    const r = await VentaiqExecutor.run(cmd(), ctx());
    expect(r.ok).toBe(true);
    expect(r.data.nodes.length).toBeGreaterThan(3);
    expect(r.origin).toBe('https://shop.example.com');
  });

  it('a forged "approved" command still cannot type a password', async () => {
    const snap = A().snapshot();
    const ref = refOf(snap, 'Password', 'textbox');
    const r = await VentaiqExecutor.run(
      cmd({ tool: 'browser_type', holdId: 'h1', approved: true, args: { tabId: TAB_ID, origin: 'https://shop.example.com', snapshotId: snap.snapshotId, ref, text: 'x', approved: true } }),
      ctx(),
    );
    expect(r).toMatchObject({ ok: false, error: 'failed', data: { reason: 'secret_field', kind: 'password' } });
    expect(byId('pwd').value).toBe('hunter2');
  });

  it('a forged "approved" command still cannot act on a never-touch site', async () => {
    tabUrl = 'https://netbanking.hdfcbank.com/netbanking/';
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_click', holdId: 'h1', args: { tabId: TAB_ID, origin: 'https://netbanking.hdfcbank.com', snapshotId: 's', ref: 'e1' } }), ctx());
    expect(r.error).toBe('blocked_origin');
    expect(scriptCalls).toHaveLength(0);
  });

  it('the model lies about the origin: origin_mismatch', async () => {
    const r = await VentaiqExecutor.run(cmd({ args: { tabId: TAB_ID, origin: 'https://other.example' } }), ctx());
    expect(r.error).toBe('origin_mismatch');
  });

  it('guide-only site: no click', async () => {
    tabUrl = 'https://www.facebook.com/';
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_click', args: { tabId: TAB_ID, origin: 'https://www.facebook.com', snapshotId: 's', ref: 'e1' } }), ctx());
    expect(r.error).toBe('guide_only');
  });

  it('approve-every-step site: an acting step without a hold needs approval', async () => {
    tabUrl = 'https://developers.facebook.com/apps';
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_type', args: { tabId: TAB_ID, origin: 'https://developers.facebook.com', snapshotId: 's', ref: 'e1', text: 'x' } }), ctx());
    expect(r.error).toBe('needs_approval');
  });

  it('a commit without a hold: needs_approval with fp and snap; with the hold id it clicks', async () => {
    const snap = A().snapshot();
    const ref = refOf(snap, 'Send enquiry', 'button');
    let clicks = 0;
    byId('submit').addEventListener('click', () => clicks++);
    const base = { tabId: TAB_ID, origin: 'https://shop.example.com', snapshotId: snap.snapshotId, ref };
    const first = await VentaiqExecutor.run(cmd({ tool: 'browser_click', args: base }), ctx());
    expect(first).toMatchObject({ ok: false, error: 'needs_approval' });
    expect(first.data.fp).toMatch(/^[0-9a-f]{64}$/);
    expect(clicks).toBe(0);
    const second = await VentaiqExecutor.run(cmd({ tool: 'browser_click', holdId: 'h9', expectedFp: first.data.fp, expectedSnap: first.data.snap, args: { ...base, commit: true } }), ctx());
    expect(second.ok).toBe(true);
    expect(clicks).toBe(1);
  });

  it('a server probe (tool browser_read_page) returns ProbeData', async () => {
    const snap = A().snapshot();
    const ref = refOf(snap, 'Send enquiry', 'button');
    const r = await VentaiqExecutor.run(cmd({ kind: 'probe', idemKey: 'probe:k1', tool: 'browser_read_page', args: { tabId: TAB_ID, origin: 'https://shop.example.com', snapshotId: snap.snapshotId, ref } }), ctx());
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ found: true, role: 'button', name: 'Send enquiry', origin: 'https://shop.example.com', commit: { is: true } });
    expect(r.data.formFields).toContain('pincode');
    expect(r.data.formFields).not.toContain('submit');
    // Secret fields (password, OTP, Aadhaar, UPI, card, PAN, file) never leave the page as values.
    expect(r.data.formValues).toEqual({ name: 'Ravi', pincode: '' });
  });

  it('§7a probe with find + reload: a new ref the act can use', async () => {
    const snap = A().snapshot();
    const c = ctx();
    const found = await VentaiqExecutor.run(
      cmd({ kind: 'probe', idemKey: 'probe:k2', tool: 'browser_read_page', args: { tabId: TAB_ID, origin: 'https://shop.example.com', reload: 'https://shop.example.com/enquiry', find: { role: 'button', name: 'send enquiry' } } }),
      c,
    );
    expect(found.ok).toBe(true);
    expect(found.data.found).toBe(true);
    expect(found.data.ref).toMatch(/^f[0-9a-f]+$/);
    let clicks = 0;
    byId('submit').addEventListener('click', () => clicks++);
    const ran = await VentaiqExecutor.run(
      cmd({ tool: 'browser_click', holdId: 'h1', expectedFp: found.data.fp, expectedSnap: found.data.snap, args: { tabId: TAB_ID, origin: 'https://shop.example.com', snapshotId: snap.snapshotId, ref: found.data.ref } }),
      c,
    );
    expect(ran.ok).toBe(true);
    expect(clicks).toBe(1);
    const gone = await VentaiqExecutor.run(
      cmd({ kind: 'probe', idemKey: 'probe:k3', tool: 'browser_read_page', args: { tabId: TAB_ID, origin: 'https://shop.example.com', find: { role: 'button', name: 'Delete everything' } } }),
      c,
    );
    expect(gone.data).toMatchObject({ found: false, why: 'not_found' });
    const away = await VentaiqExecutor.run(
      cmd({ kind: 'probe', idemKey: 'probe:k4', tool: 'browser_read_page', args: { tabId: TAB_ID, origin: 'https://shop.example.com', reload: 'https://evil.example/x', find: { role: 'button', name: 'x' } } }),
      c,
    );
    expect(away.error).toBe('origin_mismatch');
  });

  it('run_recipe returns the rows of the page to VentaIQ (it saves them), never through the AI', async () => {
    setPage('<table><tr class="r"><td class="n">Shree Marbles</td><td class="p">98290 12345</td></tr><tr class="r"><td class="n">Om Stones</td><td class="p"></td></tr></table>');
    const recipe = { hosts: ['shop.example.com'], list: { rows: 'tr.r', columns: [{ name: 'name', spec: { selector: '.n' } }, { name: 'phone', spec: { selector: '.p' } }, { name: 'city', spec: { selector: '.c' } }], keyColumns: ['name'] } };
    const c = ctx();
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_run_recipe', args: { tabId: TAB_ID, origin: 'https://shop.example.com', recipeKey: 'dealers', recipe, maxPages: 1 } }), c);
    expect(r.ok).toBe(true);
    expect(r.data.datasetKey).toBe('dealers');
    expect(r.data.pages).toHaveLength(1);
    expect(r.data.pages[0].rows).toEqual([{ name: 'Shree Marbles', phone: '98290 12345' }, { name: 'Om Stones' }]);
    expect(r.data.emptyColumns).toEqual(['city']);
    expect(c.callTool).not.toHaveBeenCalled();
  });

  it('run_recipe with a recipe for another site is refused', async () => {
    const r = await VentaiqExecutor.run(
      cmd({ tool: 'browser_run_recipe', args: { tabId: TAB_ID, origin: 'https://shop.example.com', recipeKey: 'x', recipe: { hosts: ['other.example'], list: { rows: 'tr', columns: [] } } } }),
      ctx(),
    );
    expect(r.data.reason).toBe('no_recipe');
  });

  it('a tab outside the session is refused', async () => {
    const r = await VentaiqExecutor.run(cmd({ args: { tabId: 12345, origin: 'https://shop.example.com' } }), ctx());
    expect(r.data.reason).toBe('not_session_tab');
  });

  it('browser_fetch_in_page does not exist', async () => {
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_fetch_in_page' }), ctx());
    expect(r.data.reason).toBe('not_supported');
  });

  it('open_tab to a never-touch site never opens a tab', async () => {
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_open_tab', args: { url: 'https://mail.google.com/mail/' } }), ctx());
    expect(r.error).toBe('blocked_origin');
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('hand_over shows a Your turn card', async () => {
    const c = ctx();
    const r = await VentaiqExecutor.run(cmd({ tool: 'browser_hand_over', args: { message: 'Log in, then press Continue', checklist: ['Log in'] } }), c);
    expect(r.ok).toBe(true);
    expect(c.card).toHaveBeenCalledWith(expect.objectContaining({ kind: 'your_turn', checklist: ['Log in'] }));
  });

  it('a command that came too late is not run', async () => {
    const r = await VentaiqExecutor.run(cmd({ expiresAt: new Date(Date.now() - 1000).toISOString() }), ctx());
    expect(r.error).toBe('timeout');
  });
});

describe('scheduled capture reads (kind schedule)', () => {
  const { memStore } = require('./helpers');
  const SCHED_TAB = 99;
  const realGet = chrome.tabs.get;
  const recipe = { key: 'dealers', hosts: ['shop.example.com'], list: { rows: 'tr.r', columns: [{ name: 'name', spec: { selector: '.n' } }, { name: 'city', spec: { selector: '.c' } }], keyColumns: ['name'] } };
  const never = { from: '00:00', to: '00:00' };
  const sctx = (over = {}) => ({
    // Never attended: a scheduled read must not need the panel.
    attended: async () => ({ ok: false, why: 'panel_closed' }),
    stopped: () => false,
    orgRules: () => ({}),
    recipeByKey: async (key, host) => (key === 'dealers' && host === 'shop.example.com' ? recipe : null),
    countPages: jest.fn(),
    callTool: jest.fn(),
    card: jest.fn(),
    ...over,
  });
  const scmd = (args = {}) => ({
    idemKey: `sched:11111111-1111-1111-1111-111111111111:${Math.random()}`,
    kind: 'schedule',
    tool: 'run_recipe',
    args: { url: 'https://shop.example.com/dealers', recipeKey: 'dealers', maxPages: 1, kind: 'list', datasetKey: 'dealers', limits: { pagesPerSitePerDay: 60, quietHours: never }, ...args },
  });

  beforeEach(() => {
    chrome.storage = { local: memStore(), session: memStore() };
    chrome.tabs.create.mockClear();
    chrome.tabs.get = async (id) => (id === SCHED_TAB ? { id, url: tabUrl, status: 'complete', active: false } : realGet(id));
    tabUrl = 'https://shop.example.com/dealers';
    setPage('<table><tr class="r"><td class="n">Shree Marbles</td></tr><tr class="r"><td class="n">Om Stones</td></tr></table>');
  });
  afterAll(() => {
    chrome.tabs.get = realGet;
  });

  it('reads the list in a pinned background tab with no panel and no AI', async () => {
    const c = sctx();
    const r = await VentaiqExecutor.run(scmd(), c);
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ rows: [{ name: 'Shree Marbles' }, { name: 'Om Stones' }], pages: 1, firstPageRows: 2, emptyColumns: ['city'] });
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ pinned: true, active: false }));
    expect(c.callTool).not.toHaveBeenCalled();
  });

  it('never on a never-touch site, a site not allowed in Chrome, or without a saved recipe', async () => {
    const blocked = await VentaiqExecutor.run(scmd({ url: 'https://mail.google.com/mail/' }), sctx());
    expect(blocked.error).toBe('blocked_origin');
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    const saved = chrome.permissions.contains;
    chrome.permissions.contains = async () => false;
    const notGranted = await VentaiqExecutor.run(scmd(), sctx());
    chrome.permissions.contains = saved;
    expect(notGranted.data.reason).toBe('site_not_allowed');
    const noRecipe = await VentaiqExecutor.run(scmd({ recipeKey: 'other' }), sctx());
    expect(noRecipe.data.reason).toBe('no_recipe');
  });

  it('the per-site daily page cap and the quiet hours stop it', async () => {
    const first = await VentaiqExecutor.run(scmd({ limits: { pagesPerSitePerDay: 1, quietHours: never } }), sctx());
    expect(first.ok).toBe(true);
    const second = await VentaiqExecutor.run(scmd({ limits: { pagesPerSitePerDay: 1, quietHours: never } }), sctx());
    expect(second.data.reason).toBe('site_page_cap');
    const { inQuietHours } = VentaiqExecutor._test;
    // 22:30 and 03:00 IST are inside 21:00–08:00; 12:00 IST is not.
    expect(inQuietHours(new Date('2026-11-11T17:00:00Z'), { from: '21:00', to: '08:00' })).toBe(true);
    expect(inQuietHours(new Date('2026-11-10T21:30:00Z'), { from: '21:00', to: '08:00' })).toBe(true);
    expect(inQuietHours(new Date('2026-11-11T06:30:00Z'), { from: '21:00', to: '08:00' })).toBe(false);
  });

  it('a scheduled phone lookup is answered, not run', async () => {
    const r = await VentaiqExecutor.run(scmd({ kind: 'lookup', url: '' }), sctx());
    expect(r).toMatchObject({ ok: false, error: 'failed' });
    expect(r.data.reason).toBe('not_supported');
  });
});
