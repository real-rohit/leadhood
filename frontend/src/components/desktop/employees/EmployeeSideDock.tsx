'use client';

import './employees-desktop.css';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Tooltip } from '@mantine/core';
import Link from 'next/link';
import { IconPlus, IconRobot } from '@tabler/icons-react';
import { motion, useMotionValue, useMotionValueEvent, useSpring, useTransform, type MotionValue } from 'motion/react';
import { useT, type AppKey } from '@/i18n/app';
import { useMotionOk } from '@/components/assistant/motion';
import { EMPLOYEE_COLOR_NAMES, EMPLOYEE_ICON_MAP } from '@/components/assistant/employees/EmployeeAvatar';
import type { EmployeeAvatar } from '@/services/ai-employees.service';
import { DOCK_BASE, DOCK_SPRING, magnified } from './springs';
import { useCanSeeEmployees, useEmployeeRoster, type RosterEntry } from './useEmployeeRoster';
import { useHealthLine } from '@/components/assistant/employees/EmployeeHealthNote';
import { EMPLOYEE_OPEN_EVENT, emitDesktop } from './employeesBus';
import { AgentFace, type FaceMood } from '../face/AgentFace';
import { characterOf, type EmployeeCharacter } from '../face/character';

/** Where "+" goes: the existing hire flow (Settings → AI Employees). */
export const HIRE_HREF = '/dashboard/settings/organization/ai-employees';

export const STATUS_KEY = {
  working: 'desktopEmployees.status.working',
  waiting: 'desktopEmployees.status.waiting',
  ready: 'desktopEmployees.status.ready',
  asleep: 'desktopEmployees.status.asleep',
} as const satisfies Record<RosterEntry['status'], AppKey>;

/** Accent colour name of an avatar (a theme colour; unknown → primary). */
export const avatarColor = (avatar: EmployeeAvatar) => ((EMPLOYEE_COLOR_NAMES as readonly string[]).includes(avatar.color) ? avatar.color : 'primary');

/**
 * An AI employee's face for the dock and its desktop: a glossy disc in its colour with its icon,
 * wrapped in a status ring — Working = a turning arc, Waiting = a full amber ring, Ready = a thin
 * green ring, Asleep = no ring and a greyed face. Fills its box, so it scales with magnification.
 */
/** Live status → the face's mood: working = focused, waiting for you = looking at you, asleep = eyes closed. */
export const STATUS_MOOD: Record<RosterEntry['status'], FaceMood> = { working: 'working', waiting: 'listening', ready: 'idle', asleep: 'sleep' };

/**
 * An AI employee's face. With `employee` it is a living face (its own eyes, trait and glow from
 * its character, desktop/face); without, the old icon disc.
 */
export function EmployeeFace({
  avatar,
  status,
  style,
  mono,
  employee,
  mood,
  hue,
}: {
  avatar: EmployeeAvatar;
  status: RosterEntry['status'];
  style?: CSSProperties;
  mono?: string;
  employee?: { id: string; name: string; title?: string | null; job?: string | null; character?: EmployeeCharacter | null };
  /** Overrides the status mood (a win, a problem, thinking while a reply streams). */
  mood?: FaceMood;
  /** Face colour from the roster (unique per employee); default = the character's colour. */
  hue?: string;
}) {
  const Icon = EMPLOYEE_ICON_MAP[avatar.icon as keyof typeof EMPLOYEE_ICON_MAP] ?? IconRobot;
  const c = avatarColor(avatar);
  if (employee) {
    const ch = characterOf(employee);
    const h = hue ?? ch.face.hue;
    return (
      <span
        className={`vq-de-face is-${status}`}
        style={{ ...style, ['--de-face-a' as string]: `var(--mantine-color-${h}-4)`, ['--de-face-b' as string]: `var(--mantine-color-${h}-7)` }}
        aria-hidden
        data-testid="employee-face"
        data-employee={employee.id}
        data-mood={mood ?? STATUS_MOOD[status]}
      >
        <span className="vq-de-face__ring" />
        <span className="vq-de-face__disc vq-de-face__disc--live">
          <AgentFace mood={mood ?? STATUS_MOOD[status]} hue={h} eyes={ch.face.eyes} trait={ch.face.trait} size={64} who={employee.id} />
        </span>
      </span>
    );
  }
  return (
    <span
      className={`vq-de-face is-${status}`}
      style={{ ...style, ['--de-face-a' as string]: `var(--mantine-color-${c}-4)`, ['--de-face-b' as string]: `var(--mantine-color-${c}-7)` }}
      aria-hidden
    >
      <span className="vq-de-face__ring" />
      <span className="vq-de-face__disc" data-mono={mono ? 'true' : undefined}>
        {mono ? <span className="vq-de-face__mono">{mono}</span> : <Icon stroke={1.6} />}
      </span>
    </span>
  );
}

/** Two letters for a face whose icon another employee also uses ("Home Buyer Auditor" → HB, "BuyLead Auditor" → BL). */
export function monogram(name: string): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}

/** Size follows the pointer's distance along the dock: the bottom dock's cosine falloff, vertical. */
function useMagnify(mouseY: MotionValue<number>, ref: React.RefObject<HTMLElement | null>, boost: MotionValue<number>, on: boolean) {
  const target = useTransform([mouseY, boost], ([y, b]: number[]) => {
    if (b) return magnified(0);
    const el = ref.current;
    if (!el || !Number.isFinite(y)) return DOCK_BASE;
    const r = el.getBoundingClientRect();
    return magnified(y - (r.top + r.height / 2));
  });
  const spring = useSpring(target, DOCK_SPRING);
  const resting = useMotionValue(DOCK_BASE);
  return on ? spring : resting;
}

/** Hover / focus card beside a strip item: who it is, what it does, what a click does. */
function DockTip({ title, sub, now, nowTone, hint, children }: { title: string; sub?: string | null; now?: string; nowTone?: string; hint: string; children: React.ReactElement }) {
  return (
    <Tooltip
      position="right"
      offset={14}
      openDelay={120}
      withArrow
      arrowSize={7}
      classNames={{ tooltip: 'vq-de-tip' }}
      label={
        <span className="vq-de-tip__body" data-testid="employee-dock-label">
          <strong>{title}</strong>
          {sub ? <span className="vq-de-tip__sub">{sub}</span> : null}
          {now ? <span className={`vq-de-tip__now is-${nowTone}`}>{now}</span> : null}
          <span className="vq-de-tip__hint">{hint}</span>
        </span>
      }
    >
      {children}
    </Tooltip>
  );
}

function DockFace({ entry, mouseY, onOpen, active, onSize }: { entry: RosterEntry; mouseY: MotionValue<number>; onOpen: (id: string) => void; active: boolean; onSize: (id: string, px: number) => void }) {
  const { t } = useT();
  const ref = useRef<HTMLButtonElement | null>(null);
  const motionOk = useMotionOk();
  const boost = useMotionValue(0);
  const size = useMagnify(mouseY, ref, boost, motionOk);
  const e = entry.employee;
  useMotionValueEvent(size, 'change', (v) => onSize(e.id, v));
  const status = t(STATUS_KEY[entry.status]);
  // Not working (and not just waiting for an OK, which the count already says): say why.
  const why = useHealthLine(entry.health && entry.health.kind !== 'waiting' ? entry.health : null);
  const label = `${e.name}${e.title ? ` · ${e.title}` : ''} · ${status}${entry.holds ? ` · ${t('desktopEmployees.dock.waitingCount', { n: entry.holds })}` : ''}${why ? ` · ${why}` : ''}`;
  const now = `${status}${entry.holds ? ` · ${t('desktopEmployees.dock.waitingCount', { n: entry.holds })}` : ''}${why ? ` · ${why}` : ''}`;
  return (
    <div className="vq-de-dock__slot">
      <DockTip title={e.name} sub={e.title} now={now} nowTone={entry.status} hint={t('desktopEmployees.dock.openHint')}>
      <motion.button
        ref={ref}
        type="button"
        className={`vq-de-dock__btn${active ? ' is-active' : ''}`}
        style={{ width: size, height: size }}
        whileTap={motionOk ? { scale: 0.92 } : undefined}
        onClick={() => {
          emitDesktop(EMPLOYEE_OPEN_EVENT, { employeeId: e.id });
          onOpen(e.id);
        }}
        onFocus={(ev) => {
          if (ev.currentTarget.matches(':focus-visible')) boost.set(1);
        }}
        onBlur={() => boost.set(0)}
        aria-label={label}
        aria-current={active ? 'true' : undefined}
        data-testid={`employee-dock-${e.id}`}
        data-status={entry.status}
        data-health={entry.health?.kind}
      >
        <EmployeeFace avatar={e.avatar} status={entry.status} employee={e} hue={entry.hue} />
        {/* Initials always on: ten faces stay tellable apart without hovering. */}
        <span className="vq-de-tag" style={{ ['--de-tag' as string]: `var(--mantine-color-${entry.hue}-7)` }} aria-hidden>
          {monogram(e.name)}
        </span>
        {active ? <span className="vq-de-dock__open" aria-hidden /> : null}
        {entry.holds ? (
          <span className="vq-de-badge" aria-hidden>
            {entry.holds}
          </span>
        ) : why ? (
          <span className="vq-de-badge is-warn" aria-hidden>
            !
          </span>
        ) : null}
      </motion.button>
      </DockTip>
    </div>
  );
}

/**
 * Vertical glass dock of AI employees on the desktop's left (or right) edge — the bottom dock
 * turned on its side: same glass, same magnification spring and cosine falloff, icons sit on a fixed
 * baseline at the screen edge and grow away from it. Status rings, a red badge with the holds
 * waiting for the owner, initials under every face, a name / job / status card beside the hovered face, an open-space dot on the edge.
 * Only owner / admin / super admin see it (the same people as Settings → AI Employees).
 */
export function EmployeeSideDock({ onOpen, side = 'left', activeId = null }: { onOpen: (id: string) => void; side?: 'left' | 'right'; activeId?: string | null }) {
  const { t } = useT();
  const allowed = useCanSeeEmployees();
  const { entries } = useEmployeeRoster(allowed);
  const mouseY = useMotionValue(Number.POSITIVE_INFINITY);
  const motionOk = useMotionOk();
  const plusRef = useRef<HTMLAnchorElement | null>(null);
  const plusBoost = useMotionValue(0);
  const plusSize = useMagnify(mouseY, plusRef, plusBoost, motionOk);
  // The glass slab grows with the biggest icon (8 px each side), like the bottom dock's slab.
  const sizes = useRef(new Map<string, number>());
  const slab = useMotionValue(`${DOCK_BASE + 16}px`);
  const onSize = useCallback(
    (id: string, px: number) => {
      sizes.current.set(id, px);
      slab.set(`${Math.max(DOCK_BASE, ...sizes.current.values()) + 16}px`);
    },
    [slab],
  );
  useMotionValueEvent(plusSize, 'change', (v) => onSize('__plus', v));
  // Ten employees make a ~615 px strip: on a short laptop screen (552–680 px) it ran off the top and
  // under the tray. The strip scales down to fit the space above the dock (measured at rest, never
  // while the pointer magnifies it, so it does not jitter).
  const navRef = useRef<HTMLElement | null>(null);
  const hovering = useRef(false);
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      if (hovering.current) return;
      const zone = Number.parseFloat(getComputedStyle(nav).getPropertyValue('--desk-dock-zone')) || 88;
      const avail = window.innerHeight - zone - 16;
      const natural = nav.offsetHeight;
      if (natural > 0) setFit(Math.min(1, Math.max(0.55, avail / natural)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [allowed, entries.length]);
  if (!allowed) return null;
  return (
    <motion.nav
      ref={navRef}
      style={{ ['--de-slab' as string]: slab, ['--de-fit' as string]: fit }}
      className={`vq-de-dock is-${side}`}
      aria-label={t('desktopEmployees.dock.label')}
      onMouseMove={(ev) => {
        hovering.current = true;
        mouseY.set(ev.clientY);
      }}
      onMouseLeave={() => {
        hovering.current = false;
        mouseY.set(Number.POSITIVE_INFINITY);
      }}
      data-testid="employee-side-dock"
    >
      <span className="vq-de-dock__glass vq-glass" aria-hidden />
      {entries.map((entry) => (
        <DockFace key={entry.employee.id} entry={entry} mouseY={mouseY} onOpen={onOpen} active={activeId === entry.employee.id} onSize={onSize} />
      ))}
      <span className="vq-de-dock__sep" aria-hidden />
      <div className="vq-de-dock__slot">
        <DockTip title={t('desktopEmployees.dock.hire')} hint={t('desktopEmployees.dock.hireHint')}>
          <motion.span style={{ width: plusSize, height: plusSize }} className="vq-de-dock__plus-wrap">
            <Link ref={plusRef} href={HIRE_HREF} className="vq-de-dock__plus" aria-label={t('desktopEmployees.dock.hire')} data-testid="employee-dock-hire">
              <IconPlus stroke={2} />
            </Link>
          </motion.span>
        </DockTip>
      </div>
    </motion.nav>
  );
}
