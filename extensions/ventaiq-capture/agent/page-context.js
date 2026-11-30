// VentaIQ Capture 1.9.0 — what kind of page the active tab shows (docs/extension/agent-panel-v2.md §2).
// Decided here, without AI: the address, the saved recipe of the host, and a small look at the page
// (how many rows, which pager). The panel picks its chips from `siteType`, and the chat endpoint gets
// the same facts. No page HTML ever leaves the tab for this.
const VentaiqPageContext = (() => {
  const SOCIAL = /^(www\.instagram\.com|www\.facebook\.com|web\.facebook\.com)$/;

  /** siteType from the address and what is known about the page (pure). */
  function classify(url, facts = {}) {
    let u;
    try {
      u = new URL(String(url || ''));
    } catch {
      return 'blocked';
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'blocked';
    const host = u.hostname.toLowerCase();
    if (facts.rule === 'own_app') return 'ventaiq_app';
    if (facts.rule === 'never' || facts.blocked) return 'blocked';
    if (host === 'seller.indiamart.com') return /^\/bltxn/.test(u.pathname) ? 'indiamart_buyleads' : 'generic';
    if (host === 'www.stonecontact.com') return 'stonecontact';
    if (host === 'www.linkedin.com') return 'linkedin';
    if (SOCIAL.test(host)) return 'social';
    const recipe = facts.recipe || null;
    const rows = Number(facts.rowsHere) || 0;
    if (recipe && recipe.hasList && rows > 0) return 'list';
    if (facts.isProductPage) return 'detail';
    if (recipe && recipe.hasList && !facts.looked) return 'list';
    if (!recipe && Number(facts.tableRows) >= 8) return 'list';
    if (recipe && recipe.hasDetail && !recipe.hasList) return 'detail';
    return 'generic';
  }

  /** The recipe facts the panel and the chat need (never the selectors). */
  function recipeFacts(recipe) {
    if (!recipe) return null;
    const list = recipe.list && recipe.list.rows ? recipe.list : null;
    return {
      key: String(recipe.key || ''),
      label: String(recipe.label || recipe.key || ''),
      hasList: !!list,
      hasNext: !!(list && list.next),
      hasDetail: !!(recipe.detail && Array.isArray(recipe.detail.columns) && recipe.detail.columns.length),
      hasProduct: !!recipe.productDetect,
    };
  }

  // Runs in the tab (ISOLATED world) after sites/pager-detect.js: counts, never content.
  function probeInTab(rowsSelector, recipeNext, productDetect) {
    const out = { tableRows: 0, rowsHere: 0, pager: { kind: 'none' }, selection: '', isProductPage: false };
    try {
      out.selection = String(window.getSelection ? window.getSelection() : '').replace(/\s+/g, ' ').trim().slice(0, 500);
    } catch {
      // no selection
    }
    let sel = rowsSelector || '';
    try {
      if (sel) out.rowsHere = document.querySelectorAll(sel).length;
    } catch {
      sel = '';
    }
    // No recipe: the largest table, or the largest group of siblings that look alike.
    let best = 0;
    let bestSel = '';
    for (const t of document.querySelectorAll('table')) {
      const n = t.querySelectorAll(':scope > tbody > tr, :scope > tr').length;
      if (n > best) {
        best = n;
        bestSel = '';
      }
    }
    if (best < 8) {
      const counts = new Map();
      for (const el of document.querySelectorAll('ul > li, ol > li, div[class] > div[class], div[class] > article')) {
        const key = `${el.parentElement && el.parentElement.tagName}>${el.tagName}.${String(el.className).split(/\s+/)[0]}`;
        const item = counts.get(key) || { n: 0, parent: el.parentElement };
        if (item.parent === el.parentElement) item.n += 1;
        counts.set(key, item);
      }
      for (const [, v] of counts) if (v.n > best && v.n >= 8) best = v.n;
    }
    out.tableRows = best;
    try {
      if (productDetect) out.isProductPage = !!document.querySelector(productDetect);
    } catch {
      // bad selector
    }
    const P = window.VentaiqPager;
    if (P) {
      const rowsFor = sel || (best >= 8 ? 'table tr' : '');
      out.pager = P.describe(P.detect(document, { rowsSelector: rowsFor || bestSel, recipeNext: recipeNext || null }));
    }
    return out;
  }

  async function probe(tabId, recipe) {
    try {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['sites/pager-detect.js'] });
      const list = recipe && recipe.list && recipe.list.rows ? recipe.list : null;
      const [r] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: probeInTab,
        args: [list ? list.rows : '', list && list.next ? list.next : '', (recipe && recipe.productDetect) || ''],
      });
      return (r && r.result) || null;
    } catch {
      // No access to this tab (not allowed in Chrome yet, or a browser page).
      return null;
    }
  }

  /**
   * read(tabId, { recipeForHost }) → the `page` object of the chat request plus what the panel needs:
   * { tabId, url, title, host, origin, siteType, recipe, rowsHere, tableRows, pager, selection,
   *   allowed, canSee, blocked, rule }
   */
  async function read(tabId, deps = {}) {
    const tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
    const url = (tab && tab.url) || '';
    let host = '';
    let origin = '';
    try {
      const u = new URL(url);
      host = u.hostname.toLowerCase();
      origin = u.origin;
    } catch {
      // not a web page
    }
    const web = /^https?:\/\//.test(url);
    const rule = web ? VentaiqSiteRules.ruleFor(url).rule : 'never';
    const blocked = web ? VentaiqSiteRules.blockReason(url) || null : null;
    const base = { tabId: tab ? tab.id : null, url, title: String((tab && tab.title) || '').slice(0, 200), host, origin, rule, blocked, favicon: (tab && tab.favIconUrl) || '' };
    if (!web) return { ...base, siteType: 'blocked', recipe: null, rowsHere: 0, tableRows: 0, pager: { kind: 'none' }, selection: '', allowed: false, canSee: false };
    // A never-touch site (webmail, a bank, a password page): only its host, for the "not here" line.
    // Its title and address path can hold a name or an account and are not kept.
    if (rule === 'never') return { ...base, url: origin, title: '', favicon: '', siteType: 'blocked', recipe: null, rowsHere: 0, tableRows: 0, pager: { kind: 'none' }, selection: '', allowed: false, canSee: false };

    const recipe = deps.recipeForHost ? await deps.recipeForHost(host).catch(() => null) : null;
    const allowed = await chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false);
    // A running list-capture script answers best (it uses the recipe reader itself).
    let info = null;
    if (recipe && recipe.list) {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'listInfo' }).catch(() => null);
      if (res && res.ok && res.data && res.data.list) info = res.data;
    }
    // Never-touch and guide-only pages are not looked at.
    const looked = blocked ? null : await probe(tab.id, recipe);
    const facts = {
      rule,
      blocked: !!blocked,
      recipe: recipeFacts(recipe),
      rowsHere: info ? info.rows : looked ? looked.rowsHere : 0,
      tableRows: looked ? looked.tableRows : 0,
      isProductPage: !!(looked && looked.isProductPage),
      looked: !!(info || looked),
    };
    return {
      ...base,
      ...(blocked ? { url: origin, title: '' } : {}),
      siteType: classify(url, facts),
      recipe: facts.recipe,
      rowsHere: facts.rowsHere,
      tableRows: facts.tableRows,
      pager: (info && info.pager) || (looked && looked.pager) || { kind: 'none' },
      selection: looked ? looked.selection : '',
      allowed,
      canSee: !!(info || looked),
      listRunning: !!(info && info.running),
    };
  }

  return { classify, recipeFacts, read, _test: { probeInTab } };
})();
