'use client';

/**
 * The dock: always visible, macOS-style magnification, drag to reorder, drag up and out to
 * remove ("poof"), right-click for Open / Keep in Dock / Remove. The Agent (first) and Settings
 * (last) can never be removed; neither can the Launchpad button.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useSpring,
  useTransform,
  type MotionValue,
} from 'motion/react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  type CollisionDetection,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { desktopMotion } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { AppIcon } from './AppIcon';
import { DockAgentPopover } from './agent/DockAgentPopover';
import { DesktopMenu, type MenuAt } from './DesktopMenu';
import { useLiquidLens } from './glass/liquidLens';
import { useDesktopStore } from './desktopStore';
import { usePrefsStore } from './prefs/sync';
import type { AppItem } from './useAppRegistry';
import { AppArt } from './icons';
import { SHORTCUTS, Shortcut, type Key } from './shortcuts';
import { DashboardStack } from './DashboardStack';

const DK = desktopMotion.dock;
const NO_BADGES: Record<string, number> = {};
const S = desktopMotion.spring;
const D = desktopMotion.duration;
export const APP_DRAG_TYPE = 'application/x-vq-app';

/** The slot under the pointer wins (what a dock feels like); else the nearest one. */
const dockCollision: CollisionDetection = (args) => {
  const hit = pointerWithin(args);
  return hit.length ? hit : closestCenter(args);
};

/** True after a key press, false after a pointer press: only keyboard focus shows the tooltip
 * (a click or the AI cursor focusing a dock button must not leave a tooltip behind). */
let keyboardNav = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (keyboardNav = true), true);
  window.addEventListener('pointerdown', () => (keyboardNav = false), true);
}

/** The desktop's own agent input when it is on screen (no app window over it, on the main desk). */
function heroAgentInput(): HTMLInputElement | null {
  const win = document.querySelector<HTMLElement>('[data-testid="app-window"]');
  if (win && win.dataset.minimized !== 'true') return null;
  const input = document.querySelector<HTMLInputElement>('.vq-agent2 [data-testid="agent-input"]');
  if (!input) return null;
  const r = input.getBoundingClientRect();
  return r.width > 0 && r.left >= 0 && r.right <= window.innerWidth ? input : null;
}

type IconProps = {
  id: string;
  label: string;
  mouseX: MotionValue<number>;
  icon: React.ReactNode;
  tone?: AppItem['tone'];
  kind?: 'agent' | 'launchpad';
  active?: boolean;
  badge?: number | null;
  /** Agent, Launchpad and Settings: never dragged out. */
  fixed?: boolean;
  focusable: boolean;
  onActivate: (el: HTMLElement) => void;
  onMenu?: (at: MenuAt) => void;
  onHoverChange?: (hover: boolean) => void;
  onFixedDrag?: () => void;
  showTip?: boolean;
  /** Keyboard shortcut shown in the hover tip (shortcuts.tsx). */
  shortcut?: Key[];
  sortable?: {
    setNodeRef: (el: HTMLElement | null) => void;
    style: React.CSSProperties;
    attributes: Record<string, unknown>;
    listeners: Record<string, unknown> | undefined;
    dragging: boolean;
  };
  children?: React.ReactNode;
};

function DockIcon(props: IconProps) {
  const { id, label, mouseX, icon, tone, kind, active, badge, fixed, focusable, onActivate, onMenu, onHoverChange, onFixedDrag, sortable, children } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState(false);
  const [focusRing, setFocusRing] = useState(false);
  const [shake, setShake] = useState(0);
  const bouncing = useDesktopStore((s) => s.bouncing === id);
  const press = useRef<{ x: number; y: number; shook: boolean } | null>(null);

  const distance = useTransform(mouseX, (v) => {
    const b = ref.current?.getBoundingClientRect();
    if (!b || !Number.isFinite(v)) return Infinity;
    return v - b.left - b.width / 2;
  });
  // Keyboard focus magnifies the icon too.
  const boost = useMotionValue(0);
  const target = useTransform([distance, boost], ([d, b]: number[]) => {
    if (b) return DK.iconMax;
    if (!Number.isFinite(d)) return DK.iconBase;
    const k = Math.max(0, 1 - Math.abs(d) / DK.influence);
    // Cosine falloff: the icon under the pointer is biggest, neighbours ease down.
    return DK.iconBase + (DK.iconMax - DK.iconBase) * (0.5 - 0.5 * Math.cos(Math.PI * k));
  });
  const size = useSpring(target, S.magnify);
  const scale = useTransform(size, (s) => s / DK.iconMax);
  // Magnifying moves the icons sideways, so the one under a still pointer can slide off it: the
  // tooltip follows the icon nearest the pointer instead of the slot's own box (no flicker).
  const near = (d: number) => {
    const b = ref.current?.getBoundingClientRect();
    return Number.isFinite(d) && Math.abs(d) <= (b ? b.width / 2 : DK.iconBase / 2) + 10;
  };
  useMotionValueEvent(distance, 'change', (d) => {
    if (hover && !near(d)) {
      setHover(false);
      onHoverChange?.(false);
    }
  });

  return (
    <div
      ref={sortable?.setNodeRef}
      className="vq-dock__slot"
      data-dock-app={id}
      style={{ ...sortable?.style, opacity: sortable?.dragging ? 0 : 1 }}
      onMouseEnter={(e) => {
        // Only a real pointer shows the tooltip (the AI cursor's synthetic events never leave)
        if (!e.nativeEvent.isTrusted) return;
        setHover(true);
        onHoverChange?.(true);
      }}
      onMouseLeave={() => {
        // Still the nearest icon (the dock is re-flowing under the pointer): keep the tooltip.
        if (near(distance.get())) return;
        setHover(false);
        onHoverChange?.(false);
      }}
    >
      <AnimatePresence>
        {(hover || focusRing) && props.showTip !== false && !sortable?.dragging ? (
          <motion.span
            key="tip"
            className="vq-tip"
            initial={{ opacity: 0, y: 4, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, x: '-50%' }}
            transition={{ duration: D.reducedFade / 1000 }}
          >
            {label}
            {props.shortcut ? <Shortcut keys={props.shortcut} className="vq-tip__kbd" /> : null}
          </motion.span>
        ) : null}
      </AnimatePresence>
      {children}
      <motion.button
        ref={ref}
        type="button"
        className="vq-dock__btn"
        aria-label={label}
        tabIndex={focusable ? 0 : -1}
        whileTap={{ scale: 0.9 }}
        animate={bouncing ? { y: [0, -18, 0, -7, 0] } : { y: 0 }}
        transition={bouncing ? { duration: D.launchBounce / 1000, times: [0, 0.32, 0.62, 0.8, 1], ease: 'easeOut' } : { type: 'spring', ...S.press }}
        onAnimationComplete={() => bouncing && useDesktopStore.getState().bounce(null)}
        onFocus={(e) => {
          const on = keyboardNav && e.currentTarget.matches(':focus-visible');
          setFocusRing(on);
          boost.set(on ? 1 : 0);
        }}
        onBlur={() => {
          setFocusRing(false);
          boost.set(0);
        }}
        onClick={(e) => onActivate(e.currentTarget)}
        onContextMenu={(e) => {
          if (!onMenu) return;
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          onMenu({ x: r.left + r.width / 2, y: r.top - 6 });
        }}
        onPointerDown={(e) => {
          press.current = { x: e.clientX, y: e.clientY, shook: false };
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!fixed || !p || p.shook || e.buttons !== 1) return;
          if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) {
            p.shook = true;
            setShake((n) => n + 1);
            onFixedDrag?.();
          }
        }}
        onPointerUp={() => {
          press.current = null;
        }}
        {...(sortable?.attributes ?? {})}
        {...(sortable?.listeners ?? {})}
      >
        {/* The slot grows (so neighbours make room) but the tile itself is drawn once at full
            size and only scaled: its SVG mask and blurred shadow never repaint while magnifying. */}
        <motion.span style={{ width: size, height: size, display: 'block', position: 'relative' }}>
          <motion.span className="vq-dock__art" style={{ width: DK.iconMax, height: DK.iconMax, x: '-50%', scale }}>
            <AppIcon key={shake} tone={tone} kind={kind} size="100%" shake={shake > 0}>
              {icon}
            </AppIcon>
          </motion.span>
        </motion.span>
        {badge ? <span className="vq-dock__badge">{badge > 99 ? '99+' : badge}</span> : null}
      </motion.button>
      {active ? <span className="vq-dock__dot" /> : null}
    </div>
  );
}

function SortableDockIcon(props: Omit<IconProps, 'sortable'>) {
  const s = useSortable({ id: props.id });
  return (
    <DockIcon
      {...props}
      sortable={{
        setNodeRef: s.setNodeRef,
        style: { transform: CSS.Translate.toString(s.transform), transition: s.transition },
        attributes: s.attributes as unknown as Record<string, unknown>,
        listeners: s.listeners as unknown as Record<string, unknown> | undefined,
        dragging: s.isDragging,
      }}
    />
  );
}

export type DockProps = {
  apps: AppItem[];
  settingsApp: AppItem;
  agentApp: AppItem | null;
  badges: Record<string, number>;
  activeAppId: string | null;
  /** The app whose window is open (or minimised): shown in the dock while it runs, even when not kept there. */
  runningApp?: AppItem | null;
  onOpen: (app: AppItem, el: HTMLElement | null) => void;
  /** Mission Control (window-fx): shows every open window. */
  onMissionControl?: () => void;
  missionOpen?: boolean;
  /** Every custom dashboard the member can see (the dashboards stack); empty = no stack. */
  dashboards?: AppItem[];
};

export function Dock({ apps, settingsApp, badges, activeAppId, runningApp, onOpen, onMissionControl, missionOpen, dashboards = [] }: DockProps) {
  const { t } = useT();
  const mouseX = useMotionValue(Infinity);
  // Member's dock choices (Customize desktop): a side dock stacks its icons and does not magnify.
  const side = usePrefsStore((s) => (s.effective.dock?.position ?? 'bottom') !== 'bottom');
  const magnify = usePrefsStore((s) => s.effective.dock?.magnify !== false) && !side;
  const showBadges = usePrefsStore((s) => s.effective.notifications?.badges !== false);
  const badgeMap = showBadges ? badges : NO_BADGES;
  const pins = useDesktopStore((s) => s.pins);
  const setPins = useDesktopStore((s) => s.setPins);
  const unpin = useDesktopStore((s) => s.unpin);
  const pin = useDesktopStore((s) => s.pin);
  const chatOpen = useDesktopStore((s) => s.dockChatOpen);
  const setChat = useDesktopStore((s) => s.setDockChat);
  const launchpadOpen = useDesktopStore((s) => s.launchpadOpen);
  const setLaunchpad = useDesktopStore((s) => s.setLaunchpad);
  const dockRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Too many apps for the line (a laptop screen): the dock scales down to fit, centred, like macOS.
  // Measured at rest only (magnifying widens it on purpose).
  const [fit, setFit] = useState<{ s: number; x: number } | null>(null);
  const fitRef = useRef(fit);
  useEffect(() => {
    fitRef.current = fit;
  }, [fit]);
  useEffect(() => {
    const wrap = wrapRef.current;
    const dock = dockRef.current;
    if (!wrap || !dock || side || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (Number.isFinite(mouseX.get())) return;
      const cur = fitRef.current?.s ?? 1;
      const natural = dock.getBoundingClientRect().width / cur;
      if (!natural) return;
      if (natural <= wrap.clientWidth - 16) {
        if (fitRef.current) setFit(null);
        return;
      }
      // The frame is kept symmetric for the centre line; a dock that does not fit in it takes the
      // whole line from the tray to the right edge instead (so it shrinks as little as possible).
      const line = (wrap.offsetParent as HTMLElement | null)?.clientWidth ?? window.innerWidth;
      const room = line - wrap.offsetLeft - 16;
      const s = Math.min(1, Math.max(0.6, room / natural));
      const x = room / 2 - (dock.offsetLeft + dock.offsetWidth / 2);
      if (!fitRef.current || Math.abs(fitRef.current.s - s) > 0.005 || Math.abs(fitRef.current.x - x) > 0.5) setFit({ s, x });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    ro.observe(dock);
    measure();
    return () => ro.disconnect();
  }, [side, mouseX]);
  useLiquidLens('dock', dockRef);
  const [dragId, setDragId] = useState<string | null>(null);
  const [willRemove, setWillRemove] = useState(false);
  const [poofs, setPoofs] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [menu, setMenu] = useState<{ appId: string; at: MenuAt } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [dropHover, setDropHover] = useState(false);
  const [focusIdx, setFocusIdx] = useState(0);
  const [stackOpen, setStackOpen] = useState(false);
  const allDashboards = apps.find((a) => a.id === 'custom-dashboards') ?? null;
  const hasStack = dashboards.length > 0;
  const hoverTimer = useRef<number | null>(null);
  const chatPinned = useRef(false);

  const byId = new Map(apps.map((a) => [a.id, a]));
  const pinned = pins.map((id) => byId.get(id)).filter((a): a is AppItem => Boolean(a) && a!.id !== 'settings' && a!.id !== 'agent');

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const pointerOf = (e: DragMoveEvent | DragEndEvent) => {
    const a = e.activatorEvent as PointerEvent;
    return { x: (a?.clientX ?? 0) + e.delta.x, y: (a?.clientY ?? 0) + e.delta.y };
  };
  const aboveDock = (y: number) => {
    const top = dockRef.current?.getBoundingClientRect().top ?? window.innerHeight;
    return y < top - DK.removeDistance;
  };

  const flashHint = (text: string) => {
    setHint(text);
    window.setTimeout(() => setHint((h) => (h === text ? null : h)), 1800);
  };

  const poofAt = (x: number, y: number) => {
    const id = Date.now();
    setPoofs((p) => [...p, { id, x, y }]);
  };

  const onDragStart = (e: DragStartEvent) => {
    // Magnification freezes while dragging (onMouseMove is ignored), so the measured slots stay true.
    setDragId(String(e.active.id));
    setChat(false);
  };
  const onDragMove = (e: DragMoveEvent) => setWillRemove(aboveDock(pointerOf(e).y));
  const onDragEnd = (e: DragEndEvent) => {
    const id = String(e.active.id);
    const p = pointerOf(e);
    if (aboveDock(p.y)) {
      unpin(id);
      poofAt(p.x, p.y);
    } else if (e.over && e.over.id !== e.active.id) {
      const from = pins.indexOf(id);
      const to = pins.indexOf(String(e.over.id));
      if (from >= 0 && to >= 0) setPins(arrayMove(pins, from, to));
    }
    setDragId(null);
    setWillRemove(false);
    mouseX.set(p.x);
  };

  // Hovering the Agent opens its chat; leaving closes it unless it was clicked open.
  const agentHover = (on: boolean) => {
    if (on && heroAgentInput()) return;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(
      () => {
        if (on) setChat(true);
        else if (!chatPinned.current) setChat(false);
      },
      on ? 220 : 380,
    );
  };
  useEffect(() => {
    if (!chatOpen) chatPinned.current = false;
  }, [chatOpen]);
  // The chat opens above the Agent icon, outside the dock (a blur inside a blur would not blur).
  useEffect(() => {
    if (!chatOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setChat(false);
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element)?.closest?.('[data-dock-app="agent"], .vq-pop')) setChat(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [chatOpen, setChat]);

  const fixedDragHint = (app: string) =>
    flashHint(app === 'settings' ? t('webDesktop.dock.settingsStays') : t('webDesktop.dock.alwaysStays', { app: app === 'agent' ? t('webDesktop.dock.agent') : t('webDesktop.dock.launchpad') }));

  // Roving tabindex: one stop in the tab order, arrows move along the dock.
  const transient = runningApp && runningApp.id !== 'settings' && runningApp.id !== 'agent' && !pinned.some((a) => a.id === runningApp.id) ? runningApp : null;
  const order = ['agent', ...pinned.map((a) => a.id), ...(transient ? [transient.id] : []), ...(hasStack ? ['dashboards-stack'] : []), 'launchpad', ...(onMissionControl ? ['mission'] : []), 'settings'];
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    const buttons = Array.from(dockRef.current?.querySelectorAll<HTMLButtonElement>('.vq-dock__btn') ?? []);
    const cur = buttons.findIndex((b) => b === document.activeElement);
    if (cur < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (cur + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    setFocusIdx(next);
    buttons[next]?.focus();
  };

  const menuApp = menu ? (menu.appId === 'settings' ? settingsApp : byId.get(menu.appId)) : null;
  const menuPinned = !!menuApp && pins.includes(menuApp.id);
  const dragApp = dragId ? byId.get(dragId) : null;

  return (
    <div className="vq-dock-wrap" ref={wrapRef}>
      {/* Auto-hide (Customize desktop): pointing at the screen edge brings the dock back. */}
      <div className="vq-dock-hotzone" aria-hidden />
      <div
        ref={dockRef}
        className="vq-dock vq-glass"
        style={fit ? { scale: String(fit.s), translate: `${fit.x}px 0` } : undefined}
        data-fit={fit ? 'true' : undefined}
        data-menu-open={menu ? 'true' : undefined}
        role="toolbar"
        aria-label={t('webDesktop.dock.label')}
        data-drop={dropHover ? 'true' : undefined}
        data-side={side ? 'true' : undefined}
        onMouseMove={(e) => !dragId && magnify && mouseX.set(e.clientX)}
        onMouseLeave={() => mouseX.set(Infinity)}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(APP_DRAG_TYPE)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDropHover(true);
        }}
        onDragLeave={() => setDropHover(false)}
        onDrop={(e) => {
          const id = e.dataTransfer.getData(APP_DRAG_TYPE);
          setDropHover(false);
          if (id) {
            e.preventDefault();
            pin(id);
          }
        }}
      >
        <AnimatePresence>{hint ? <motion.span key={hint} className="vq-dock-hint" initial={{ opacity: 0, y: 6, x: '-50%' }} animate={{ opacity: 1, y: 0, x: '-50%' }} exit={{ opacity: 0, x: '-50%' }}>{hint}</motion.span> : null}</AnimatePresence>

        <DockIcon
          id="agent"
          label={t('webDesktop.dock.agent')}
          mouseX={mouseX}
          kind="agent"
          icon={<AppArt id="agent" />}
          fixed
          focusable={order[focusIdx] === 'agent'}
          showTip={!chatOpen}
          onActivate={() => {
            // On the bare desktop the agent is already on screen: focus it, no second agent on top
            // (critique r2 #15). Over an app window the dock's chat opens as before.
            const hero = heroAgentInput();
            if (hero) {
              // A plain focus was invisible (owner: "AI Agent does nothing"): bring the agent's
              // input into view, light it up for a moment and say where to type.
              setChat(false);
              hero.scrollIntoView({ block: 'center', behavior: 'smooth' });
              hero.focus({ preventScroll: true });
              const box = hero.closest<HTMLElement>('.vq-agent2__compose') ?? hero;
              box.dataset.summoned = 'false';
              void box.offsetWidth; // restart the glow on a second click
              box.dataset.summoned = 'true';
              window.setTimeout(() => box.dataset.summoned === 'true' && delete box.dataset.summoned, 1600);
              flashHint(t('webDesktop.dock.agentHere'));
              return;
            }
            chatPinned.current = !chatOpen || !chatPinned.current;
            setChat(chatPinned.current);
          }}
          onHoverChange={agentHover}
          onFixedDrag={() => fixedDragHint('agent')}
        >
        </DockIcon>

        <span className="vq-dock__sep" aria-hidden />

        <DndContext sensors={sensors} collisionDetection={dockCollision} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
          <SortableContext items={pinned.map((a) => a.id)} strategy={side ? verticalListSortingStrategy : horizontalListSortingStrategy}>
            {pinned.map((app) => (
              <SortableDockIcon
                key={app.id}
                id={app.id}
                label={app.label}
                tone={app.tone}
                mouseX={mouseX}
                icon={app.renderIcon(40)}
                active={activeAppId === app.id}
                badge={badgeMap[app.id] ?? null}
                focusable={order[focusIdx] === app.id}
                onActivate={(el) => onOpen(app, el)}
                onMenu={(at) => setMenu({ appId: app.id, at })}
              />
            ))}
          </SortableContext>
          <DragOverlay dropAnimation={willRemove ? null : undefined}>
            {dragApp ? (
              <motion.div animate={{ opacity: willRemove ? 0.55 : 1, scale: willRemove ? 0.9 : 1 }} style={{ position: 'relative' }}>
                {willRemove ? <span className="vq-dock-hint">{t('webDesktop.dock.remove')}</span> : null}
                <AppIcon tone={dragApp.tone} size={DK.iconBase}>
                  {dragApp.renderIcon(40)}
                </AppIcon>
              </motion.div>
            ) : null}
          </DragOverlay>
        </DndContext>

        <AnimatePresence initial={false}>
          {transient ? (
            <motion.div
              key={transient.id}
              style={{ display: 'flex', height: '100%' }}
              initial={{ opacity: 0, width: 0 }}
              animate={{ opacity: 1, width: 'auto' }}
              exit={{ opacity: 0, width: 0 }}
              transition={{ type: 'spring', ...S.snappy }}
            >
              <DockIcon
                id={transient.id}
                label={transient.label}
                tone={transient.tone}
                mouseX={mouseX}
                icon={transient.renderIcon(40)}
                active
                badge={badgeMap[transient.id] ?? null}
                focusable={order[focusIdx] === transient.id}
                onActivate={(el) => onOpen(transient, el)}
                onMenu={(at) => setMenu({ appId: transient.id, at })}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>

        <span className="vq-dock__sep" aria-hidden />

        {hasStack ? (
          <DockIcon
            id="dashboards-stack"
            label={t('webDesktop.stack.title')}
            mouseX={mouseX}
            tone="primary"
            icon={<AppArt id="custom-dashboards" />}
            fixed
            active={stackOpen}
            focusable={order[focusIdx] === 'dashboards-stack'}
            onActivate={() => setStackOpen((v) => !v)}
          />
        ) : null}
        <DockIcon
          id="launchpad"
          label={t('webDesktop.dock.launchpad')}
          shortcut={SHORTCUTS.launchpad}
          mouseX={mouseX}
          kind="launchpad"
          icon={<AppArt id="launchpad" />}
          fixed
          active={launchpadOpen}
          focusable={order[focusIdx] === 'launchpad'}
          onActivate={() => setLaunchpad(!launchpadOpen)}
          onFixedDrag={() => fixedDragHint('launchpad')}
        />
        {onMissionControl ? (
          <DockIcon
            id="mission"
            label={t('webDesktopFx.mc.open')}
            shortcut={SHORTCUTS.missionControl}
            mouseX={mouseX}
            kind="launchpad"
            icon={<AppArt id="mission" />}
            fixed
            active={missionOpen}
            focusable={order[focusIdx] === 'mission'}
            onActivate={() => onMissionControl()}
          />
        ) : null}
        <DockIcon
          id="settings"
          label={settingsApp.label}
          mouseX={mouseX}
          tone="neutral"
          icon={settingsApp.renderIcon(40)}
          fixed
          active={activeAppId === 'settings'}
          focusable={order[focusIdx] === 'settings'}
          onActivate={(el) => onOpen(settingsApp, el)}
          onMenu={(at) => setMenu({ appId: 'settings', at })}
          onFixedDrag={() => fixedDragHint('settings')}
        />
        {/* Other modules put small dock-attached controls here (the Spaces dots). */}
        <div className="vq-dock__aside" id="vq-dock-aside" />
      </div>

      <DashboardStack
        open={stackOpen}
        dashboards={dashboards}
        allApp={allDashboards}
        anchor={() => dockRef.current?.querySelector('[data-dock-app="dashboards-stack"]')}
        onOpen={onOpen}
        onClose={() => setStackOpen(false)}
      />

      <DockAgentPopover
        open={chatOpen}
        apps={apps}
        anchor={() => dockRef.current?.querySelector('[data-dock-app="agent"]')}
        onMouseEnter={() => agentHover(true)}
        onMouseLeave={() => agentHover(false)}
        onMouseMove={(e) => {
          e.stopPropagation();
          mouseX.set(Infinity);
        }}
        onPointerDown={() => {
          chatPinned.current = true;
        }}
      />

      {poofs.map((p) => (
        <motion.div
          key={p.id}
          className="vq-poof"
          data-testid="dock-poof"
          style={{ left: p.x, top: p.y }}
          initial={{ scale: 0.5, opacity: 1 }}
          animate={{ scale: 1.5, opacity: 0 }}
          transition={{ duration: (D.poof * 2) / 1000, ease: 'easeOut' }}
          onAnimationComplete={() => setPoofs((all) => all.filter((x) => x.id !== p.id))}
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <motion.i
              key={i}
              initial={{ scale: 0.4, x: 0, y: 0 }}
              animate={{ scale: 1.1, x: (i - 2) * 6, y: i % 2 ? -10 : 6 }}
              transition={{ duration: (D.poof * 2) / 1000, ease: 'easeOut' }}
            />
          ))}
        </motion.div>
      ))}

      <DesktopMenu
        at={menu?.at ?? null}
        onClose={() => setMenu(null)}
        items={
          menuApp
            ? [
                { key: 'open', label: t('webDesktop.menu.open'), onClick: () => onOpen(menuApp, document.querySelector(`[data-dock-app="${menuApp.id}"] .vq-dock__btn`)) },
                menuApp.id === 'settings'
                  ? { key: 'remove', label: t('webDesktop.menu.removeFromDock'), disabled: true, note: t('webDesktop.dock.settingsStays') }
                  : !menuPinned
                    ? { key: 'keep', label: t('webDesktop.menu.keepInDock'), onClick: () => pin(menuApp.id) }
                    : {
                      key: 'remove',
                      label: t('webDesktop.menu.removeFromDock'),
                      danger: true,
                      onClick: () => {
                        const el = document.querySelector(`[data-dock-app="${menuApp.id}"]`)?.getBoundingClientRect();
                        unpin(menuApp.id);
                        if (el) poofAt(el.left + el.width / 2, el.top + el.height / 2);
                      },
                    },
              ]
            : []
        }
      />
    </div>
  );
}
