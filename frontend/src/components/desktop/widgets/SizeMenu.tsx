'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { IconApps, IconCheck, IconMinus } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { SIZE_CELLS, type WidgetSize } from './types';
import { SHEET_SPRING, useSpring } from './motion';
import menuClasses from './menu.module.css';

const LABEL: Record<WidgetSize, AppKey> = {
  small: 'webDesktopWidgets.menu.small',
  medium: 'webDesktopWidgets.menu.medium',
  large: 'webDesktopWidgets.menu.large',
  xlarge: 'webDesktopWidgets.menu.xlarge',
};

/** Little picture of the footprint, to scale (extra large is twice as wide as large). */
function SizeGlyph({ size }: { size: WidgetSize }) {
  const { w, h } = SIZE_CELLS[size];
  const k = 2.25;
  return (
    <span className={menuClasses.slot} aria-hidden>
      <svg width="20" height="20" viewBox="0 0 20 20">
        <rect x={(20 - w * k) / 2} y={(20 - h * k) / 2} width={w * k} height={h * k} rx={Math.min(w, h) * 0.8} fill="currentColor" />
      </svg>
    </span>
  );
}

export interface SizeMenuState {
  i: string;
  x: number;
  y: number;
  sizes: WidgetSize[];
  current: WidgetSize;
}

/** Gap kept between a menu and the screen edges / the dock top (critique #33). */
export const MENU_EDGE = 16;

/**
 * Where a menu of this size may sit: inside the viewport with a 16 px inset and its bottom at least
 * 16 px above the dock (`.vq-dock-wrap`), flipped above the pointer when it would not fit below.
 */
export function clampMenu(x: number, y: number, w: number, h: number): { x: number; y: number } {
  const dock = typeof document !== 'undefined' ? document.querySelector('.vq-dock-wrap .vq-dock, .vq-dock-wrap') : null;
  const dockTop = dock ? dock.getBoundingClientRect().top : window.innerHeight;
  const floor = Math.min(window.innerHeight, dockTop > 0 ? dockTop : window.innerHeight) - MENU_EDGE;
  const left = Math.max(MENU_EDGE, Math.min(x, window.innerWidth - w - MENU_EDGE));
  let top = y + h > floor ? y - h : y;
  top = Math.max(MENU_EDGE, Math.min(top, floor - h));
  return { x: left, y: top };
}

/** macOS-style context menu: sizes, Edit widgets, Remove. Closes on outside click / Escape. */
export function SizeMenu({
  state,
  onClose,
  onSize,
  onPreview,
  onEdit,
  onRemove,
}: {
  state: SizeMenuState | null;
  onClose: () => void;
  onSize: (i: string, size: WidgetSize) => void;
  /** Hover / focus on a size shows it live on the desktop; null = back to the real size. */
  onPreview?: (i: string, size: WidgetSize | null) => void;
  onEdit: () => void;
  onRemove: (i: string) => void;
}) {
  const { t } = useT();
  const spring = useSpring(SHEET_SPRING);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!state) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [state, onClose]);

  // Measure the real menu, then clamp it (first frame uses a size estimate, so it never jumps far).
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 220, h: 260 });
  useLayoutEffect(() => {
    if (!state || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    // getBoundingClientRect includes the opening scale; offset sizes do not.
    const w = ref.current.offsetWidth || r.width;
    const h = ref.current.offsetHeight || r.height;
    if (Math.abs(w - box.w) > 1 || Math.abs(h - box.h) > 1) setBox({ w, h });
  }, [state, box.w, box.h]);

  if (typeof document === 'undefined') return null;
  const { x, y } = state ? clampMenu(state.x, state.y, box.w, box.h) : { x: 0, y: 0 };

  return createPortal(
    <AnimatePresence>
      {state && (
        // A light dim behind the menu: it may cover a neighbour, so the preview reads against it.
        <motion.div
          key="scrim"
          className={menuClasses.scrim}
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        />
      )}
      {state && (
        <motion.div
          key="menu"
          ref={ref}
          role="menu"
          className={menuClasses.menu}
          style={{ left: x, top: y }}
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          transition={spring}
        >
          {state.sizes.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemradio"
              aria-checked={s === state.current}
              className={menuClasses.item}
              data-testid={`size-${s}`}
              onPointerEnter={() => onPreview?.(state.i, s === state.current ? null : s)}
              onPointerLeave={() => onPreview?.(state.i, null)}
              onFocus={(e) => e.currentTarget.matches(':focus-visible') && onPreview?.(state.i, s === state.current ? null : s)}
              onClick={() => {
                onSize(state.i, s);
                onClose();
              }}
            >
              <SizeGlyph size={s} />
              <span className={menuClasses.label}>{t(LABEL[s])}</span>
              {s === state.current && <IconCheck size={16} />}
            </button>
          ))}
          <div className={menuClasses.sep} />
          <button
            type="button"
            role="menuitem"
            className={menuClasses.item}
            onClick={() => {
              onEdit();
              onClose();
            }}
          >
            <span className={menuClasses.slot}><IconApps size={18} /></span>
            <span className={menuClasses.label}>{t('webDesktopWidgets.menu.edit')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={`${menuClasses.item} ${menuClasses.danger}`}
            onClick={() => {
              onRemove(state.i);
              onClose();
            }}
          >
            <span className={menuClasses.slot}><IconMinus size={18} /></span>
            <span className={menuClasses.label}>{t('webDesktopWidgets.menu.remove')}</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
