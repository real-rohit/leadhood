'use client';

/**
 * The app window: today's dashboard page, inside a macOS-style window that zooms out of the icon
 * that opened it and back into its dock icon when closed. The yellow light minimises it into the
 * dock with the Genie (or the Scale effect, My Preferences → Desktop); clicking the dock icon brings
 * it back. The page stays alive while minimised.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type TargetAndTransition } from 'motion/react';
import { IconArrowsMaximize, IconArrowsMinimize, IconMinus, IconX } from '@tabler/icons-react';
import { Tooltip } from '@mantine/core';
import { desktopMotion, motion as tokens } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { AppIcon } from './AppIcon';
import { useDesktopStore, type OriginRect } from './desktopStore';
import { windowFx } from './window-fx';
import { WINDOW_TOOLS_ID } from './WindowTools';
import { SHORTCUTS, Shortcut } from './shortcuts';
import { setPrefs, usePrefsStore } from './prefs/sync';
import type { AppItem } from './useAppRegistry';
import { GuideVideosButton } from '@/components/guide-videos/GuideVideosButton';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ActionIcon } from '@mantine/core';
import { IconHistory } from '@tabler/icons-react';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';

/** Tasks history, as in the classic header: only in the Tasks window, for people who may see it. */
function TaskHistoryButton() {
  const { t } = useT();
  const pathname = usePathname() ?? '';
  const access = useMyAccess();
  if (!pathname.startsWith('/dashboard/tasks') || !access.can('history')) return null;
  return (
    <Tooltip label={t('hist.title')}>
      <ActionIcon component={Link} href="/dashboard/tasks/history" variant="subtle" color="neutral" size="md" radius="xl" aria-label={t('hist.title')}>
        <IconHistory size={18} stroke={1.5} />
      </ActionIcon>
    </Tooltip>
  );
}

const S = desktopMotion.spring;
const D = desktopMotion.duration;
/** Shift + click on the yellow light: slow motion (the old Mac trick). */
const SLOW = 8;
/** Opening windows start almost opaque: an entrance never hides a page that is ready. */
const OPEN_FROM_OPACITY = 0.9;

/** Transform that puts the window box onto a small rect (an icon). */
function fromRect(rect: OriginRect | null, box: DOMRect) {
  if (!rect || !box.width) return { scale: 0.92, x: 0, y: 24 };
  const scale = Math.max(0.04, rect.width / box.width);
  return {
    scale,
    x: rect.x + rect.width / 2 - (box.left + box.width / 2),
    y: rect.y + rect.height / 2 - (box.top + box.height / 2),
  };
}

function dockRect(appId: string): OriginRect | null {
  const el = document.querySelector(`[data-dock-app="${appId}"] .vq-dock__btn`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

/** Where a minimised window goes when its app has no dock icon: the middle of the dock. */
function dockFallback(): OriginRect {
  const d = document.querySelector('.vq-dock')?.getBoundingClientRect();
  if (d) return { x: d.left + d.width / 2 - 24, y: d.top + 8, width: 48, height: 48 };
  return { x: window.innerWidth / 2 - 24, y: window.innerHeight - 64, width: 48, height: 48 };
}

/** Laptop-size screen (under 1440 wide or 860 tall): windows open filling the work area. */
const LAPTOP_QUERY = '(max-width: 1439px), (max-height: 859px)';
function useLaptopScreen(): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(LAPTOP_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(LAPTOP_QUERY);
    const put = () => setOn(mq.matches);
    put();
    mq.addEventListener('change', put);
    return () => mq.removeEventListener('change', put);
  }, []);
  return on;
}

export function AppWindow({
  app,
  children,
  phone,
  onClosed,
}: {
  app: AppItem | null;
  children: React.ReactNode;
  phone?: boolean;
  onClosed: () => void;
}) {
  const { t } = useT();
  const win = useDesktopStore((s) => s.window);
  const closeWindow = useDesktopStore((s) => s.closeWindow);
  const minimizeWindow = useDesktopStore((s) => s.minimizeWindow);
  // Declarative pose for open / close (motion variants); minimise / restore belong to windowFx.
  const [pose, setPose] = useState<'open' | TargetAndTransition>('open');
  // Full size is remembered per app (member's Desktop preferences, every device): Leads that you
  // keep big opens big next time.
  const appId = win?.appId;
  const zoomedApps = usePrefsStore((s) => s.effective.windows?.zoomed);
  const normalApps = usePrefsStore((s) => s.effective.windows?.normal);
  // On a laptop screen a medium window wastes the little room there is: it opens filling the
  // work area unless the member made this app's window smaller once (remembered in `normal`).
  const laptop = useLaptopScreen();
  const zoomed = !!appId && (!!zoomedApps?.includes(appId) || (laptop && !normalApps?.includes(appId)));
  const toggleZoom = () => {
    if (!appId) return;
    const z = (zoomedApps ?? []).filter((a) => a !== appId);
    const n = (normalApps ?? []).filter((a) => a !== appId);
    setPrefs({ windows: zoomed ? { zoomed: z, normal: [...n, appId] } : { zoomed: [...z, appId], normal: n } });
  };
  const boxRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  // The window's resting box, measured without its transform (motion starts from the icon).
  const boxOf = (): DOMRect => {
    const el = boxRef.current;
    if (el) {
      const prev = el.style.transform;
      el.style.transform = 'none';
      const r = el.getBoundingClientRect();
      el.style.transform = prev;
      if (r.width) return r;
    }
    return new DOMRect(80, 40, window.innerWidth - 160, window.innerHeight - 128);
  };

  // A new window zooms in from its icon.
  useEffect(() => {
    if (!win?.open) return;
    if (boxRef.current) windowFx.show(boxRef.current);
    setPose('open');
    // Only a new window (new key).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win?.key]);

  /** Genie (or Scale / fade, per the member's setting and the device) into the dock icon. */
  const minimize = async (slow = 1) => {
    const el = boxRef.current;
    if (!win || busy.current || !el) return;
    busy.current = true;
    windowFx.setSlowMotion(slow);
    const mode = await windowFx.minimize({ el, toRect: dockRect(win.appId) ?? dockFallback() });
    windowFx.setSlowMotion(1);
    // Tests and the demo recorder read which effect played.
    el.dataset.minimizeEffect = mode;
    minimizeWindow();
    busy.current = false;
  };

  // Restored from the dock: the genie plays backwards; the window counts as open once it is back.
  const wasMin = useRef(false);
  useEffect(() => {
    const min = !!win?.minimized;
    const restore = wasMin.current && !min;
    wasMin.current = min;
    if (!restore || !win) return;
    const el = boxRef.current;
    if (!el) return;
    busy.current = true;
    void windowFx.restore({ el, fromRect: dockRect(win.appId) ?? dockFallback() }).then(() => {
      windowFx.show(el);
      busy.current = false;
    });
    // Runs on the minimised flag only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win?.minimized]);

  return (
    <>
      <AnimatePresence onExitComplete={onClosed}>
        {win?.open ? (
          <motion.section
            key={win.key}
            ref={boxRef}
            className="vq-window"
            role="dialog"
            aria-label={app?.label ?? t('webDesktop.window.app')}
            aria-hidden={win.minimized || undefined}
            inert={win.minimized ? true : undefined}
            data-zoomed={zoomed ? 'true' : undefined}
            data-minimized={win.minimized ? 'true' : undefined}
            data-testid="app-window"
            custom={win.appId}
            // A window opened from an icon zooms out of it; one opened by the URL (page load, a link)
            // or by a widget has no icon to come from and is simply there on the first paint.
            initial={phone ? { y: '100%', opacity: 1 } : win.origin ? 'icon' : false}
            animate={phone ? { y: 0, opacity: 1 } : pose}
            exit={phone ? { y: '100%', opacity: 1, transition: { type: 'spring', ...S.windowClose } } : 'closed'}
            variants={{
              // Never from opacity 0: the zoom carries the motion, the page inside stays readable on
              // every frame (a busy main thread can hold the first frames back).
              icon: () => ({ ...fromRect(win.origin, boxOf()), opacity: OPEN_FROM_OPACITY }),
              open: {
                scale: 1,
                x: 0,
                y: 0,
                opacity: 1,
                transition: { type: 'spring', ...S.windowOpen, opacity: { duration: D.windowFade / 1000 } },
              },
              // Close: only the window leaves, a short scale-and-fade in place (critique r2 #32); the
              // desktop is already at full strength underneath, so nothing cross-fades.
              closed: {
                scale: 0.92,
                opacity: 0,
                transition: { duration: tokens.duration.standard / 1000, ease: [0.4, 0, 1, 1] },
              },
            }}
            transition={phone ? { type: 'spring', ...S.windowOpen } : undefined}
          >
            {/* Leadhood window bar: the app on the left, one labelled control group on the right
                (minimise to the dock, full size, close). Big targets, tooltips, double-click the
                bar for full size. */}
            <header className="vq-window__bar" onDoubleClick={() => !phone && toggleZoom()}>
              <div className="vq-window__title">
                {app ? (
                  <AppIcon tone={app.tone} kind={app.id === 'agent' ? 'agent' : undefined} size={22}>
                    {app.renderIcon(13)}
                  </AppIcon>
                ) : null}
                <span className="vq-window__name">{app?.label ?? ''}</span>
              </div>
              {/* The page's own toolbar, when it has one (WindowTools.tsx): one header, not two. */}
              <div className="vq-window__tools" id={WINDOW_TOOLS_ID} onDoubleClick={(e) => e.stopPropagation()} />
              {/* "How it works" tutorial videos of the page in this window (shows only when it has some). */}
              <div onDoubleClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center' }}>
                <TaskHistoryButton />
                <GuideVideosButton />
              </div>
              <div
                className="vq-winctl"
                role="group"
                aria-label={t('webDesktop.window.controls')}
                // Start the photo for the genie while the pointer travels to Minimise.
                onPointerEnter={() => boxRef.current && windowFx.prepare(boxRef.current)}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <Tooltip label={t('webDesktop.window.minimizeDock')} position="bottom" openDelay={400}>
                  <button
                    type="button"
                    className="vq-winbtn"
                    data-k="min"
                    aria-label={t('webDesktop.window.minimizeDock')}
                    onFocus={() => boxRef.current && windowFx.prepare(boxRef.current)}
                    onClick={(e) => (phone ? closeWindow() : void minimize(e.shiftKey ? SLOW : 1))}
                    data-testid="window-minimize"
                  >
                    <IconMinus size={16} stroke={2} />
                  </button>
                </Tooltip>
                {!phone ? (
                  <Tooltip label={t(zoomed ? 'webDesktop.window.exitZoom' : 'webDesktop.window.zoom')} position="bottom" openDelay={400}>
                    <button
                      type="button"
                      className="vq-winbtn"
                      data-k="zoom"
                      aria-label={t(zoomed ? 'webDesktop.window.exitZoom' : 'webDesktop.window.zoom')}
                      aria-pressed={zoomed}
                      onClick={toggleZoom}
                      data-testid="window-zoom"
                    >
                      {zoomed ? <IconArrowsMinimize size={16} stroke={2} /> : <IconArrowsMaximize size={16} stroke={2} />}
                    </button>
                  </Tooltip>
                ) : null}
                <Tooltip label={<span className="vq-tip-row">{t('webDesktop.window.close')} <Shortcut keys={SHORTCUTS.closeWindow} /></span>} position="bottom" openDelay={400}>
                  <button type="button" className="vq-winbtn" data-k="close" aria-label={t('webDesktop.window.close')} onClick={closeWindow} data-testid="window-close">
                    <IconX size={16} stroke={2} />
                  </button>
                </Tooltip>
              </div>
            </header>
            <div className="vq-window__body">{children}</div>
          </motion.section>
        ) : null}
      </AnimatePresence>
    </>
  );
}
