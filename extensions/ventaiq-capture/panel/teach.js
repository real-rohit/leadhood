// VentaIQ Capture 1.9.0 — "Teach this site" in the panel (moved from the old popup).
// Reads a text outline of the page in the tab (so pages behind a login work too), the AI writes a
// recipe and it is tested on that very page. Nothing is saved until the person presses Save on the
// confirm card. The answer is kept for 30 minutes (lastProposal), so a panel that closed while the AI
// worked shows it again.
(function (VP) {
  const { t } = VP;
  const BUILT_IN_SITE = /(^|\.)(stonecontact|indiamart)\.com$/i;
  let proposal = null;

  const blockedHostsReason = (hosts) => (hosts || []).map((h) => VentaiqSiteRules.hostBlockReason(h)).find(Boolean) || null;
  function tabBlockReason(url) {
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      // not a web address: an empty host is never-touch
    }
    return VentaiqSiteRules.blockReason(url) || VentaiqSiteRules.hostBlockReason(host);
  }

  // Runs inside the tab. A text outline like VentaIQ's pageOutline: one line per element that has its
  // own text ("tag#id.class1.class2: text"), plus link targets, so the AI can write selectors. Form
  // values are never read. Pager facts are kept: a GridView page link ends with [postback=Page$2]
  // (its javascript: address is otherwise dropped) and the page number that is not a link with [current].
  function pageOutlineInTab(maxChars) {
    const lines = [];
    let size = 0;
    const all = document.body ? document.body.querySelectorAll('*') : [];
    for (const el of all) {
      if (size > maxChars) break;
      if (el.closest('script, style, noscript, svg, iframe, template, .viq-panel, .viq-pill, .viq-mark')) continue;
      let own = '';
      for (const c of el.childNodes) if (c.nodeType === 3) own += c.textContent;
      own = own.replace(/\s+/g, ' ').trim();
      const tag = el.tagName.toLowerCase();
      const href = tag === 'a' ? (el.getAttribute('href') || '').trim() : '';
      if ((!own || own.length < 2) && !href && !/^\d{1,4}$/.test(own)) continue;
      const cls = (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const id = el.id ? `#${el.id}` : '';
      let mark = '';
      const postback = /^javascript:\s*__doPostBack\('[^']*','(Page\$(?:\d+|Next))'\)/i.exec(href);
      if (postback) mark = ` [postback=${postback[1]}]`;
      else if (href && !/^javascript:/i.test(href)) mark = ` [href=${href.slice(0, 120)}]`;
      else if (/^\d{1,4}$/.test(own) && tag !== 'a' && el.closest('tr, .pagination, .pager, nav') && el.parentElement && el.parentElement.querySelector('a')) mark = ' [current]';
      const text = `${tag}${id}${cls ? `.${cls}` : ''}: ${own.slice(0, 120)}${mark}`;
      lines.push(text);
      size += text.length + 1;
    }
    return { url: location.href.split('#')[0], outline: lines.join('\n').slice(0, maxChars) };
  }

  // Runs inside the tab after sites/pager-detect.js: the pager the page shows, for the proposer.
  function pagerHintInTab() {
    const P = window.VentaiqPager;
    if (!P) return { kind: 'none' };
    let rows = '';
    let best = 0;
    for (const table of document.querySelectorAll('table')) {
      const n = table.querySelectorAll(':scope > tbody > tr, :scope > tr').length;
      if (n > best) {
        best = n;
        rows = table.id ? `#${CSS.escape(table.id)} tr` : '';
      }
    }
    const p = P.describe(P.detect(document, { rowsSelector: rows || 'table tr' }));
    const kind = p.kind === 'next' || p.kind === 'numbered' || p.kind === 'postback' ? p.kind : 'none';
    return { kind, ...(kind === 'next' && p.nextSelector ? { nextSelector: p.nextSelector } : {}) };
  }

  // Runs inside the tab, after sites/pager-detect.js and sites/recipe-reader.js were injected there:
  // the proposed recipe reads this very page the way a capture will (first 5 rows, the columns that
  // read nothing, and how the next page is reached).
  function testRecipeInTab(recipe, want) {
    const make = window.__viqMakeSite;
    if (typeof make !== 'function') return { error: 'The recipe reader did not load in this tab.' };
    let site;
    try {
      site = make(recipe);
    } catch (err) {
      return { error: `The recipe could not run on this page: ${err && err.message}` };
    }
    const url = location.href.split('#')[0];
    const html = document.documentElement ? document.documentElement.outerHTML : '';
    const out = { inTab: true, challenge: site.isChallenge(html) };
    if (want === 'detail') {
      if (!site.readDetail) return { ...out, error: 'The recipe has no detail block to test.' };
      const d = site.readDetail(document, url, html);
      out.detail = [{ url, values: d.values, emptyColumns: d.emptyColumns, challenge: d.challenge }];
      return out;
    }
    if (want === 'list') {
      if (site.listRows) {
        const rows = site.listRows(document, url);
        const cols = ((recipe.list && recipe.list.columns) || []).map((c) => c.name);
        const pager = site.pager ? site.pager(document) : { kind: site.nextControl(document) ? 'recipe' : 'none' };
        out.list = {
          rowsFound: rows.length,
          sample: rows.slice(0, 5),
          emptyColumns: cols.filter((c) => !rows.some((r) => r[c])),
          hasNext: !!pager.el,
          pagerKind: pager.kind,
          pagerLabel: pager.label || '',
        };
      } else {
        const links = site.listProductLinks(document);
        out.list = { rowsFound: links.length, sample: links.slice(0, 5).map((u) => ({ url: u })), emptyColumns: [] };
      }
      return out;
    }
    out.isProductPage = site.isProductPage(document);
    const p = site.parseProduct(document, url);
    out.vendor = (p && p.vendor) || {};
    out.offering = (p && p.offering) || {};
    out.missing = [
      ...Object.keys(recipe.vendor || {}).filter((f) => !out.vendor[f]).map((f) => `vendor.${f}`),
      ...Object.keys(recipe.offering || {}).filter((f) => !out.offering[f]).map((f) => `offering.${f}`),
    ];
    return out;
  }

  /** Runs the proposed recipe in the tab itself (pages behind a login cannot be tested by VentaIQ). */
  async function testInTab(tabId, recipe, want) {
    try {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab?.url) return { error: 'Could not test the recipe on this tab: open the page in this tab first.' };
      const blocked = tabBlockReason(tab.url);
      if (blocked) return { error: blocked };
      await chrome.scripting.executeScript({ target: { tabId }, files: ['sites/pager-detect.js', 'sites/recipe-reader.js'] });
      const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: testRecipeInTab, args: [recipe, want] });
      return r?.result || { error: 'The test on this page gave no answer.' };
    } catch (err) {
      return { error: `Could not test the recipe on this tab: ${err.message}` };
    }
  }

  /** True when a test read at least one row or one value. */
  function testHasResult(x) {
    if (!x || typeof x !== 'object' || x.error) return false;
    if (x.list && Number(x.list.rowsFound) > 0) return true;
    if (Array.isArray(x.rows) && x.rows.length) return true;
    if (Array.isArray(x.detail) && x.detail.some((d) => d && d.values && Object.keys(d.values).length)) return true;
    if (x.vendor && Object.keys(x.vendor).length) return true;
    return false;
  }

  const fieldRows = (obj) => Object.entries(obj || {}).map(([field, value]) => ({ field, value }));

  /** What a test read, as the lines and tables of a result card. */
  function testParts(test, lines, tables) {
    if (!test || typeof test !== 'object') return;
    if (test.note) lines.push({ text: test.note });
    if (test.error) lines.push({ text: test.error, tone: 'bad' });
    if (test.challenge) lines.push({ key: 'extPanel.teach.botCheck', text: 'The page looks like a bot check, so the test may be empty.', tone: 'warn' });
    const empty = (cols) => cols && cols.length && lines.push({ key: 'extPanel.teach.empty', vars: { columns: cols.join(', ') }, text: `Found nothing for: ${cols.join(', ')}`, tone: 'warn' });
    if (test.list) {
      lines.push({ key: 'extPanel.teach.rowsFound', vars: { rows: test.list.rowsFound ?? 0 }, text: `Rows found on the page: ${test.list.rowsFound ?? 0}`, tone: 'ok' });
      const kind = test.list.pagerKind || (test.list.hasNext ? 'recipe' : 'none');
      const paging = test.list.paging || '';
      if (paging) lines.push({ text: paging, tone: 'ok' });
      else if (kind === 'numbered' || kind === 'postback') lines.push({ key: 'extPanel.teach.pagingNumbers', text: 'Next page: page numbers (followed automatically)', tone: 'ok' });
      else if (kind === 'next' || kind === 'recipe') lines.push({ key: 'extPanel.teach.pagingNext', vars: { label: test.list.pagerLabel || 'Next' }, text: `Next page: the "${test.list.pagerLabel || 'Next'}" control`, tone: 'ok' });
      else if (test.inTab) lines.push({ key: 'extPanel.teach.pagingNone', text: 'No next-page control was found: only this page will be read.', tone: 'warn' });
      if (Array.isArray(test.list.sample) && test.list.sample.length) tables.push({ rows: test.list.sample });
      empty(test.list.emptyColumns);
    }
    if (Array.isArray(test.rows) && test.rows.length) tables.push({ caption: `Rows read: ${test.rows.length}`, rows: test.rows.slice(0, 5) });
    for (const d of Array.isArray(test.detail) ? test.detail.slice(0, 2) : []) {
      if (d.challenge) lines.push({ key: 'extPanel.teach.botCheck', text: 'This detail page looks like a bot check.', tone: 'warn' });
      if (d.values && Object.keys(d.values).length) tables.push({ caption: d.url || '', rows: fieldRows(d.values) });
      empty(d.emptyColumns);
    }
    if (test.vendor || test.offering) {
      tables.push({ rows: fieldRows({ ...(test.vendor || {}), ...Object.fromEntries(Object.entries(test.offering || {}).map(([k, v]) => [`product ${k}`, v])) }) });
      empty(test.missing);
    }
    empty(test.emptyColumns);
  }

  /** Shows the proposal as a result card, tests it in the tab, and offers Save only when a test read something. */
  async function showProposal(result, want, tabId, host) {
    proposal = result && result.recipe ? { id: `p_${Date.now().toString(36)}`, result, want, host, recipe: result.recipe } : null;
    if (!proposal) {
      VP.thread.agent((result && result.errors && result.errors.join('. ')) || t('extPanel.teach.noRecipe', {}, 'The AI did not write a recipe for this page.'), null, { tone: 'bad' });
      return null;
    }
    const r = proposal.recipe;
    const lines = [];
    const tables = [];
    for (const err of result.errors || []) lines.push({ text: err, tone: 'bad' });
    if (result.repairNote) lines.push({ text: result.repairNote, tone: 'warn' });
    if (Array.isArray(result.stillFailing) && result.stillFailing.length) lines.push({ text: `Still not reading: ${result.stillFailing.join(', ')}`, tone: 'warn' });
    let local = null;
    if (tabId && want) {
      local = await testInTab(tabId, r, want);
      lines.push({ key: 'extPanel.teach.testHere', text: 'Test on the page in this tab:' });
      testParts(local, lines, tables);
    }
    if (result.test && !testHasResult(local)) {
      lines.push({ key: 'extPanel.teach.testServer', text: 'Test by VentaIQ:' });
      testParts(result.test, lines, tables);
    }
    const tested = testHasResult(local) || testHasResult(result.test);
    VP.thread.add({
      type: 'result',
      result: { titleKey: 'extPanel.teach.recipeFor', vars: { label: r.label || r.key, hosts: (r.hosts || []).join(', ') }, title: '', lines, tables, json: JSON.stringify(r, null, 2) },
    });
    if (!tested) {
      VP.thread.agent(local || result.test ? 'extPanel.teach.notTested' : 'extPanel.teach.cannotTest', {}, { tone: 'warn', chips: [VP.chip(want === 'list' ? 'recipe.teach.list' : 'recipe.teach.any')] });
      return proposal;
    }
    await VP.on.action('recipe.save', { proposalId: proposal.id });
    return proposal;
  }

  /** recipe.teach: outline → AI → test → result card + Save / Discard. */
  async function start(params, tab) {
    if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error(t('extPanel.teach.openPage', {}, "Open the site's page in this tab first."));
    const blocked = tabBlockReason(tab.url);
    if (blocked) throw new Error(blocked);
    const want = params.want;
    if (want === 'detail' && !params.listRecipeKey) throw new Error(t('extPanel.teach.needList', {}, 'Choose the list recipe this detail page belongs to first.'));
    const jobId = `teach:${tab.id}`;
    const say = (code, text, more = {}) => VP.send({ type: 'agentEvent', event: { jobId, kind: 'teach', tabId: tab.id, code, text, state: 'running', ...more } });
    await say('teach.outline', 'Reading this page');
    let page = null;
    let pagerHint = null;
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageOutlineInTab, args: [9000] });
      page = r?.result || null;
      if (want === 'list') {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['sites/pager-detect.js'] });
        const [hint] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pagerHintInTab });
        pagerHint = hint?.result || null;
      }
    } catch (err) {
      await say('teach.failed', 'Could not read this tab', { state: 'error', level: 'error' });
      throw new Error(t('extPanel.teach.cannotRead', { why: err.message }, `Could not read this tab: ${err.message}`));
    }
    if (!page?.outline || page.outline.length < 50) {
      await say('teach.failed', 'This page has too little text to learn from.', { state: 'error', level: 'warn' });
      throw new Error(t('extPanel.teach.tooLittle', {}, 'This page has too little text to learn from.'));
    }
    await say('teach.proposing', 'The AI is writing a recipe (about 30 s)');
    const host = new URL(page.url).hostname;
    const res = await VP.send({
      type: 'proposeRecipe',
      want,
      host,
      pages: [{ url: page.url, outline: page.outline }],
      ...(params.fields && params.fields.length ? { fields: params.fields } : {}),
      ...(want === 'detail' && params.listRecipeKey ? { listRecipeKey: params.listRecipeKey } : {}),
      ...(pagerHint && pagerHint.kind !== 'none' ? { pagerHint } : {}),
    });
    if (!res.ok) {
      await say('teach.failed', res.error || 'The AI could not write a recipe.', { state: 'error', level: 'error' });
      throw new Error(res.error || t('extPanel.teach.failed', {}, 'The AI could not write a recipe.'));
    }
    const p = await showProposal(res.data, want, tab.id, host);
    await say('teach.tested', p ? 'The recipe is written and tested' : 'No recipe was written', { state: 'done', level: p ? 'ok' : 'warn' });
    return { proposed: !!p };
  }

  /** An answer that came while the panel was closed (kept for 30 minutes), tested again when the tab is still on that site. */
  async function restore(tab) {
    const { lastProposal } = await chrome.storage.local.get('lastProposal');
    if (!lastProposal || Date.now() - lastProposal.at > 30 * 60_000 || !lastProposal.result || proposal) return false;
    let host = '';
    try {
      host = tab?.url ? new URL(tab.url).hostname : '';
    } catch {
      // not a web page
    }
    const sameSite = !!host && !!lastProposal.host && host === lastProposal.host;
    VP.thread.agent('extPanel.teach.restored', {});
    await showProposal(lastProposal.result, lastProposal.want, sameSite ? tab.id : null, lastProposal.host);
    return true;
  }

  /** Chrome's question for the recipe's sites. Must be called inside the Save click, before anything waits. */
  function askSites(recipe) {
    const origins = (recipe.hosts || []).filter((h) => !BUILT_IN_SITE.test(h)).map((h) => `https://${h}/*`);
    return origins.length ? chrome.permissions.request({ origins }).catch(() => false) : Promise.resolve(true);
  }

  async function save(allowing) {
    const recipe = proposal?.recipe;
    if (!recipe) throw new Error(t('extPanel.teach.gone', {}, 'This recipe is not here any more. Teach the site again.'));
    // A recipe for a never-touch or guide-only site is not saved and Chrome is not asked for it.
    const blocked = blockedHostsReason(recipe.hosts);
    if (blocked) {
      proposal = null;
      throw new Error(blocked);
    }
    const [res, allowed] = await Promise.all([VP.send({ type: 'saveSource', recipe }), allowing || Promise.resolve(false)]);
    if (!res.ok) throw new Error(res.error || t('extPanel.teach.saveFailed', {}, 'Could not save the recipe.'));
    proposal = null;
    if (allowed) await VP.send({ type: 'sourcesRefresh' });
    return { saved: true, allowed: !!allowed, hosts: recipe.hosts || [], want: res.data?.want };
  }

  async function discard() {
    proposal = null;
    await chrome.storage.local.remove('lastProposal');
  }

  VP.teach = { start, restore, save, discard, askSites, current: () => proposal, _inTab: { pageOutlineInTab, testRecipeInTab, pagerHintInTab } };
})((window.VP = window.VP || {}));
