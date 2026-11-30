'use client';

import { Children, cloneElement, isValidElement, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import classes from './widgets.module.css';

/**
 * Shows only the `[data-fit-row]` children of `ref` that fit its height whole (rows wrap to as many
 * lines as their words need); the rest are hidden. A `[data-fit-more]` child ("+N more") is kept room
 * for while rows are hidden, a `[data-fit-footer]` child while none are. Re-fits on every resize, so
 * it holds at every widget size and screen. Returns how many rows are shown.
 */
export function useFitRows(ref: RefObject<HTMLElement | null>, all: number, count: number, withMore: boolean): number {
  const [shown, setShown] = useState(count);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const fit = () => {
      const items = [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.fitRow === 'true');
      const moreEl = box.querySelector<HTMLElement>(':scope > [data-fit-more]');
      const footEl = box.querySelector<HTMLElement>(':scope > [data-fit-footer]');
      // measure with every row and the extra lines laid out
      for (const it of items) it.style.display = '';
      if (moreEl) moreEl.style.display = '';
      if (footEl) footEl.style.display = '';
      const top = box.getBoundingClientRect().top;
      // visual px on both sides (a zoomed card mixes layout and visual px otherwise)
      const room = box.getBoundingClientRect().height;
      const moreH = moreEl ? moreEl.getBoundingClientRect().height : 0;
      const footH = footEl ? footEl.getBoundingClientRect().height : 0;
      let k = 0;
      for (let n = items.length; n > 0; n--) {
        const last = items[n - 1].getBoundingClientRect();
        // a row a stylesheet already hid (display: none) takes no room
        const bottom = last.height === 0 ? 0 : last.bottom - top;
        if (bottom + (n < all ? (withMore ? moreH : 0) : footH) <= room + 0.5) {
          k = n;
          break;
        }
      }
      // keep at least one row: it wraps instead (a card with a title and no rows reads as broken)
      k = Math.max(Math.min(1, items.length), k);
      items.forEach((it, i) => (it.style.display = i < k ? '' : 'none'));
      if (moreEl) moreEl.style.display = k < all ? '' : 'none';
      if (footEl) footEl.style.display = k < all ? 'none' : '';
      setShown(k);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [ref, count, all, withMore]);
  return shown;
}

/**
 * A widget list that never cuts a row: rows wrap, and only the rows that fit the card whole are
 * shown; the rest become "+N more".
 *
 * `total` is the full count behind the list (the server may know more than the rows rendered);
 * `more(n)` renders the "+N more" text. Without `more`, extra rows are just left out. `footer`
 * (optional) closes the list when every row fits.
 */
export function FitList({ children, total, more, footer, className }: { children: ReactNode; total?: number; more?: (n: number) => ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const rows = Children.toArray(children);
  const count = rows.length;
  const all = Math.max(total ?? count, count);
  const shown = useFitRows(ref, all, count, Boolean(more));

  return (
    <ul ref={ref} className={`${classes.list} ${classes.fitList} ${className ?? ''}`}>
      {rows.map((row) => (isValidElement(row) ? cloneElement(row as ReactElement<Record<string, unknown>>, { 'data-fit-row': 'true' }) : row))}
      {more && all > 0 ? (
        <li className={classes.more} data-fit-more>
          {more(all - shown)}
        </li>
      ) : null}
      {footer ? (
        <li className={classes.more} data-fit-footer>
          {footer}
        </li>
      ) : null}
    </ul>
  );
}
