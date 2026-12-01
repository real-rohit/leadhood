// Text-fit check for the Desktop: finds visible words that are cut — by an ellipsis, by a box that
// hides its overflow, or by running outside their widget card / window / panel. Shared by
// text-fit.spec.ts (fails on any) and text-fit-shots.mjs (screenshots + a report).
//
// A word counts as cut when a text node's box reaches past an ancestor that clips it
// (overflow hidden/clip, or text-overflow: ellipsis) — scroll containers (auto/scroll) are fine,
// they let the user reach the words. Hidden things (display none, visibility hidden, opacity 0,
// aria-hidden, zero size, off-screen in a closed panel) are skipped.

/** The viewports the owner asked for (name, width, height, phone?). */
export const VIEWPORTS = [
  { name: '3840x2160', width: 3840, height: 2160 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: 'tablet-768x1024', width: 768, height: 1024, touch: true },
  { name: 'phone-390x844', width: 390, height: 844, phone: true },
  { name: 'phone-360x740', width: 360, height: 740, phone: true },
];

export const WIDGET_KINDS = [
  'clock', 'today', 'funnel', 'target', 'tasks', 'escalations', 'aiSpend', 'calendar', 'note',
  'dashboard', 'unreadChats', 'followups', 'needsYou', 'factory', 'calls', 'aiEmployees',
];
export const WIDGET_SIZES = ['small', 'medium', 'large', 'xlarge'];
const CELLS = { small: { w: 2, h: 2 }, medium: { w: 4, h: 2 }, large: { w: 4, h: 4 }, xlarge: { w: 8, h: 4 } };
const COLS = { lg: 12, md: 8, sm: 4 };
const AGENT_ROWS = { lg: 6, md: 4, sm: 5 };

/**
 * A saved desktop (layout-store `Saved`) holding every widget kind at one size, stacked one per
 * row under the agent so nothing overlaps on any breakpoint.
 */
export function widgetMatrix(size) {
  const items = WIDGET_KINDS.map((kind) => ({ i: `${kind}-fit`, kind, size }));
  const layouts = {};
  for (const bp of ['lg', 'md', 'sm']) {
    let y = AGENT_ROWS[bp];
    layouts[bp] = items.map((it) => {
      const { w, h } = CELLS[size];
      const cw = bp === 'sm' ? COLS.sm : Math.min(w, COLS[bp]);
      const ch = bp === 'sm' && size === 'small' ? 2 : h;
      const cell = { i: it.i, x: 0, y, w: cw, h: ch, isResizable: false };
      y += ch;
      return cell;
    });
  }
  return { v: 1, items, layouts };
}

/**
 * Runs in the page. Returns one entry per cut text: where it is (the nearest data-widget /
 * data-testid / class), the text, and how it is cut.
 */
export async function findCutText(page, scope = '.vq-desk', opts = {}) {
  return page.evaluate(
    ([scopeSel, skipSel]) => {
      const out = [];
      const roots = [...document.querySelectorAll(scopeSel)];
      const seen = new Set();
      const shown = (el) => {
        for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
          if (e.getAttribute('aria-hidden') === 'true' || e.hasAttribute('inert')) return false;
        }
        return true;
      };
      const where = (el) => {
        const w = el.closest('[data-widget]');
        const id = el.closest('[data-testid]');
        const parts = [];
        if (w) parts.push(`widget:${w.getAttribute('data-widget')}`);
        if (id) parts.push(`#${id.getAttribute('data-testid')}`);
        const cls = (el.className && typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(Boolean)[0];
        if (cls) parts.push(`.${cls}`);
        return parts.join(' ') || el.tagName.toLowerCase();
      };
      for (const root of roots) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) => (n.nodeValue && n.nodeValue.trim().length > 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
        });
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const el = node.parentElement;
          if (!el || seen.has(el)) continue;
          if (skipSel && el.closest(skipSel)) continue;
          if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE', 'OPTION', 'TEXTAREA'].includes(el.tagName)) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) continue;
          if (!shown(el)) continue;
          seen.add(el);
          const text = node.nodeValue.trim().slice(0, 80);
          // 1. ellipsis on the text's own box
          const ecs = getComputedStyle(el);
          if (ecs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) {
            out.push({ where: where(el), text, how: 'ellipsis' });
            continue;
          }
          if (Number(ecs.webkitLineClamp) > 0 && el.scrollHeight > el.clientHeight + 1) {
            out.push({ where: where(el), text, how: 'line-clamp' });
            continue;
          }
          // 2. a clipping ancestor (up to the card / window / panel) that the text runs past
          for (let a = el; a && a !== document.body; a = a.parentElement) {
            const cs = getComputedStyle(a);
            const clipX = /hidden|clip/.test(cs.overflowX);
            const clipY = /hidden|clip/.test(cs.overflowY);
            if (/auto|scroll/.test(cs.overflowX + cs.overflowY)) break; // the user can scroll to it
            if (clipX || clipY) {
              const b = a.getBoundingClientRect();
              const past = (clipX && (r.left < b.left - 1 || r.right > b.right + 1)) || (clipY && (r.top < b.top - 1 || r.bottom > b.bottom + 1));
              if (past) {
                out.push({ where: where(el), text, how: `clipped by ${where(a)}` });
                break;
              }
            }
            if (a.matches('[data-widget], [data-testid="app-window"], [role="dialog"], [role="menu"]')) {
              // 3. never outside its card / window / panel, clipped or not
              const b = a.getBoundingClientRect();
              if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) out.push({ where: where(el), text, how: `outside ${where(a)}` });
              break;
            }
          }
        }
      }
      return out;
    },
    [scope, opts.skip ?? null],
  );
}
