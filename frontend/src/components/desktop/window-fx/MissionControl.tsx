'use client';

/**
 * Mission Control: every open window shrinks into a non-overlapping grid, with its name under
 * it and the desktop blurred behind. The thumbnails are the real windows (moved with transforms),
 * so they stay live. Click one (or Enter) to bring it forward; Esc or a click on the empty
 * desktop closes. Mounting = open; the component plays its own exit, then calls onPick / onClose.
 *
 * Render it in the same container as the windows (it sits on z-index 35 and lifts the windows
 * above itself while open).
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate } from 'motion';
import { desktopMotion } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { missionLayout, type Slot } from './missionLayout';
import { fxProfile } from './profile';
import { SHORTCUTS, matches } from '../shortcuts';
import './window-fx.css';

export interface MissionControlApp {
  id: string;
  label: string;
  /** The window element (its live content is the thumbnail). */
  el: HTMLElement | null;
  icon?: React.ReactNode;
}

const S = desktopMotion.spring;
const ACTIVE_ATTR = 'data-vq-fx-mc-active';
/** On <html> while Mission Control is open: `.vq-fx-hide-in-mc` overlays fade out. */
const OPEN_ATTR = 'data-vq-mission-control';

interface Saved {
  el: HTMLElement;
  zIndex: string;
  inert: boolean;
}

function restRect(el: HTMLElement) {
  const prev = el.style.transform;
  el.style.transform = 'none';
  const r = el.getBoundingClientRect();
  el.style.transform = prev;
  return r;
}

/** Desktop shell metrics (desktop.css: --desk-menubar 28, --desk-dock-zone 104). */
const MENU_BAR = 28;
const DOCK_ZONE = 104;

type Spring = { duration: number } | { type: 'spring'; stiffness: number; damping: number };

/* The real windows are moved by plain DOM helpers (not inside the component's render scope). */

function lift(wins: HTMLElement[], rects: DOMRect[], laid: Slot[], spring: Spring): Saved[] {
  return wins.map((el, i) => {
    const saved = { el, zIndex: el.style.zIndex, inert: el.inert };
    const r = rects[i];
    const s = laid[i];
    el.style.zIndex = '36';
    el.inert = true;
    el.style.transformOrigin = 'center center';
    // Shadow and selection ring are drawn on the window itself (they travel with it) and divided
    // by the scale so they look the same size at any thumbnail size.
    el.style.setProperty('--vq-fx-mc-scale', String(s.scale));
    el.classList.add('vq-fx-mc-window');
    void animate(el, { x: s.x + s.width / 2 - (r.x + r.width / 2), y: s.y + s.height / 2 - (r.y + r.height / 2), scale: s.scale }, spring);
    return saved;
  });
}

function setActive(saved: Saved[], el: HTMLElement | null) {
  for (const s of saved) s.el.toggleAttribute(ACTIVE_ATTR, s.el === el);
}

function resetNow(saved: Saved[]) {
  document.documentElement.removeAttribute(OPEN_ATTR);
  for (const s of saved) {
    s.el.classList.remove('vq-fx-mc-window');
    s.el.removeAttribute(ACTIVE_ATTR);
    s.el.style.removeProperty('--vq-fx-mc-scale');
    s.el.style.zIndex = s.zIndex;
    s.el.inert = s.inert;
    s.el.style.transform = '';
  }
}

async function settle(saved: Saved[], front: HTMLElement | null, spring: Spring) {
  // Ring, labels and desktop overlays go first (labels fade in CSS); then the windows fly home.
  document.documentElement.removeAttribute(OPEN_ATTR);
  setActive(saved, null);
  await Promise.all(
    saved.map((s) => {
      s.el.classList.remove('vq-fx-mc-window');
      if (s.el === front) s.el.style.zIndex = '37';
      return animate(s.el, { x: 0, y: 0, scale: 1 }, spring);
    }),
  );
  resetNow(saved);
}

export function MissionControl({
  apps,
  onPick,
  onClose,
}: {
  apps: MissionControlApp[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<(Slot & { id: string; label: string; icon?: React.ReactNode })[]>([]);
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const saved = useRef<Saved[]>([]);
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const live = apps.filter((a): a is MissionControlApp & { el: HTMLElement } => !!a.el);
  const liveKey = live.map((a) => a.id).join('|');
  const instant = fxProfile() === 'off';
  const spring: Spring = instant ? { duration: 0 } : { type: 'spring', ...S.missionControl };

  // Lay out and move the real windows into the grid.
  useLayoutEffect(() => {
    const root = rootRef.current;
    // A window that closes while Mission Control flies out must not lay it out (and mark the
    // page "open") again: that left the desktop hidden behind a Mission Control that never left.
    if (!root || leavingRef.current) return;
    const box = root.getBoundingClientRect();
    // Between the menu bar + 40 and the Dock − 40.
    const area = { x: box.x + 48, y: box.y + MENU_BAR + 40, width: box.width - 96, height: box.height - MENU_BAR - 40 - DOCK_ZONE - 40 };
    const rects = live.map((a) => restRect(a.el));
    const laid = missionLayout(
      rects.map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height })),
      area,
    );
    saved.current = lift(live.map((a) => a.el), rects, laid, spring);
    document.documentElement.setAttribute(OPEN_ATTR, 'open');
    setSlots(laid.map((s, i) => ({ ...s, x: s.x - box.x, y: s.y - box.y, id: live[i].id, label: live[i].label, icon: live[i].icon })));
    // Re-run only when the set of windows changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);

  // Put everything back (also on unmount without an exit, e.g. Desktop mode switched off).
  const putBack = useCallback(
    async (front?: string) => {
      const list = saved.current;
      saved.current = [];
      await settle(list, live.find((a) => a.id === front)?.el ?? null, spring);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveKey],
  );

  useEffect(() => () => resetNow(saved.current), []);

  const leave = useCallback(
    async (pick?: string) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      setLeaving(true);
      // The fly-home animation of a window removed mid-way never settles: never wait on it forever.
      await Promise.race([putBack(pick), new Promise((r) => window.setTimeout(r, 1500))]);
      document.documentElement.removeAttribute(OPEN_ATTR);
      if (pick) onPick(pick);
      else onClose();
    },
    [putBack, onPick, onClose],
  );

  useEffect(() => {
    btns.current[0]?.focus({ preventScroll: true });
  }, [slots.length]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' || matches(e.nativeEvent, SHORTCUTS.missionControl)) {
      e.preventDefault();
      void leave();
      return;
    }
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (e.key in keys && slots.length) {
      e.preventDefault();
      const i = btns.current.findIndex((b) => b === document.activeElement);
      const next = (i + keys[e.key] + slots.length) % slots.length;
      btns.current[next]?.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className="vq-fx-mc"
      data-leaving={leaving ? 'true' : undefined}
      data-testid="mission-control"
      role="dialog"
      aria-modal="true"
      aria-label={t('webDesktopFx.mc.title')}
      onKeyDown={onKey}
    >
      <button type="button" className="vq-fx-mc__veil" aria-label={t('webDesktopFx.mc.close')} onClick={() => void leave()} tabIndex={-1} />
      {slots.length === 0 ? <p className="vq-fx-mc__empty">{t('webDesktopFx.mc.empty')}</p> : null}
      {slots.map((s, i) => (
        <React.Fragment key={s.id}>
          <button
            ref={(b) => {
              btns.current[i] = b;
            }}
            type="button"
            className="vq-fx-mc__hit"
            style={{ left: s.x, top: s.y, width: s.width, height: s.height }}
            aria-label={t('webDesktopFx.mc.pick', { app: s.label })}
            data-testid={`mc-pick-${s.id}`}
            onClick={() => void leave(s.id)}
            onFocus={() => setActive(saved.current, live.find((a) => a.id === s.id)?.el ?? null)}
            onMouseEnter={() => setActive(saved.current, live.find((a) => a.id === s.id)?.el ?? null)}
            onMouseLeave={() => setActive(saved.current, null)}
          />
          <div className="vq-fx-mc__label" style={{ left: s.x, top: s.y + s.height + 10, width: s.width, ['--i' as string]: i }}>
            {s.icon ? <span className="vq-fx-mc__icon">{s.icon}</span> : null}
            <span>{s.label}</span>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

/**
 * Opens Mission Control from the keyboard (F3, Ctrl + ↑) and a three-finger swipe up on touch
 * screens. (Browsers do not report trackpad three-finger swipes, so on a Mac trackpad use the
 * keys or the Dock button.)
 */
export function useMissionControlShortcut(onToggle: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (matches(e, SHORTCUTS.missionControl) || (e.ctrlKey && e.key === 'ArrowUp' && !typing)) {
        e.preventDefault();
        onToggle();
      }
    };
    let startY: number | null = null;
    const avgY = (e: TouchEvent) => Array.from(e.touches).reduce((s, t) => s + t.clientY, 0) / e.touches.length;
    const onStart = (e: TouchEvent) => {
      startY = e.touches.length === 3 ? avgY(e) : null;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null || e.touches.length !== 3) return;
      if (startY - avgY(e) > 60) {
        startY = null;
        onToggle();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
    };
  }, [onToggle, enabled]);
}
