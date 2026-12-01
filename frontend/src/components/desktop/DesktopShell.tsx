'use client';

/**
 * Desktop mode (beta): Leadhood as an agent-first operating system. No sidebar — a desktop with the
 * agent in the middle and the member's widgets around it (widgets/), a menu bar (menubar/), a dock
 * that is always there, a Launchpad with every screen as an app, app windows that zoom out of
 * their icon, the AI employees' side dock with one desktop each (employees/, Spaces swipe) and the
 * AI cursor that can drive any screen (agent-cursor/). Off by default; switched on per member in
 * My Preferences. Modules talk to the shell through `desktopBus` (types.ts) or their window events.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useMediaQuery } from '@mantine/hooks';
import { desktopMotion } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { AppWindow } from './AppWindow';
import { WindowErrorBoundary } from './WindowErrorBoundary';
import { DesktopAgent, useAgentSend } from './DesktopAgent';
import { Dock } from './Dock';
import { Launchpad } from './Launchpad';
import { MobileTabBar } from './MobileTabBar';
import { CoachMarks } from './CoachMarks';
import { rectOf, rememberFirstPaint, useDesktopStore, useHydrateDesktop } from './desktopStore';
import { matchApp, type AppItem, type AppRegistry } from './useAppRegistry';
import { desktopBus } from './types';
import { DesktopMenuBar, DESKTOP_EVENT, emitDesktop, type DesktopEvent } from './menubar';
import { Wallpaper } from './Wallpaper';
import { MissionControl, useMissionControlShortcut } from './window-fx';
import { accentOf, resolvedAppearance, useDesktopLook, useHydrateLook } from './look';
import { DesktopWidgets, OPEN_AGENT_EVENT, OPEN_APP_EVENT } from './widgets';
import { EMPLOYEE_OPEN_EVENT, EmployeeSideDock, EmployeeSpaces } from './employees';
import { DESK_SPACE, DeskDrawer, DeskEditor, findDesk, useMyDesks } from './desks';
import { AgentCursorLayer, agentCursor, connectDesktop } from './agent-cursor';
import { useWallpaperTheme } from './theme';
import { CustomizePanel, orderDesks } from './customize/CustomizePanel';
import { OPEN_CUSTOMIZE_EVENT, type CustomizeTab } from './customize/events';
import { useApplyPrefs } from './prefs/useApplyPrefs';
import { setPrefs, usePrefsStore } from './prefs/sync';
import { useRemoteDesktopActions } from './prefs/remoteActions';
import { ActionCards, PresencePill, useEventReactions, useFaceLife, useSpokenReplies } from './agent/AgentLife';
import { SHORTCUTS, matches } from './shortcuts';
import './desktop.css';
import './theme/theme.css';
import { AppArt } from './icons';

const S = desktopMotion.spring;

/**
 * Screens that fill their window edge to edge (no page padding, full height): chat split views,
 * builders and a custom dashboard. Their pages read --vq-fill-h for their height (classic: the
 * browser height minus the header, as before).
 */
const FILL_ROUTES = [/^\/dashboard\/custom-dashboards\/(?!new$)[^/]+$/, /^\/dashboard\/inbox$/, /^\/dashboard\/team$/,/^\/dashboard\/whatsapp-groups$/, /^\/dashboard\/playground$/, /^\/dashboard\/widget-studio$/,/^\/dashboard\/operations\/forms\/builder$/, /^\/dashboard\/calendar$/];
const fillsWindow = (path: string) => FILL_ROUTES.some((r) => r.test(path));

/** Module app ids that are not registry ids (menu bar, widgets) → a registry id or a route. */
const ALIASES: Record<string, string> = {
  chats: 'inbox',
  analytics: 'dashboard',
  whatsapp: '/dashboard/settings/whatsapp',
  'ai-credits': '/dashboard/settings/billing',
  team: '/dashboard/settings/organization/team',
};

export function DesktopShell({
  registry,
  badges,
  children,
  onPreferences,
}: {
  registry: AppRegistry;
  badges: Record<string, number>;
  children: React.ReactNode;
  onPreferences: () => void;
  onLogout: () => void;
}) {
  useHydrateDesktop();
  useHydrateLook();
  const wallpaper = useDesktopLook((s) => s.wallpaper);

  const appearance = useDesktopLook((s) => resolvedAppearance(s));
  useEffect(() => rememberFirstPaint(wallpaper, appearance), [wallpaper, appearance]);
  // Every surface takes its colours from the wallpaper (theme/): accent, glass, inks, app primary.
  const deskRef = useRef<HTMLDivElement>(null);
  useWallpaperTheme(deskRef, wallpaper, appearance);
  // The member's saved choices: density, dock place / size / auto-hide, accent, text size, motion.
  useApplyPrefs(deskRef);
  const [customize, setCustomize] = useState<{ open: boolean; tab?: CustomizeTab }>({ open: false });
  // The agent's life: spoken replies (when switched on) and small idle moments of its face.
  useSpokenReplies();
  useFaceLife();
  useEventReactions();
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const phone = useMediaQuery('(max-width: 48em)') ?? false;
  const win = useDesktopStore((s) => s.window);
  const chatOpen = useDesktopStore((s) => s.dockChatOpen);
  const { openWindow, closeWindow, clearWindow, bounce, setDockChat, setLaunchpad } = useDesktopStore.getState();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  // Dashboard desks (desks/): a drawer from the top (knob, swipe down, Ctrl/⌘+↓); owner / admin edit them.
  const myDesks = useMyDesks();
  const [deskDrawer, setDeskDrawer] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const [deskEditor, setDeskEditor] = useState<{ open: boolean; id?: string | null }>({ open: false });
  // Mission Control (F3, Ctrl + ↑, three-finger swipe up): the open window steps back, live.
  const [missionOpen, setMissionOpen] = useState(false);
  useMissionControlShortcut(() => setMissionOpen((v) => !v));
  const send = useAgentSend(registry.apps);

  const agentApp = registry.apps.find((a) => a.group === 'agent') ?? null;
  const windowApp = win ? registry.apps.find((a) => a.id === win.appId) ?? matchApp(registry.apps, pathname) : null;

  // A page opened by a link (or the URL) opens in the window too.
  useEffect(() => {
    if (pathname === '/dashboard') return;
    const app = matchApp(registry.apps, pathname);
    const cur = useDesktopStore.getState().window;
    if (!cur || !cur.open) openWindow(app?.id ?? 'page', pathname, null);
    else if (cur.href !== pathname) useDesktopStore.setState({ window: { ...cur, appId: app?.id ?? cur.appId, href: pathname } });
    // Only the path decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const openApp = useCallback(
    (app: AppItem, el: HTMLElement | null) => {
      setDockChat(false);
      setEmployeeId(null);
      if (app.href.startsWith('#')) {
        onPreferences();
        return;
      }
      const cur = useDesktopStore.getState().window;
      // Its window is minimised in the dock: bring it back (no reload).
      if (cur?.open && cur.minimized && cur.appId === app.id) {
        useDesktopStore.getState().restoreWindow();
        return;
      }
      if (useDesktopStore.getState().pins.includes(app.id) || app.id === 'settings') bounce(app.id);
      // Start the route first: its request goes out before the window's own render takes the
      // main thread, so the page arrives sooner.
      if (pathname !== app.href) router.push(app.href);
      openWindow(app.id, app.href, rectOf(el));
    },
    [bounce, onPreferences, openWindow, pathname, router, setDockChat],
  );

  /** Open by id from a module (menu bar, widget tap, the AI cursor). */
  const openById = useCallback(
    (id: string, extra?: Record<string, string>) => {
      // "desk:<id or spoken name>" (agent intent "show me factory desk"): open the desk drawer on it.
      if (id.startsWith(DESK_SPACE)) {
        const desks = myDesks.data?.desks ?? [];
        const want = id.slice(DESK_SPACE.length);
        const desk = desks.find((d) => d.id === want) ?? findDesk(desks, want);
        if (desk) {
          if (useDesktopStore.getState().window?.open) closeWindow();
          setEmployeeId(null);
          setDeskDrawer({ open: true, id: desk.id });
        }
        return;
      }
      const alias = ALIASES[id] ?? id;
      const fromDock = (appId: string) => document.querySelector<HTMLElement>(`[data-dock-app="${appId}"] .vq-dock__btn`);
      if (id === 'custom-dashboards' && extra?.dashboardId) {
        const href = `/dashboard/custom-dashboards/${extra.dashboardId}`;
        const app = matchApp(registry.apps, href);
        if (app) return openApp({ ...app, href }, null);
      }
      const app = alias === 'settings' ? registry.settingsApp : registry.apps.find((a) => a.id === alias);
      if (app) return openApp(app, fromDock(app.id));
      if (alias.startsWith('/')) {
        // A widget may open a page on one record (`/dashboard/inbox?conversationId=…`): match on the path.
        const known = matchApp(registry.apps, alias.split('?')[0]);
        return openApp(
          known ? { ...known, href: alias } : { id, label: id, href: alias, icon: null, renderIcon: (s) => <AppArt id="window" size={s} />, group: 'main', tone: 'info' },
          null,
        );
      }
    },
    [openApp, registry, myDesks.data, closeWindow],
  );

  // Warm the dock's apps while the desktop is idle (route data + their JS chunks), so opening one
  // renders the page at once instead of a skeleton while the route loads.
  const pins = useDesktopStore((s) => s.pins);
  useEffect(() => {
    const hrefs = [
      ...pins.map((id) => registry.apps.find((a) => a.id === id)?.href),
      agentApp?.href,
      registry.settingsApp?.href,
    ].filter((h): h is string => !!h && h.startsWith('/') && h !== pathname);
    if (!hrefs.length) return;
    const idle = (cb: () => void): (() => void) => {
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(cb, { timeout: 4000 });
        return () => window.cancelIdleCallback(id);
      }
      const id = window.setTimeout(cb, 1500);
      return () => window.clearTimeout(id);
    };
    // One route per idle slot: never a burst that competes with the page on screen.
    let i = 0;
    let cancel = () => {};
    const next = () => {
      const href = hrefs[i++];
      if (!href) return;
      try {
        router.prefetch(href);
      } catch {
        /* prefetch is a hint */
      }
      cancel = idle(next);
    };
    cancel = idle(next);
    return () => cancel();
    // Re-warm when the dock changes; not on every path change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, registry.apps, registry.settingsApp, agentApp?.href, router]);

  const openAgent = useCallback(
    (prompt?: string) => {
      setDockChat(true);
      if (prompt) void send(prompt);
    },
    [send, setDockChat],
  );

  // desktopBus handlers + the modules' window events.
  useEffect(() => {
    const uninstall = desktopBus.install({ openApp: openById, openAgent, closeApp: closeWindow });
    const unlinkCursor = connectDesktop({ openApp: (id) => openById(id), openAgent });
    const onWidgetApp = (e: Event) => {
      const { id, ...extra } = ((e as CustomEvent).detail ?? {}) as { id: string } & Record<string, string>;
      if (id) openById(id, extra);
    };
    const onWidgetAgent = (e: Event) => openAgent(((e as CustomEvent).detail ?? {}).prompt);
    // The menu bar calls the bus directly; from its events the shell only takes the ones with no bus call.
    const onMenubar = (e: Event) => {
      const d = (e as CustomEvent<DesktopEvent>).detail;
      if (d?.type === 'spotlight') setLaunchpad(true);
    };
    window.addEventListener(OPEN_APP_EVENT, onWidgetApp);
    window.addEventListener(OPEN_AGENT_EVENT, onWidgetAgent);
    window.addEventListener(DESKTOP_EVENT, onMenubar);
    // The menu bar's agent dot pulses while the AI cursor works.
    const offState = agentCursor.on('state', ({ state }) => emitDesktop({ type: 'agentState', working: state === 'running' }));
    return () => {
      uninstall();
      unlinkCursor();
      offState();
      window.removeEventListener(OPEN_APP_EVENT, onWidgetApp);
      window.removeEventListener(OPEN_AGENT_EVENT, onWidgetAgent);
      window.removeEventListener(DESKTOP_EVENT, onMenubar);
    };
  }, [closeWindow, openAgent, openById, setLaunchpad]);

  const onWindowClosed = useCallback(() => {
    // A new window may already be opening (another app picked while this one closed).
    if (useDesktopStore.getState().window?.open) return;
    clearWindow();
    if (window.location.pathname !== '/dashboard') router.push('/dashboard');
  }, [clearWindow, router]);

  const toSpace = useCallback(
    (id: string | null) => {
      if (useDesktopStore.getState().window?.open) closeWindow();
      setEmployeeId(id);
    },
    [closeWindow],
  );

  // A widget (AI employees) opens one employee's desk with the same event the side dock fires.
  useEffect(() => {
    const onEmployee = (e: Event) => {
      const id = ((e as CustomEvent).detail ?? {}).employeeId as string | undefined;
      if (id) toSpace(id);
    };
    window.addEventListener(EMPLOYEE_OPEN_EVENT, onEmployee);
    return () => window.removeEventListener(EMPLOYEE_OPEN_EVENT, onEmployee);
  }, [toSpace]);

  // The dock never runs under the bottom-left tray: the shell publishes where the tray ends
  // (--desk-tray-end, desktop.css), the dock centres on the desk axis and slides right only when
  // the screen is too narrow for both.
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk || phone) return;
    // The tray re-renders (its node can be replaced) and grows after load ("30 things need you"):
    // read it fresh each time and follow any change under the desk, or the dock ran under it.
    let watched: HTMLElement | null = null;
    let watchedDock: HTMLElement | null = null;
    // resolves the desk's safe margins (calc() custom properties) to pixels
    const probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:var(--desk-safe-left);height:var(--desk-safe-right)';
    desk.appendChild(probe);
    const ro = new ResizeObserver(() => put());
    const put = () => {
      const tray = desk.querySelector<HTMLElement>('[data-testid="desktop-tray"]');
      if (tray !== watched) {
        if (watched) ro.unobserve(watched);
        if (tray) ro.observe(tray);
        watched = tray;
      }
      const end = tray ? Math.ceil(tray.getBoundingClientRect().right) : 0;
      if (tray) desk.style.setProperty('--desk-tray-end', `${end}px`);
      // Narrow laptop (1067 px): tray + dock are wider than the screen. The dock then takes all the
      // room right of the tray and scales down just enough to fit, instead of running under the tray
      // or off the right edge.
      const dock = desk.querySelector<HTMLElement>('.vq-dock');
      if (dock && dock !== watchedDock) {
        if (watchedDock) ro.unobserve(watchedDock);
        ro.observe(dock);
        watchedDock = dock;
      }
      if (!dock || !desk.contains(probe) || desk.hasAttribute('data-dock-pos')) {
        desk.removeAttribute('data-dock-tight');
        return;
      }
      const safeL = probe.offsetWidth;
      const safeR = probe.offsetHeight;
      const W = desk.clientWidth;
      // the centred frame desktop.css gives the dock (see .vq-dock-wrap)
      const frame = W - Math.max(safeL, end + 12) - Math.max(safeR, end + 12 + safeR - safeL);
      const natural = dock.offsetWidth;
      if (natural > frame + 1) {
        desk.setAttribute('data-dock-tight', '');
        desk.style.setProperty('--dock-fit', String(Math.min(1, Math.max(0.6, (W - 8 - (end + 12)) / natural))));
      } else {
        desk.removeAttribute('data-dock-tight');
        desk.style.removeProperty('--dock-fit');
      }
    };
    put();
    const mo = new MutationObserver(put);
    const slot = desk.querySelector('.vq-menubar-slot') ?? desk;
    mo.observe(slot, { childList: true, subtree: true });
    window.addEventListener('resize', put);
    return () => {
      ro.disconnect();
      mo.disconnect();
      probe.remove();
      desk.removeAttribute('data-dock-tight');
      desk.style.removeProperty('--dock-fit');
      window.removeEventListener('resize', put);
    };
  }, [phone]);

  // ⌘/Ctrl + W closes the window; the agent and Customize desktop have their own (all changeable).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matches(e, SHORTCUTS.closeWindow) && useDesktopStore.getState().window?.open) {
        e.preventDefault();
        closeWindow();
      } else if (matches(e, SHORTCUTS.customize)) {
        e.preventDefault();
        setCustomize((c) => ({ open: !c.open }));
      } else if (matches(e, SHORTCUTS.agent)) {
        e.preventDefault();
        setDockChat(!useDesktopStore.getState().dockChatOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeWindow, setDockChat]);

  // Customize desktop opens from the tray menu, the agent and MCP (customize/events.ts).
  useEffect(() => {
    const onOpen = (e: Event) => setCustomize({ open: true, tab: ((e as CustomEvent).detail ?? {}).tab });
    window.addEventListener(OPEN_CUSTOMIZE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CUSTOMIZE_EVENT, onOpen);
  }, []);

  const menuApps = useMemo(
    () => registry.apps.slice(0, 12).map((a) => ({ id: a.id, label: a.label, icon: a.renderIcon(16) })),
    [registry.apps],
  );

  const showing = !!win?.open && !win.minimized;
  const launchpadOpen = useDesktopStore((s) => s.launchpadOpen);
  const title = showing ? windowApp?.label ?? t('webDesktop.window.app') : t('webDesktop.title');
  // The mini robot (shown when the big one scrolls away) steps aside while something covers the desktop.
  const agent = <DesktopAgent apps={registry.apps} variant="hero" miniHidden={showing || launchpadOpen || missionOpen || employeeId !== null} />;
  const deskOrder = usePrefsStore((s) => s.effective.desks?.order);
  const myDeskRows = myDesks.data?.desks;
  const deskList = useMemo(() => (myDeskRows ? orderDesks(myDeskRows, deskOrder) : undefined), [myDeskRows, deskOrder]);
  // Customize → Desks → "Open my desks when the desktop starts": once per page load.
  const openOnStart = usePrefsStore((s) => s.synced && !!s.effective.desks?.openOnStart);
  const startedDesks = useRef(false);
  useEffect(() => {
    if (!openOnStart || startedDesks.current || !deskList?.length || useDesktopStore.getState().window?.open) return;
    startedDesks.current = true;
    setDeskDrawer({ open: true, id: usePrefsStore.getState().effective.desks?.lastId ?? null });
  }, [openOnStart, deskList]);
  // The member's live screen follows the AI (MCP control_desktop) on every open tab.
  useRemoteDesktopActions({ openById, openAgent, closeWindow, setLaunchpad, setMissionOpen, setDeskDrawer, deskList, openCustomize: () => setCustomize({ open: true }) });
  const canManageDesks = !!myDesks.data?.canManage;
  // A desk taken away (or deleted) while shown: the drawer falls back to the first desk.
  useEffect(() => {
    if (deskDrawer.id && deskList && !deskList.some((d) => d.id === deskDrawer.id)) setDeskDrawer((d) => ({ ...d, id: null }));
  }, [deskList, deskDrawer.id]);
  // An app window, Launchpad, Mission Control or an AI employee's desk takes the screen: the drawer closes.
  const coveredByOther = showing || launchpadOpen || missionOpen || employeeId !== null;
  useEffect(() => {
    if (coveredByOther) setDeskDrawer((d) => (d.open ? { ...d, open: false } : d));
  }, [coveredByOther]);
  const main = (
    <div className="vq-surface vq-fx-hide-in-mc" data-dimmed={showing && !phone ? 'true' : undefined}>
      <DesktopWidgets center={agent} galleryOpen={galleryOpen} onGalleryOpenChange={setGalleryOpen} />
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div ref={deskRef} className="vq-desk" data-window={showing ? 'true' : undefined} data-phone={phone ? 'true' : undefined} data-launchpad={launchpadOpen ? 'true' : undefined} data-appearance={appearance} data-accent={accentOf(wallpaper)} data-wallpaper={wallpaper}>
        <Wallpaper id={wallpaper} appearance={appearance} paused={(showing && !phone) || launchpadOpen || missionOpen} />
        <div className="vq-space">
          <EmployeeSpaces main={main} employeeId={employeeId} onChange={toSpace} />
        </div>

        {deskList ? (
          <DeskDrawer
            desks={deskList}
            deskId={deskDrawer.id}
            open={deskDrawer.open}
            hidden={coveredByOther}
            canManage={canManageDesks}
            onOpenChange={(open) => setDeskDrawer((d) => ({ ...d, open }))}
            onPick={(id) => {
              setDeskDrawer({ open: true, id });
              setPrefs({ desks: { lastId: id } });
            }}
            onEdit={(id) => setDeskEditor({ open: true, id })}
          />
        ) : null}

        <div className="vq-menubar-slot">
          <DesktopMenuBar appName={title} apps={menuApps} bus={desktopBus} onSpotlight={() => setLaunchpad(true)} onPreferences={onPreferences} variant="tray" presence={<PresencePill compact={phone} />} />
        </div>

        {!phone ? (
          <div className="vq-side-slot">
            <EmployeeSideDock onOpen={(id) => toSpace(id)} activeId={employeeId} />
          </div>
        ) : null}

        <AppWindow app={windowApp} phone={phone} onClosed={onWindowClosed}>
          {/* Until the route has changed, the old page must not show in the new app's window. */}
          {win && win.href !== pathname && !pathname.startsWith(`${win.href}/`) ? (
            <div className="vq-window__loading" role="status" aria-label={t('webDesktop.window.loading')} data-testid="window-skeleton">
              {/* A skeleton of a page (heading, toolbar, cards), not a blank sheet (critique r2 #34). */}
              <span className="vq-skel" style={{ width: 280, height: 26 }} />
              <span className="vq-skel" style={{ width: 420, height: 14 }} />
              <span className="vq-skel__row">
                <span className="vq-skel" style={{ width: 120, height: 36 }} />
                <span className="vq-skel" style={{ width: 160, height: 36 }} />
                <span className="vq-skel" style={{ width: 140, height: 36 }} />
              </span>
              <span className="vq-skel" style={{ height: 96 }} />
              <span className="vq-skel" style={{ height: 220 }} />
            </div>
          ) : (
            <div className="org-page" data-fit={fillsWindow(pathname) ? 'fill' : undefined} style={fillsWindow(pathname) ? undefined : { padding: phone ? '8px 10px' : '16px 20px' }}>
              <WindowErrorBoundary resetKey={pathname}>{children}</WindowErrorBoundary>
            </div>
          )}
        </AppWindow>

        {missionOpen && !phone ? (
          <MissionControl
            apps={!showing ? [] : [{ id: win!.appId, label: windowApp?.label ?? t('webDesktop.window.app'), el: document.querySelector<HTMLElement>('[data-testid="app-window"]'), icon: windowApp?.renderIcon(16) }]}
            onPick={() => setMissionOpen(false)}
            onClose={() => setMissionOpen(false)}
          />
        ) : null}

        <Launchpad registry={registry} onOpen={openApp} phone={phone} />

        {phone ? (
          <>
            <AnimatePresence>
              {chatOpen ? (
                <motion.div
                  key="phone-chat"
                  className="vq-pop vq-glass"
                  initial={{ opacity: 0, y: 30 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 30 }}
                  transition={{ type: 'spring', ...S.snappy }}
                >
                  <DesktopAgent apps={registry.apps} variant="popover" />
                </motion.div>
              ) : null}
            </AnimatePresence>
            <MobileTabBar apps={registry.apps} settingsApp={registry.settingsApp} activeAppId={win?.open ? win.appId : null} onOpen={openApp} />
          </>
        ) : (
          <Dock
            apps={registry.apps}
            settingsApp={registry.settingsApp}
            agentApp={agentApp}
            badges={badges}
            activeAppId={win?.open ? win.appId : null}
            runningApp={win?.open ? windowApp : null}
            onOpen={openApp}
            onMissionControl={() => setMissionOpen((v) => !v)}
            missionOpen={missionOpen}
            dashboards={registry.dashboardApps}
          />
        )}

        {canManageDesks ? <DeskEditor opened={deskEditor.open} initialId={deskEditor.id} onClose={() => setDeskEditor({ open: false })} /> : null}
        <AgentCursorLayer />
        <ActionCards />
        <CustomizePanel opened={customize.open} initialTab={customize.tab} onClose={() => setCustomize({ open: false })} apps={registry.apps} />
        <CoachMarks phone={phone} />
      </div>
    </MotionConfig>
  );
}
