import {
  checkDashboardScripts,
  newScriptProblems,
} from './dashboard-script-check.util';
import { validateUpgrade } from './dashboard-live-upgrade.util';

const page = (script: string, body = '<div id="out"></div>') =>
  `<!doctype html><html><head><title>Block Arrival</title></head><body>${body}<script>${script}</script></body></html>`;

// The prod case (2026-11-17): the AI rewrite kept the calls to restore() and wdt() but dropped
// both helpers, so the page showed "Error: restore is not defined" on load.
const BEFORE = page(`
  const $ = (id) => document.getElementById(id);
  const wdt = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : '');
  function home() { $('out').innerHTML = '<button onclick="home()">Home</button>' + wdt(Date.now()); }
  function restore() { home(); }
  async function load() { const r = await window.ventaiq.callTool('list_ops_form_submissions', { formId: 'f1' }); restore(r); }
  load();
`);
const BROKEN = page(`
  const $ = (id) => document.getElementById(id);
  function home() { $('out').innerHTML = '<button onclick="home()">Home</button>' + wdt(Date.now()); }
  async function loadData() { const r = await window.ventaiq.callTool('list_ops_form_submissions', { formId: 'f1' }); restore(r); }
  window.ventaiq.onConnection((s) => ($('conn').style.background = s === 'live' ? 'green' : 'red'));
  window.ventaiq.live(['ops_form_submission'], loadData);
  loadData();
`);

describe('dashboard script check', () => {
  it('finds helpers the page calls but nothing defines', () => {
    const r = checkDashboardScripts(BROKEN);
    expect(r.undefinedNames).toEqual(['restore', 'wdt']);
    expect(r.missingIds).toEqual(['conn']);
    expect(r.syntaxErrors).toEqual([]);
  });

  it('passes a page whose names are all declared, built in or library globals', () => {
    const r = checkDashboardScripts(
      page(`
        const { a, b: [c, ...d] } = { a: 1, b: [2, 3] };
        let total = 0;
        for (const [k, v] of Object.entries({ x: 1 })) total += v;
        class Card { #n = 1; get n() { return this.#n; } }
        label: for (;;) { break label; }
        try { JSON.parse('x'); } catch ({ message }) { console.log(message); }
        if (typeof optionalHelper === 'function') optionalHelper();
        window.shared = 1;
        new Chart(document.getElementById('out'), {});
        document.querySelector('#out').textContent = String(a + c + d.length + total + shared + new Card().n);
      `),
    );
    expect(r).toEqual({
      syntaxErrors: [],
      undefinedNames: [],
      unknownBridge: [],
      missingIds: [],
    });
  });

  it('checks inline handlers in markup and in HTML built by script', () => {
    const r = checkDashboardScripts(
      page(
        'function shown() {}',
        '<button onclick="shown()">a</button><button onclick="gone(1)">b</button>',
      ),
    );
    expect(r.undefinedNames).toEqual(['gone']);
  });

  it('flags bridge methods the SDK does not have', () => {
    const r = checkDashboardScripts(
      page(
        `window.ventaiq.refreshAll(); ventaiq.mutate('x', {}); window.ventaiq.live(['lead'], () => {});`,
      ),
    );
    expect(r.unknownBridge).toEqual(['refreshAll']);
  });

  it('reports scripts that do not parse', () => {
    expect(
      checkDashboardScripts(page('function ( {')).syntaxErrors,
    ).toHaveLength(1);
  });

  it('only counts what the rewrite broke', () => {
    // A CDN global the old page also used (unknown to the list) is not the rewrite's fault.
    const old = page('someCdnLib.render(document.getElementById("out"));');
    const next = page(
      'someCdnLib.render(document.getElementById("out")); window.ventaiq.live(["lead"], () => {});',
    );
    expect(newScriptProblems(old, next)).toEqual([]);
    expect(newScriptProblems(BEFORE, BROKEN)).toEqual([
      'uses names nothing defines: restore, wdt',
      'reads elements the page does not have: #conn',
    ]);
  });

  it('makes validateUpgrade reject the broken rewrite', () => {
    const tools = new Set(['list_ops_form_submissions']);
    const res = validateUpgrade({
      oldHtml: BEFORE,
      newHtml: BROKEN,
      kind: 'editable',
      knownTool: (n) => tools.has(n),
      readOnly: (n) => (tools.has(n) ? true : undefined),
      maxBytes: 300_000,
    });
    expect(res.ok).toBe(false);
    expect(res.problems).toContain('uses names nothing defines: restore, wdt');
  });
});
