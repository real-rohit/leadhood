'use client';

/**
 * The dashboards stack: one dock icon that fans out the member's custom dashboards (most recently
 * updated first) with a search box on top, like the macOS Downloads stack. Typing narrows by name
 * and description; Enter opens the first match; "All dashboards" opens the list app. Any dashboard
 * can also be kept in the dock on its own (right-click its icon while it is open).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '@/i18n/app';
import { desktopMotion } from '@/theme/tokens.generated';
import type { AppItem } from './useAppRegistry';

const S = desktopMotion.spring;
const WIDTH = 440;
const EDGE = 16;
/** Dashboards shown before the member searches. */
const SHOWN = 12;

export function DashboardStack({
  open,
  dashboards,
  allApp,
  anchor,
  onOpen,
  onClose,
}: {
  open: boolean;
  dashboards: AppItem[];
  /** "All dashboards" (the list app); null when the member cannot see it. */
  allApp: AppItem | null;
  anchor: () => Element | null | undefined;
  onOpen: (app: AppItem, el: HTMLElement | null) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const r = anchor()?.getBoundingClientRect();
    const dockTop = anchor()?.closest('.vq-dock')?.getBoundingClientRect().top ?? r?.top ?? window.innerHeight - 88;
    const cx = r ? r.left + r.width / 2 : window.innerWidth / 2;
    setAt({ left: Math.min(Math.max(EDGE, cx - WIDTH / 2), window.innerWidth - WIDTH - EDGE), bottom: window.innerHeight - dockTop + 12 });
    setQ('');
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open, anchor]);

  // Esc or a click outside closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (panelRef.current?.contains(el) || el?.closest?.('[data-dock-app="dashboards-stack"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, onClose]);

  const query = q.trim().toLowerCase();
  const list = useMemo(
    () =>
      query
        ? dashboards.filter((d) => d.label.toLowerCase().includes(query) || Boolean(d.dashboard?.description?.toLowerCase().includes(query)))
        : dashboards.slice(0, SHOWN),
    [dashboards, query],
  );

  const pick = (app: AppItem) => {
    onClose();
    onOpen(app, document.querySelector<HTMLElement>('[data-dock-app="dashboards-stack"] .vq-dock__btn'));
  };

  return (
    <AnimatePresence>
      {open && at ? (
        <motion.div
          ref={panelRef}
          key="dashboard-stack"
          className="vq-pop vq-glass vq-stack"
          style={{ left: at.left, bottom: at.bottom, width: WIDTH, transformOrigin: '50% 100%' }}
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={{ type: 'spring', ...S.snappy }}
          role="dialog"
          aria-label={t('webDesktop.stack.title')}
          data-testid="dashboard-stack"
        >
          <div className="vq-stack__head">
            <input
              ref={inputRef}
              className="vq-stack__search"
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && list[0]) pick(list[0]);
              }}
              placeholder={t('webDesktop.stack.search')}
              aria-label={t('webDesktop.stack.search')}
            />
          </div>
          <div className="vq-stack__grid">
            {list.map((d) => (
              <button key={d.id} type="button" className="vq-stack__item" onClick={() => pick(d)} title={d.dashboard?.description ?? d.label}>
                <span className="vq-stack__icon">{d.renderIcon(44)}</span>
                <span className="vq-stack__label">{d.label}</span>
              </button>
            ))}
            {list.length === 0 ? <p className="vq-stack__empty">{t('webDesktop.stack.empty')}</p> : null}
          </div>
          {allApp ? (
            <button type="button" className="vq-stack__all" onClick={() => pick(allApp)}>
              {t('webDesktop.stack.all', { n: dashboards.length })}
            </button>
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
