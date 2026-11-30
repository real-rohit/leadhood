// Generic reader: turns a recipe (from VentaIQ → Web capture → Sites) into the object content.js uses.
// Same rules as backend/src/modules/vendors/capture-recipe.util.ts; keep the two in step.
// Used on sites that have no built-in reader (sites/stonecontact.js, sites/indiamart.js).

(() => {
  const clean = (v, max = 500) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

  /** Splits "a, b[title='x,y'], :is(c, d)" on its top-level commas only. */
  function splitSelectorList(sel) {
    const parts = [];
    let depth = 0;
    let quote = '';
    let cur = '';
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        cur += ch;
        if (ch === '\\' && i + 1 < sel.length) cur += sel[++i];
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    parts.push(cur.trim());
    return parts.filter(Boolean);
  }

  // Inside a row, a selector is row-relative (":scope …"), as cheerio's find() is on the server, so an
  // ancestor outside the row can never match. A comma list gets ":scope" on each of its parts.
  const rowRelative = (sel) =>
    splitSelectorList(sel)
      .map((p) => (p.startsWith(':scope') ? p : `:scope ${p}`))
      .join(', ');

  function readField(root, spec, base) {
    if (!spec || !spec.selector) return '';
    const inRow = root && root.nodeType === 1;
    let el = null;
    try {
      el = root.querySelector(inRow ? rowRelative(spec.selector) : spec.selector);
    } catch {
      return '';
    }
    return readValue(el, spec, base);
  }

  function readValue(el, spec, base) {
    if (!el) return '';
    let v = !spec.attr || spec.attr === 'text' ? el.textContent : el.getAttribute(spec.attr) || '';
    v = clean(v);
    if ((spec.attr === 'href' || spec.attr === 'src') && v) {
      try {
        v = new URL(v, base).toString();
      } catch {
        // leave as written
      }
    }
    try {
      if (spec.strip) v = v.replace(new RegExp(spec.strip, 'gi'), '').trim();
      if (spec.regex) {
        const m = v.match(new RegExp(spec.regex, 'i'));
        v = m ? clean(m[1] != null ? m[1] : m[0]) : '';
      }
    } catch {
      return '';
    }
    return v;
  }

  // Detail pages: a link is made absolute, kept only on the same site as the page it was found on
  // (a leading "www." does not count), and loses its #fragment. Same rule as detailLinksFromRows.
  const siteHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
  function detailUrl(value, base) {
    if (!value) return null;
    try {
      const u = new URL(value, base);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      if (siteHost(u.hostname) !== siteHost(new URL(base).hostname)) return null;
      u.hash = '';
      return u.toString();
    } catch {
      return null;
    }
  }

  // whole = the full page, as applyDetailRecipe tests it on the server; else the first 20,000 characters.
  function regexHit(src, html, whole) {
    if (!src) return false;
    try {
      return new RegExp(src, 'i').test(whole ? String(html) : String(html).slice(0, 20000));
    } catch {
      return false;
    }
  }

  /** Reads the detail columns of one detail page (fields are page-wide, not inside a row). */
  function readDetail(doc, url, detail, html) {
    const values = {};
    const emptyColumns = [];
    for (const c of (detail && detail.columns) || []) {
      const v = readField(doc, c.spec, url);
      if (v) values[c.name] = v;
      else emptyColumns.push(c.name);
    }
    const page = html != null ? html : doc.documentElement ? doc.documentElement.outerHTML : '';
    return { values, emptyColumns, challenge: regexHit(detail && detail.challenge, page, true) };
  }
  window.__viqReadDetail = readDetail;

  const send = (msg) =>
    new Promise((resolve) =>
      chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: chrome.runtime.lastError && chrome.runtime.lastError.message })),
    );

  // A row whose detail page showed a bot check on an earlier run too is saved as "Blocked by a bot
  // check" on the next one instead of stopping the run again, so the queue never sticks on it. The
  // rows that hit a check are kept per site through the worker's kvGet/kvSet (content scripts cannot
  // read storage.local; the newest 50).
  const BOT_CHECK_KEY = 'detailBotChecks';
  const BOT_CHECK_KEEP = 50;
  async function botCheckAgain(siteKey, rowKey, runId) {
    try {
      const got = await send({ type: 'kvGet', keys: [BOT_CHECK_KEY] });
      const all = (got && got.data && got.data[BOT_CHECK_KEY]) || {};
      const mine = all[siteKey] || {};
      const seen = mine[rowKey];
      delete mine[rowKey];
      const again = !!seen && seen !== runId;
      if (!again) mine[rowKey] = runId;
      const keys = Object.keys(mine);
      for (const k of keys.slice(0, Math.max(0, keys.length - BOT_CHECK_KEEP))) delete mine[k];
      all[siteKey] = mine;
      await send({ type: 'kvSet', values: { [BOT_CHECK_KEY]: all } });
      return again;
    } catch {
      return false;
    }
  }

  /** One detail page's HTML: the page itself when it is on this origin, else the background worker. */
  async function fetchPage(url) {
    if (new URL(url).origin === location.origin) {
      const res = await fetch(url, { credentials: 'include', redirect: 'follow' });
      return { status: res.status, html: await res.text(), url: res.url || url };
    }
    const res = await send({ type: 'fetchDetail', url });
    if (!res.ok) throw new Error(res.error || 'Could not open the page');
    return res.data;
  }

  window.__viqMakeSite = (recipe) => {
    const isProductPage = (doc) => {
      try {
        return !!doc.querySelector(recipe.productDetect);
      } catch {
        return false;
      }
    };

    function parseProduct(doc, url) {
      if (!isProductPage(doc)) return null;
      const vendor = {};
      for (const [f, spec] of Object.entries(recipe.vendor || {})) {
        const v = readField(doc, spec, url);
        if (v) vendor[f] = v;
      }
      if (!vendor.company) return null;
      const off = {};
      for (const [f, spec] of Object.entries(recipe.offering || {})) {
        const v = readField(doc, spec, url);
        if (v) off[f] = v;
      }
      return { vendor, offering: off.name ? { ...off, url } : null };
    }

    // Product links of a list page: absolute, without the #fragment, the first 200 (as the server).
    function listProductLinks(doc) {
      if (!recipe.listLinks) return [];
      const seen = new Set();
      const out = [];
      let list = [];
      try {
        list = doc.querySelectorAll(recipe.listLinks);
      } catch {
        return [];
      }
      for (const a of list) {
        if (out.length >= 200) break;
        if (!a.href) continue;
        const href = a.href.split('#')[0];
        if (seen.has(href)) continue;
        seen.add(href);
        out.push(href);
      }
      return out;
    }

    function isChallenge(html) {
      return regexHit(recipe.challenge, html);
    }

    // List recipe: every row of a list page into a data set (same rules as applyListRecipe in the backend).
    const list = recipe.list && recipe.list.rows && Array.isArray(recipe.list.columns) ? recipe.list : null;
    const keyColumns = list ? (list.keyColumns && list.keyColumns.length ? list.keyColumns : list.columns.map((c) => c.name)) : [];

    /** The rows of a list page and the row elements they came from (rows with no key value are skipped). */
    function readRows(doc, url) {
      if (!list) return { rows: [], els: [] };
      let found = [];
      try {
        found = doc.querySelectorAll(list.rows);
      } catch {
        return { rows: [], els: [] };
      }
      const rows = [];
      const els = [];
      for (const el of found) {
        if (rows.length >= 500) break;
        const row = {};
        for (const c of list.columns) {
          const v = readField(el, c.spec, url);
          if (v) row[c.name] = v;
        }
        if (keyColumns.some((k) => row[k])) {
          rows.push(row);
          els.push(el);
        }
      }
      return { rows, els };
    }

    const listRows = (doc, url) => readRows(doc, url).rows;

    /**
     * The next-page control of this list page (sites/pager-detect.js): the recipe's own list.next
     * first, then a Next link, then the page numbers (ASP.NET GridView postback paging included).
     * list.pager 'none' means a single page on purpose. Without the detector, list.next only.
     */
    function pager(doc) {
      if (!list) return { kind: 'none' };
      const P = window.VentaiqPager;
      if (P) return P.detect(doc, { rowsSelector: list.rows, recipeNext: list.next || null, pager: list.pager });
      if (!list.next) return { kind: 'none' };
      try {
        const el = doc.querySelector(list.next);
        return el ? { kind: 'recipe', el, label: clean(el.textContent, 40) } : { kind: 'none', recipeNextMissing: true };
      } catch {
        return { kind: 'none' };
      }
    }

    function nextControl(doc) {
      return pager(doc).el || null;
    }

    /** The row elements of a list page (for the outline shown while they are read). */
    const rowElements = (doc, url) => readRows(doc, url).els;

    // Detail block: each list row (or each product link of a listLinks recipe) opens a page with more columns.
    const detail = recipe.detail && Array.isArray(recipe.detail.columns) && recipe.detail.columns.length ? recipe.detail : null;
    // 500 and 100 are DETAIL_MAX_PER_RUN and DETAIL_DEFAULT_PER_RUN in
    // backend/src/modules/vendors/capture-recipe.util.ts; keep the numbers the same.
    const maxPerRun = detail ? Math.max(1, Math.min(500, Math.round(Number(detail.maxPerRun) || 100))) : 0;

    /** The detail page of each row, parallel to rows (null when the row has none on this site). */
    function detailLinks(rows, rowEls, base) {
      if (!detail) return rows.map(() => null);
      return rows.map((row, i) => {
        if (detail.linkColumn) return detailUrl(row[detail.linkColumn], base);
        if (detail.link && rowEls[i]) return detailUrl(readField(rowEls[i], { ...detail.link, attr: detail.link.attr || 'href' }, base), base);
        return null;
      });
    }

    /** List page with a detail block: rows plus the detail URL of each row. */
    function listRowsWithDetail(doc, url) {
      const { rows, els } = readRows(doc, url);
      return { rows, detailUrls: detailLinks(rows, els, url) };
    }

    /** listLinks recipe with a detail block and no list: each product link is one row {url}. */
    function linkRows(doc, url) {
      const urls = listProductLinks(doc)
        .map((u) => detailUrl(u, url))
        .filter(Boolean);
      // ['url'] is what datasetKeyColumns() in backend/src/modules/vendors/capture-recipe.util.ts
      // answers for a links-only recipe; keep the two the same.
      return { rows: urls.map((u) => ({ url: u })), detailUrls: urls, keyColumns: ['url'] };
    }

    /**
     * Opens and reads one detail page. Returns { values, emptyColumns }, { error } (saved with the
     * row, so the queue goes on: the page could not be opened, answered an error such as 403, 404 or
     * 429, or had none of the fields), or { challenge: true } only when the page's content matches
     * the recipe's challenge pattern (a real bot check: the run stops for the person).
     */
    async function readDetailPage(url) {
      let page;
      try {
        page = await fetchPage(url);
      } catch (err) {
        return { error: clean(`Could not open the page: ${(err && err.message) || 'no answer'}`, 120) };
      }
      const html = String((page && page.html) || '');
      if (isChallenge(html) || regexHit(detail.challenge, html, true)) return { challenge: true };
      if (page.status >= 400) return { error: `The page answered ${page.status}` };
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const read = readDetail(doc, page.url || url, detail, html);
      if (!Object.keys(read.values).length) return { error: 'No detail fields found on the page', emptyColumns: read.emptyColumns };
      return { values: read.values, emptyColumns: read.emptyColumns };
    }

    return {
      name: recipe.label || recipe.key,
      key: recipe.key,
      recipe: true,
      isProductPage,
      parseProduct,
      listProductLinks,
      isChallenge,
      ...(list ? { list: { keyColumns, next: list.next || null }, listRows, nextControl, pager, rowElements } : {}),
      ...(detail
        ? {
            detail: { maxPerRun, columns: detail.columns.map((c) => c.name) },
            readDetail: (doc, url, html) => readDetail(doc, url, detail, html),
            readDetailPage,
            botCheckAgain: (rowKey, runId) => botCheckAgain(recipe.key, rowKey, runId),
            ...(list ? { listRowsWithDetail } : recipe.listLinks ? { linkRows } : {}),
          }
        : {}),
    };
  };
})();
