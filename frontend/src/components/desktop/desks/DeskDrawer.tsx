'use client';

import './desks.css';
import { useCallback, useEffect, useRef } from 'react';
import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import { IconChevronDown, IconLayoutDashboard, IconPencil, IconPlus, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useMotionOk } from '@/components/assistant/motion';
import { desktopMotion } from '@/theme/tokens.generated';
import { SHORTCUTS, Shortcut, matches, shortcutText, useIsMac } from '../shortcuts';
import { DeskDesktop } from './DeskDesktop';
import { deskName, type MyDesk } from './api';

const S = desktopMotion.spring;
/** A pull of this many px (or a quick flick) on the knob opens / closes the drawer. */
const PULL = 36;
const FLICK = 320;
/** A two-finger swipe of this much wheel delta near the top opens it (and on the open drawer's edge, closes it). */
const WHEEL_OPEN = 24;
/** Height (px) of the band under the menu bar where a swipe down opens the desks. */
const TOP_BAND = 140;

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
/** A dialog or menu is showing on top (it takes Esc first). Hidden, kept-mounted ones don't count. */
const modalOpen = () =>
  Array.from(document.querySelectorAll<HTMLElement>('.mantine-Modal-content, .mantine-Menu-dropdown, [role="menu"]')).some(
    (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden',
  );

/**
 * Dashboard desks as a drawer that comes down from the top of the desktop (not a sideways
 * swipe: on a trackpad that is the browser's Back / Forward). A knob in the middle under the menu
 * bar names the current desk, so members know desks exist: click it, pull it down or swipe down
 * near the top to open; on the open drawer the same knob sits at its bottom edge to close it.
 * Shortcuts: ⌘/Ctrl+↓ toggles, Alt+1…9 opens desk N, Esc closes.
 */
export function DeskDrawer({
  desks,
  deskId,
  open,
  hidden,
  canManage,
  onOpenChange,
  onPick,
  onEdit,
}: {
  desks: MyDesk[];
  /** The desk shown (null = the first). */
  deskId: string | null;
  open: boolean;
  /** An app window, Launchpad or Mission Control covers the desktop: no knob. */
  hidden?: boolean;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (deskId: string) => void;
  onEdit: (deskId: string | null) => void;
}) {
  const { t } = useT();
  const mac = useIsMac();
  const motionOk = useMotionOk();
  const desk = desks.find((d) => d.id === deskId) ?? desks[0] ?? null;
  const has = desks.length > 0 || canManage;
  const stateRef = useRef({ open, desks, hidden });
  useEffect(() => {
    stateRef.current = { open, desks, hidden };
  }, [open, desks, hidden]);

  const toggle = useCallback(() => onOpenChange(!stateRef.current.open), [onOpenChange]);

  // Shortcuts: ⌘/Ctrl+↓ toggles, Alt+N opens desk N, Esc closes (a menu or dialog closes first).
  useEffect(() => {
    if (!has) return;
    const onKey = (e: KeyboardEvent) => {
      const { open: isOpen, desks: list, hidden: covered } = stateRef.current;
      if (matches(e, SHORTCUTS.desks, mac)) {
        if (covered && !isOpen) return;
        e.preventDefault();
        onOpenChange(!isOpen);
        return;
      }
      if (isTyping(e.target)) return;
      if (isOpen && matches(e, SHORTCUTS.closeDrawer, mac) && !modalOpen()) {
        e.preventDefault();
        onOpenChange(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const n = Number((/^Digit(\d)$/.exec(e.code) ?? [])[1] ?? NaN);
        if (n >= 1 && n <= 9 && list[n - 1] && !(covered && !isOpen)) {
          e.preventDefault();
          onPick(list[n - 1].id);
          onOpenChange(true);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [has, mac, onOpenChange, onPick]);

  // A two-finger swipe down near the top opens the drawer; a swipe up on its bottom edge closes it.
  const wheelAcc = useRef(0);
  const wheelTimer = useRef(0);
  useEffect(() => {
    if (!has) return;
    const onWheel = (e: WheelEvent) => {
      const { open: isOpen, hidden: covered } = stateRef.current;
      if (covered || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const target = e.target as HTMLElement | null;
      const nearTop = e.clientY < TOP_BAND;
      const onEdge = !!target?.closest?.('[data-desk-drawer-edge]');
      if (!isOpen && !nearTop) return;
      if (isOpen && !onEdge) return;
      wheelAcc.current += e.deltaY;
      window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => (wheelAcc.current = 0), 180);
      if (!isOpen && wheelAcc.current < -WHEEL_OPEN) {
        wheelAcc.current = 0;
        onOpenChange(true);
      } else if (isOpen && wheelAcc.current > WHEEL_OPEN) {
        wheelAcc.current = 0;
        onOpenChange(false);
      }
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.clearTimeout(wheelTimer.current);
    };
  }, [has, onOpenChange]);

  if (!has) return null;

  const pullEnd = (want: 'open' | 'close') => (_: unknown, info: PanInfo) => {
    if (want === 'open' && (info.offset.y > PULL || info.velocity.y > FLICK)) onOpenChange(true);
    if (want === 'close' && (info.offset.y < -PULL || info.velocity.y < -FLICK)) onOpenChange(false);
  };
  const name = desk ? deskName(desk, t) : t('webDesktopDesks.switcher.label');
  const keysText = shortcutText(SHORTCUTS.desks, mac);
  const knob = (where: 'top' | 'edge') => (
    <motion.button
      type="button"
      className="vq-desk-knob"
      data-where={where}
      data-testid={where === 'top' ? 'desk-knob' : 'desk-knob-close'}
      aria-expanded={open}
      aria-controls="vq-desk-drawer"
      aria-label={`${open ? t('webDesktopDesks.drawer.close') : t('webDesktopDesks.drawer.open')} (${keysText})`}
      title={`${open ? t('webDesktopDesks.drawer.close') : t('webDesktopDesks.drawer.pull')} · ${keysText}`}
      drag={motionOk ? 'y' : false}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={0.45}
      dragSnapToOrigin
      // The pull is read from the pan (works with reduced motion too, where the knob does not move).
      onPanEnd={pullEnd(where === 'top' ? 'open' : 'close')}
      style={{ touchAction: 'none' }}
      onTap={toggle}
      whileHover={motionOk ? { y: where === 'top' ? 2 : -2 } : undefined}
    >
      <span className="vq-desk-knob__grip" aria-hidden />
      <span className="vq-desk-knob__row">
        <IconLayoutDashboard size={14} aria-hidden />
        <span className="vq-desk-knob__name">{name}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ type: 'spring', ...S.snappy }} style={{ display: 'inline-flex' }}>
          <IconChevronDown size={14} aria-hidden />
        </motion.span>
        <Shortcut keys={SHORTCUTS.desks} />
      </span>
    </motion.button>
  );

  return (
    <>
      <AnimatePresence>
        {!open && !hidden ? (
          <motion.div
            key="knob"
            className="vq-desk-knob-slot"
            initial={motionOk ? { opacity: 0, y: -12 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={motionOk ? { opacity: 0, y: -12 } : { opacity: 0 }}
            transition={{ type: 'spring', ...S.snappy }}
          >
            {knob('top')}
          </motion.div>
        ) : null}
      </AnimatePresence>
      <AnimatePresence>
        {open && !hidden ? (
          <motion.section
            key="drawer"
            id="vq-desk-drawer"
            className="vq-desk-drawer"
            role="dialog"
            aria-label={t('webDesktopDesks.switcher.label')}
            data-testid="desk-drawer"
            initial={motionOk ? { y: '-100%' } : { opacity: 0 }}
            animate={motionOk ? { y: 0 } : { opacity: 1 }}
            exit={motionOk ? { y: '-100%', transition: { type: 'spring', ...S.windowClose } } : { opacity: 0 }}
            transition={{ type: 'spring', ...S.windowOpen }}
          >
            <header className="vq-desk-drawer__bar">
              <nav className="vq-desk-tabs" aria-label={t('webDesktopDesks.switcher.label')}>
                {desks.map((d, i) => (
                  <button
                    key={d.id}
                    type="button"
                    className="vq-desk-tab"
                    data-on={d.id === desk?.id || undefined}
                    aria-current={d.id === desk?.id ? 'page' : undefined}
                    title={i < 9 ? `${deskName(d, t)} · ${shortcutText(SHORTCUTS.deskN(i + 1), mac)}` : deskName(d, t)}
                    onClick={() => onPick(d.id)}
                    data-testid={`desk-tab-${d.id}`}
                  >
                    <span>{deskName(d, t)}</span>
                    {i < 9 ? <Shortcut keys={SHORTCUTS.deskN(i + 1)} className="vq-desk-tab__kbd" /> : null}
                  </button>
                ))}
                {desks.length === 0 && canManage ? (
                  <button type="button" className="vq-desk-tab" onClick={() => onEdit(null)} data-testid="desk-create">
                    <IconPlus size={14} aria-hidden />
                    <span>{t('webDesktopDesks.drawer.create')}</span>
                  </button>
                ) : null}
              </nav>
              <div className="vq-desk-drawer__actions">
                {canManage && desks.length ? (
                  <button type="button" className="vq-desk-tab" onClick={() => onEdit(desk?.id ?? null)} data-testid="desk-edit">
                    <IconPencil size={14} aria-hidden />
                    <span>{t('webDesktopDesks.switcher.edit')}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="vq-desk-tab"
                  onClick={() => onOpenChange(false)}
                  aria-label={t('webDesktopDesks.drawer.close')}
                  title={`${t('webDesktopDesks.drawer.close')} · Esc`}
                  data-testid="desk-drawer-close"
                >
                  <IconX size={14} aria-hidden />
                  <Shortcut keys={SHORTCUTS.closeDrawer} className="vq-desk-tab__kbd" />
                </button>
              </div>
            </header>
            <div className="vq-desk-drawer__body">
              {desk ? (
                <DeskDesktop desk={desk} desks={desks} active canManage={canManage} headless onBack={() => onOpenChange(false)} onPick={onPick} onEdit={() => onEdit(desk.id)} />
              ) : null}
            </div>
            <div className="vq-desk-drawer__edge" data-desk-drawer-edge>
              {knob('edge')}
            </div>
          </motion.section>
        ) : null}
      </AnimatePresence>
    </>
  );
}
