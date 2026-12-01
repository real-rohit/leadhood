'use client';

import './employees-desktop.css';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconLayoutDashboard } from '@tabler/icons-react';
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent } from 'motion/react';
import { useT } from '@/i18n/app';
import { useMotionOk } from '@/components/assistant/motion';
import { motion as tokens } from '@/theme/tokens.generated';
import { EmployeeDesktop, accentStyle } from './EmployeeDesktop';
import { EmployeeFace } from './EmployeeSideDock';
import { INSTANT, SPACE_SPRING, rubberBand } from './springs';
import { SPACE_EVENT, emitDesktop } from './employeesBus';
import { useCanSeeEmployees, useEmployeeRoster } from './useEmployeeRoster';

/** Part of the screen width a swipe must travel to move to the next desktop. */
const COMMIT_SHARE = 0.18;
/** How far (px) the strip can be pulled past the first / last desktop. */
const EDGE_GIVE = 140;
/** A swipe ends when no wheel event came for this long (ms); the trackpad's momentum tail after is ignored. */
const WHEEL_END_MS = 140;
const MOMENTUM_REST_MS = 450;
/** How long (ms) the Spaces indicator stays after a move. */
const HUD_MS = 1300;

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

/** True when a scrollable element under the pointer can still scroll sideways (then the wheel is its). */
function canScrollX(target: EventTarget | null, dx: number, root: HTMLElement | null) {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== root) {
    const cs = getComputedStyle(el);
    if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth) {
      if ((dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) || (dx < 0 && el.scrollLeft > 0)) return true;
    }
    el = el.parentElement;
  }
  return false;
}

/** A dashboard desk in the strip (desks/): it sits between the main desktop and the employees. */
export interface SpaceDesk {
  /** Space id (desk:<id>), what employeeId / onChange carry for it. */
  spaceId: string;
  name: string;
  render: (active: boolean) => ReactNode;
}

/**
 * macOS Spaces for the Desktop OS: the main desktop first, then one desktop per AI employee, side
 * by side. The strip follows a two-finger trackpad swipe or a touch drag 1:1, rubber-bands past the
 * first and last desktop, and on release springs to the nearest one (or the next one if the swipe
 * went far enough). Ctrl+← / Ctrl+→ move too (at an edge it bumps). While moving, a Spaces
 * indicator shows every desktop at the top, like Mission Control's bar; page dots stay bottom-right.
 *
 * Controlled: `employeeId` = the space on screen (null = main; an employee id, or a desk's
 * `desk:<id>`); `onChange` asks to move. Dashboard desks (`desks`) come right after the main desktop.
 */
export function EmployeeSpaces({
  main,
  employeeId,
  onChange,
  desks = [],
}: {
  main: ReactNode;
  employeeId: string | null;
  onChange: (employeeId: string | null) => void;
  /** Dashboard desks this member sees, swiped to like the employees' desktops. */
  desks?: SpaceDesk[];
}) {
  const { t } = useT();
  const allowed = useCanSeeEmployees();
  const { entries } = useEmployeeRoster(allowed);
  const motionOk = useMotionOk();
  const idKey = allowed ? entries.map((e) => e.employee.id).join('|') : '';
  const deskKey = desks.map((d) => d.spaceId).join('|');
  const ids = useMemo<Array<string | null>>(() => [null, ...(deskKey ? deskKey.split('|') : []), ...(idKey ? idKey.split('|') : [])], [deskKey, idKey]);
  const deskOf = (id: string | null) => (id ? desks.find((d) => d.spaceId === id) : undefined);
  const index = Math.max(0, ids.indexOf(employeeId));
  const last = ids.length - 1;

  const rootRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef(0);
  const x = useMotionValue(0);
  const drag = useRef({ dx: 0, active: false, endTimer: 0, restUntil: 0 });
  const [hud, setHud] = useState(false);
  const hudTimer = useRef(0);
  /** Height of the switcher strip: the desktops move down by it + 16 px while it shows (critique #37). */
  const [hudH, setHudH] = useState(0);
  const hudRef = useCallback((el: HTMLDivElement | null) => {
    if (el) setHudH(el.offsetTop + el.offsetHeight);
  }, []);
  /** True while the pages slide: each page then casts a soft shadow from its leading edge. */
  const [moving, setMoving] = useState(false);
  const movingTimer = useRef(0);
  useMotionValueEvent(x, 'change', () => {
    setMoving(true);
    window.clearTimeout(movingTimer.current);
    movingTimer.current = window.setTimeout(() => setMoving(false), 120);
  });
  useEffect(() => () => window.clearTimeout(movingTimer.current), []);

  const flashHud = useCallback(() => {
    if (ids.length < 2) return;
    setHud(true);
    window.clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => setHud(false), HUD_MS);
  }, [ids.length]);

  const settle = useCallback(
    (to: number) => {
      const target = -to * widthRef.current;
      if (motionOk) animate(x, target, SPACE_SPRING);
      else animate(x, target, INSTANT);
    },
    [motionOk, x],
  );

  // Width + position on mount and resize.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      widthRef.current = el.clientWidth;
      if (!drag.current.active) x.set(-index * widthRef.current);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // index is handled by the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x]);

  // Slide to the desktop on screen whenever it changes.
  // The switcher strip shows only when the desk really changes, not on the first paint or when the
  // roster loads (that re-creates flashHud and used to flash the strip on every page load).
  const shownSpace = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    settle(index);
    emitDesktop(SPACE_EVENT, { spaceId: employeeId ?? 'main' });
    const prev = shownSpace.current;
    shownSpace.current = employeeId ?? null;
    if (prev !== undefined && prev !== (employeeId ?? null)) flashHud();
  }, [index, employeeId, settle, flashHud]);

  useEffect(() => () => window.clearTimeout(hudTimer.current), []);

  /** Where the strip sits for a pull of `dx` px from the current desktop (rubber band at the ends). */
  const place = useCallback(
    (dx: number) => {
      const W = widthRef.current;
      const atStart = index === 0 && dx > 0;
      const atEnd = index === last && dx < 0;
      const shown = atStart || atEnd ? rubberBand(dx, EDGE_GIVE) : Math.max(-W, Math.min(W, dx));
      x.set(-index * W + shown);
    },
    [index, last, x],
  );

  const finish = useCallback(() => {
    const d = drag.current;
    const W = widthRef.current || 1;
    d.active = false;
    const dir = d.dx <= -W * COMMIT_SHARE ? 1 : d.dx >= W * COMMIT_SHARE ? -1 : 0;
    d.dx = 0;
    const next = Math.min(last, Math.max(0, index + dir));
    if (next !== index) onChange(ids[next]);
    else settle(index);
  }, [index, last, ids, onChange, settle]);

  const go = (delta: number) => {
    const next = index + delta;
    if (next < 0 || next > last) {
      // Bump at the edge: a short rubber-band pull and back.
      if (!motionOk) return;
      x.set(-index * widthRef.current + rubberBand(-delta * 60, EDGE_GIVE));
      settle(index);
      flashHud();
      return;
    }
    onChange(ids[next]);
  };
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

  // Ctrl+← / Ctrl+→ (not while typing: there Ctrl+arrow moves by word).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey || isEditable(e.target)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goRef.current(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goRef.current(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Two-finger trackpad swipe = horizontal wheel travel; the strip follows it.
  const onWheel = (e: React.WheelEvent) => {
    if (ids.length < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const d = drag.current;
    if (!d.active && (Date.now() < d.restUntil || canScrollX(e.target, e.deltaX, rootRef.current))) return;
    d.active = true;
    d.dx -= e.deltaX;
    place(d.dx);
    setHud(true);
    window.clearTimeout(hudTimer.current);
    window.clearTimeout(d.endTimer);
    d.endTimer = window.setTimeout(() => {
      d.restUntil = Date.now() + MOMENTUM_REST_MS;
      finish();
      flashHud();
    }, WHEEL_END_MS);
  };

  // Touch: follow the finger, decide on release.
  const touch = useRef<{ x: number; y: number; locked: boolean | null } | null>(null);

  // The Spaces dots belong to the dock: a small segment at its right end, on its centre line
  // (the shell's #vq-dock-aside); the bottom-right corner only where there is no dock.
  const [aside, setAside] = useState<HTMLElement | null>(null);
  useEffect(() => setAside(document.getElementById('vq-dock-aside')), []);
  const dockAside = (node: ReactNode) => (aside ? createPortal(node, aside) : node);

  return (
    <div
      ref={rootRef}
      className="vq-de-spaces"
      data-moving={moving ? 'true' : undefined}
      data-hud={hud ? 'true' : undefined}
      style={{ ['--de-hud-push' as string]: hud && hudH ? `${hudH + 16}px` : '0px' }}
      onWheel={onWheel}
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, locked: null })}
      onTouchMove={(e) => {
        const s = touch.current;
        if (!s || ids.length < 2) return;
        const dx = e.touches[0].clientX - s.x;
        const dy = e.touches[0].clientY - s.y;
        if (s.locked === null && Math.hypot(dx, dy) > 8) s.locked = Math.abs(dx) > Math.abs(dy) * 1.5;
        if (!s.locked) return;
        drag.current.active = true;
        drag.current.dx = dx;
        place(dx);
      }}
      onTouchEnd={() => {
        const s = touch.current;
        touch.current = null;
        if (s?.locked) finish();
      }}
      data-testid="employee-spaces"
    >
      <motion.div className="vq-de-spaces__strip" style={{ x }}>
        {ids.map((id, i) => (
          <div key={id ?? 'main'} className="vq-de-spaces__space" aria-hidden={i !== index} inert={i !== index ? true : undefined}>
            {id === null ? main : Math.abs(i - index) > 1 ? null : deskOf(id) ? deskOf(id)!.render(i === index) : <EmployeeDesktop employeeId={id} active={i === index} onBack={() => onChange(null)} />}
          </div>
        ))}
      </motion.div>

      <AnimatePresence>
        {hud ? (
          <motion.div
            key="hud"
            ref={hudRef}
            className="vq-de-spaces__hud"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: motionOk ? tokens.duration.effects / 1000 : 0 }}
            data-testid="spaces-hud"
          >
            {ids.map((id, i) => {
              const entry = id ? entries.find((e) => e.employee.id === id) : null;
              const name = entry ? entry.employee.name : deskOf(id)?.name ?? t('desktopEmployees.spaces.main');
              return (
                <button
                  key={id ?? 'main'}
                  type="button"
                  tabIndex={-1}
                  className={i === index ? 'vq-de-spaces__tile is-on' : 'vq-de-spaces__tile'}
                  style={entry ? accentStyle(entry.employee.avatar.color) : undefined}
                  onClick={() => onChange(id)}
                >
                  <span className="vq-de-spaces__thumb">{entry ? <EmployeeFace avatar={entry.employee.avatar} status={entry.status} employee={entry.employee} hue={entry.hue} style={{ width: 26, height: 26 }} /> : deskOf(id) ? <IconLayoutDashboard size={18} aria-hidden /> : null}</span>
                  <span className="vq-de-spaces__name">{name}</span>
                </button>
              );
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>

      {ids.length > 1 ? (dockAside(
        <nav className="vq-de-spaces__dots" data-docked={aside ? 'true' : undefined} aria-label={t('desktopEmployees.spaces.label')}>
          {ids.map((id, i) => {
            const entry = id ? entries.find((e) => e.employee.id === id) : null;
            const name = entry ? entry.employee.name : deskOf(id)?.name ?? t('desktopEmployees.spaces.main');
            return (
              <button
                key={id ?? 'main'}
                type="button"
                className={i === index ? 'vq-de-spaces__dot is-on' : 'vq-de-spaces__dot'}
                aria-label={t('desktopEmployees.spaces.go', { name })}
                aria-current={i === index ? 'true' : undefined}
                title={name}
                onClick={() => onChange(id)}
              />
            );
          })}
        </nav>,
      )) : null}
    </div>
  );
}
