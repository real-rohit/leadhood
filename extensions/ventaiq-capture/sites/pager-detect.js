// VentaIQ Capture 1.9.0 — finds the "next page" control of a list page without a recipe selector.
// Same rules as detectPager() in backend/src/modules/vendors/capture-recipe.util.ts; keep the two in step.
//
// Order (docs/extension/agent-panel-v2.md §5):
//   1. the recipe's own list.next selector, when it matches an enabled element  → kind 'recipe'
//   2. an explicit Next link or button (rel=next, "Next", "›", "»", "अगला" …)    → kind 'next'
//   3. page numbers: the link whose number is current + 1 (ASP.NET GridView:
//      javascript:__doPostBack('<id>','Page$N')), or the "..." link of the next block
//                                                                              → kind 'numbered' | 'postback'
//   4. a pager whose current page is its last one                               → kind 'last_page'
//   5. nothing                                                                  → kind 'none'
//
// Pure DOM, no chrome.* calls: it runs in a content script, in a tab through executeScript, in the
// service worker (only POSTBACK_RE and allowedHref are used there) and in the jest specs.
(function (root) {
  if (root.VentaiqPager) return;

  // The only javascript: link the extension ever presses: a GridView page link.
  const POSTBACK_RE = /^javascript:\s*__doPostBack\('[^']*','Page\$(\d+|Next)'\)\s*;?$/i;
  const NEXT_WORDS = new Set(['next', 'next page', '›', '»', '>', '>>', '→', 'अगला', 'aage']);
  const MORE_RE = /^(\.{2,3}|…)$/;
  const CLICKABLE = 'a, button, input[type="submit"], input[type="button"], input[type="image"]';
  const TOKENS = 'a, button, span, strong, b, em, li, td';
  const CURRENT_CLASS = /(^|\s)(active|current|selected|is-active|is-current)(\s|$)/i;
  const DISABLED_CLASS = /(^|\s)(disabled|is-disabled|aspNetDisabled)(\s|$)/i;
  // A "Next" of a photo slider, a carousel or a calendar is not a next page.
  const WIDGET_CLASS = /carousel|slider|slick|swiper|owl-|glide|splide|slideshow|lightbox|gallery|datepicker|calendar|flatpickr/i;
  const WIDGET_ATTRS = ['data-slide', 'data-bs-slide', 'data-slide-to', 'data-bs-slide-to'];

  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const tag = (el) => String((el && el.tagName) || '').toLowerCase();
  const attr = (el, name) => (el && el.getAttribute ? el.getAttribute(name) || '' : '');
  const all = (node, sel) => {
    try {
      return Array.from(node.querySelectorAll(sel));
    } catch {
      return [];
    }
  };

  /** What a person reads on the control: its text, or the value / alt of an input. */
  function labelOf(el) {
    if (tag(el) === 'input') return clean(attr(el, 'value') || attr(el, 'alt') || attr(el, 'title'));
    return clean(el.textContent) || clean(attr(el, 'aria-label') || attr(el, 'title'));
  }

  function isDisabled(el) {
    if (!el) return true;
    if (el.hasAttribute && el.hasAttribute('disabled')) return true;
    if (attr(el, 'aria-disabled').toLowerCase() === 'true') return true;
    if (DISABLED_CLASS.test(attr(el, 'class'))) return true;
    const parent = el.parentElement;
    if (parent && tag(parent) === 'li' && DISABLED_CLASS.test(attr(parent, 'class'))) return true;
    if (tag(el) === 'a' && !attr(el, 'href') && !attr(el, 'onclick')) return true;
    return false;
  }

  const hrefOf = (el) => clean(attr(el, 'href'));
  const isPostback = (el) => POSTBACK_RE.test(hrefOf(el));

  /**
   * May this href be pressed? A javascript: link only when it is a GridView page link; an http(s)
   * link only on the page's own origin; no href at all (a button, an onclick link) is fine.
   */
  function allowedHref(href, pageUrl) {
    const h = clean(href);
    if (!h || h === '#') return true;
    if (/^javascript:/i.test(h)) return POSTBACK_RE.test(h);
    try {
      const u = new URL(h, pageUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      return u.origin === new URL(pageUrl).origin;
    } catch {
      return false;
    }
  }

  function isNextWord(text) {
    const t = clean(text).toLowerCase();
    if (!t) return false;
    if (NEXT_WORDS.has(t)) return true;
    // "Next »", "Next >" and "» Next".
    const bare = t.replace(/^[›»>→\s]+|[›»>→\s]+$/g, '').trim();
    return bare !== t && NEXT_WORDS.has(bare);
  }

  function looksLikeNext(el) {
    const rel = attr(el, 'rel').toLowerCase().split(/\s+/);
    if (tag(el) === 'a' && rel.includes('next')) return true;
    const hint = `${attr(el, 'aria-label')} ${attr(el, 'title')}`.toLowerCase();
    // An arrow whose own label names something else ("Next month", "Next slide") is not the pager.
    const other = /\b(prev|previous|step|slide|image|photo|month|year|week|day)\b/.test(hint);
    if (isNextWord(labelOf(el)) && !other) return true;
    if (/\bnext\b/.test(hint) && !other) return true;
    return /Page\$Next/i.test(hrefOf(el)) && isPostback(el);
  }

  /** Inside a slider, a carousel or a date picker (the control itself or up to 4 parents). */
  function inWidget(el) {
    for (let p = el, i = 0; p && i < 5; p = p.parentElement, i++) {
      if (WIDGET_CLASS.test(attr(p, 'class')) || WIDGET_ATTRS.some((a) => attr(p, a) !== '')) return true;
    }
    return false;
  }

  /** A GridView pager row: one wide cell, or a nested table. Such a row is never a data row. */
  function isPagerRow(tr) {
    if (tag(tr) !== 'tr') return false;
    const cells = all(tr, 'td, th').filter((c) => c.parentElement === tr);
    return (cells.length === 1 && attr(cells[0], 'colspan') !== '') || all(tr, 'table').length > 0;
  }

  /** The elements of `list` nearest the rows: inside the smallest ancestor of the last row that holds any. */
  function nearRows(list, lastRow) {
    if (!list.length || !lastRow) return list;
    for (let anc = lastRow.parentElement; anc; anc = anc.parentElement) {
      const inside = list.filter((c) => anc.contains(c));
      if (inside.length) return inside;
    }
    return list;
  }

  /** A selector that will still match on the next page (only for an explicit Next control). */
  function stableSelector(el) {
    const id = attr(el, 'id');
    if (id && /^[A-Za-z][\w-]*$/.test(id) && !/\d{3,}/.test(id)) return `#${id}`;
    if (tag(el) === 'a' && attr(el, 'rel').toLowerCase().split(/\s+/).includes('next')) return 'a[rel~="next"]';
    return null;
  }

  // ── Page numbers ──
  const isNumber = (t) => /^\d{1,5}$/.test(t);

  /** The innermost elements of a container whose whole text is a page number or "...". */
  function tokensOf(container) {
    const found = all(container, TOKENS).filter((el) => {
      const t = clean(el.textContent);
      return isNumber(t) || MORE_RE.test(t);
    });
    const inner = found.filter((el) => !found.some((o) => o !== el && el.contains(o)));
    return inner.map((el) => {
      const text = clean(el.textContent);
      const link = tag(el) === 'a' || tag(el) === 'button' ? el : el.closest ? el.closest('a, button') : null;
      const usable = !!link && container.contains(link) && !isDisabled(link);
      let current = !usable;
      for (let p = el; p && !current; p = p.parentElement) {
        if (CURRENT_CLASS.test(attr(p, 'class')) || attr(p, 'aria-current')) current = true;
        if (p === container) break;
      }
      return { el: usable ? link : el, text, n: isNumber(text) ? Number(text) : null, more: MORE_RE.test(text), link: usable, current };
    });
  }

  /** → [{ el, weak }]: weak = a plain list that only looks like page numbers (no pager class, not in the rows' table). */
  function pagerContainers(doc, lastRow) {
    const out = [];
    const weak = new Set();
    // ASP.NET GridView: the pager is a row of the rows' own table (a nested table or one wide cell).
    const table = lastRow && lastRow.closest ? lastRow.closest('table') : null;
    if (table) {
      for (const tr of all(table, 'tr')) {
        if (tr === lastRow || tr.contains(lastRow)) continue;
        const cells = all(tr, 'td, th').filter((c) => c.parentElement === tr);
        const wide = cells.length === 1 && attr(cells[0], 'colspan');
        if (wide || all(tr, 'table').length) out.push(tr);
      }
    }
    for (const el of all(doc, '.pagination, .pager, .paging, .page-numbers, [class*="pagination" i], [class*="pager" i], nav[aria-label*="pag" i], [role="navigation"][aria-label*="pag" i]')) {
      if (!out.some((o) => o.contains(el))) out.push(el);
    }
    if (!out.length) {
      for (const ul of all(doc, 'ul, ol')) {
        out.push(ul);
        weak.add(ul);
      }
    }
    return out.map((el) => ({ el, weak: weak.has(el) }));
  }

  function numbered(doc, lastRow) {
    let lastPage = null;
    for (const { el: container, weak } of pagerContainers(doc, lastRow).reverse()) {
      const tokens = tokensOf(container);
      const numbers = tokens.filter((t) => t.n != null);
      if (numbers.length < 2) continue;
      const at = tokens.findIndex((t) => t.n != null && t.current);
      if (at < 0) continue;
      const current = tokens[at].n;
      const moreAfter = tokens.slice(at + 1).find((t) => t.more && t.link);
      const last = moreAfter ? null : Math.max(...numbers.map((t) => t.n));
      const next = tokens.find((t) => t.n === current + 1 && t.link && !t.current);
      const target = next || moreAfter || null;
      if (!target) {
        lastPage = lastPage || { kind: 'last_page', current, last: current };
        continue;
      }
      return {
        kind: isPostback(target.el) ? 'postback' : 'numbered',
        el: target.el,
        label: target.text,
        href: hrefOf(target.el),
        current,
        next: next ? current + 1 : null,
        last,
        block: !next,
        container,
        weak,
      };
    }
    return lastPage;
  }

  /**
   * detect(doc, { rowsSelector, recipeNext, pager, pageUrl }) →
   *   { kind: 'recipe' | 'next' | 'numbered' | 'postback', el, label, href, current?, next?, last?, nextSelector? }
   *   { kind: 'last_page', current?, last? } | { kind: 'none', recipeNextMissing? }
   */
  function detect(doc, opts) {
    const o = opts || {};
    if (o.pager === 'none') return { kind: 'none', single: true };
    const rows = o.rowsSelector ? all(doc, o.rowsSelector) : [];
    const lastRow = rows.length ? rows[rows.length - 1] : null;

    if (o.recipeNext) {
      const el = all(doc, o.recipeNext)[0];
      if (el && !isDisabled(el)) return { kind: 'recipe', el, label: labelOf(el), href: hrefOf(el), nextSelector: o.recipeNext };
      if (el) return { kind: 'last_page' };
    }

    // A control inside a data row (an arrow link to the row's own page, a "next stage" button) is
    // never the pager; neither is the arrow of a slider or a calendar.
    const dataRows = new Set(rows.filter((r) => !isPagerRow(r)));
    const inDataRow = (el) => {
      for (let p = el; p; p = p.parentElement) if (dataRows.has(p)) return true;
      return false;
    };
    const explicit = nearRows(
      all(doc, CLICKABLE).filter((el) => looksLikeNext(el) && !inDataRow(el) && !inWidget(el)),
      lastRow,
    );
    const byNumber = numbered(doc, lastRow);
    // Page numbers with a link to press, in a real pager, beat a Next control that is not part of that pager.
    const numbersWin = (el) => {
      if (!byNumber || !byNumber.el || byNumber.weak) return false;
      const box = byNumber.container;
      return !(box.contains(el) || (box.parentElement && box.parentElement.contains(el)));
    };
    if (explicit.length) {
      const usable = explicit.filter((el) => !isDisabled(el));
      const el = usable.length ? usable[usable.length - 1] : explicit[explicit.length - 1];
      if (numbersWin(el)) return byNumber;
      if (!usable.length) return { kind: 'last_page' };
      return { kind: 'next', el, label: labelOf(el) || 'Next', href: hrefOf(el), postback: isPostback(el), nextSelector: stableSelector(el) };
    }

    if (byNumber) return byNumber;
    return o.recipeNext ? { kind: 'none', recipeNextMissing: true } : { kind: 'none' };
  }

  /** The facts about a pager that can leave the page (no element): for the panel, the chat and pagerHint. */
  function describe(p) {
    const d = { kind: (p && p.kind) || 'none' };
    if (!p) return d;
    for (const k of ['label', 'current', 'next', 'last', 'nextSelector']) if (p[k] != null && p[k] !== '') d[k] = p[k];
    return d;
  }

  root.VentaiqPager = { detect, describe, allowedHref, isDisabled, labelOf, POSTBACK_RE };
})(typeof window !== 'undefined' ? window : globalThis);
