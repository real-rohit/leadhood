'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader, Menu, Modal, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  IconAdjustmentsHorizontal,
  IconRoute,
  IconBrandWhatsapp,
  IconBuildingStore,
  IconCheck,
  IconInfoCircle,
  IconLanguage,
  IconLock,
  IconLogout,
  IconMessages,
  IconPackage,
  IconPlugConnected,
  IconSearch,
  IconSettings,
  IconShieldLock,
  IconTerminal2,
  IconToggleRight,
  IconSparkles,
  IconUserCircle,
  IconUsers,
  IconChecklist,
  IconAddressBook,
  IconX,
} from '@tabler/icons-react';
import { BrandMark } from '@/components/branding/AppBranding';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { useSwitchOrganization } from '@/components/layout/OrgSwitcher';
import { hintsForPath } from '@/components/mcp-hints/hints';
import { useT } from '@/i18n/app';
import { APP_LANGUAGE_OPTIONS, type AppLanguage } from '@/i18n/languages';
import { TE_LANGUAGE_QUERY } from '@/i18n/task-engine';
import { TaskEngineService } from '@/services/task-engine.service';
import { resetOrgScopedClientState, useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';
import { SuperAdminUnlockModal, useSuperAdminGate } from '@/components/super-admin-gate/SuperAdminAccess';
import { ControlCenter } from './ControlCenter';
import { NotificationCenter } from './NotificationCenter';
import { useWallpaperTone, type BarTone } from './useWallpaperTone';
import { MenuBarMenus } from './MenuBarMenus';
import { emitDesktop, makeBus, useAgentWorking, type DesktopBusLike } from './bus';
import classes from './menubar.module.css';
import { announcePopover, useCloseOnOtherPopover } from './trayExclusive';
import { useMenubarPrefs, type MenubarPrefs } from './prefs';
import { usePrefsStore } from '../prefs/sync';
import { openCustomize, startTour } from '../customize/events';
import { useAgentIdentity } from '../agent/identity';
import type { MenuBarApp, MenuBarItem, MenuBarMenu } from './types';
import { useMenubarStatus, useNow } from './useMenubarStatus';

export interface DesktopMenuBarProps {
  /** Bold name after the logo (the open app). Defaults to "Desktop". */
  appName?: string;
  /** The open app's menus. Defaults to Go (apps) + Help (MCP prompts for this screen). */
  menus?: MenuBarMenu[];
  /** My preferences (the shell opens the modal that also holds the Desktop mode switch). Default: the settings page. */
  onPreferences?: () => void;
  /** Apps for the default Go menu. */
  apps?: MenuBarApp[];
  /** The core `desktopBus` (openApp / openAgent / closeApp). `vq-desktop` window events are sent either way. */
  bus?: Partial<DesktopBusLike>;
  /** Spotlight icon click; defaults to a `spotlight` event. */
  onSpotlight?: () => void;
  /** Start values for the Control Center switches (else this device's saved ones). */
  initialPrefs?: Partial<MenubarPrefs>;
  /** Force light / dark text. Default: follows the wallpaper under the bar (see useWallpaperTone). */
  tone?: BarTone;
  /**
   * `bar` (default): the 28 px top bar (phones always use it as their status bar).
   * `tray`: no top bar; a compact tray at the bottom-left, on the dock's line: the Leadhood menu
   * (preferences, organisation, language, AI help, lock, sign out), bell, WhatsApp, Quick
   * settings and the clock. Its panels open upward.
   */
  variant?: 'bar' | 'tray';
  /** The agent's presence (face + what it is doing), shown in the tray. */
  presence?: ReactNode;
}

/** macOS menus appear at once (no open animation); a 0 duration is also the reduced-motion value. */
const MENU_OPENS_INSTANTLY = { duration: 0 } as const;

// The AI reads these prompts, so they stay English (same head as McpHintsButton).
const MCP_HEAD = 'Use my Leadhood tools (MCP connector).';

function useDefaultApps(): MenuBarApp[] {
  const { t } = useT();
  return useMemo(
    () => [
      { id: 'inbox', label: t('webDesktopMenubar.app.inbox'), icon: <IconMessages size={16} stroke={1.75} /> },
      { id: 'leads', label: t('webDesktopMenubar.app.leads'), icon: <IconAddressBook size={16} stroke={1.75} /> },
      { id: 'tasks', label: t('webDesktopMenubar.app.tasks'), icon: <IconChecklist size={16} stroke={1.75} /> },
      { id: 'catalog', label: t('webDesktopMenubar.app.catalog'), icon: <IconPackage size={16} stroke={1.75} /> },
      { id: 'team', label: t('webDesktopMenubar.app.team'), icon: <IconUsers size={16} stroke={1.75} /> },
      { id: 'settings', label: t('webDesktopMenubar.app.settings'), icon: <IconSettings size={16} stroke={1.75} /> },
    ],
    [t],
  );
}

/**
 * Desktop OS top bar (28 px, glass). Left: logo menu, app name, app menus. Right: agent status,
 * AI credits, notifications, WhatsApp numbers, language, search, Control Center, clock (opens
 * the Notification Center). Text turns light or dark with the wallpaper under the bar.
 * Below 768 px it is a slim phone status bar: time, app name, bell and Control Center.
 */
export function DesktopMenuBar({ appName, menus, apps, bus: busProp, onSpotlight, initialPrefs, onPreferences, tone: toneProp, variant = 'bar', presence }: DesktopMenuBarProps) {
  const { t, lang, locale } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const mobile = useMediaQuery('(max-width: 767px)', false, { getInitialValueInEffect: true });
  const bus = useMemo(() => makeBus(busProp), [busProp]);
  const defaultApps = useDefaultApps();
  const now = useNow();
  const { prefs, set: setPref } = useMenubarPrefs(initialPrefs);
  // Customize desktop → Menu bar: items the member hid.
  const agentIdentity = useAgentIdentity();
  const hiddenList = usePrefsStore((s) => s.effective.menubar?.hidden);
  const hiddenItems = useMemo(() => new Set<string>(hiddenList ?? []), [hiddenList]);
  const status = useMenubarStatus();
  const working = useAgentWorking();
  const logout = useAuthStore((s) => s.logout);
  const organizations = useAuthStore((s) => s.organizations);
  const currentOrgId = useAuthStore((s) => s.userProfile?.organizationId);
  const loadOrganizations = useAuthStore((s) => s.loadOrganizations);
  const { switchTo, switchingId } = useSwitchOrganization();
  // Same as the classic header: "Super Admin access" (PIN gate) and the System Console.
  const isSuperAdmin = useAuthStore((s) => Boolean(s.userProfile?.isSuperAdmin));
  const checkAuth = useAuthStore((s) => s.checkAuth);
  const gate = useSuperAdminGate();
  const [gateOpen, setGateOpen] = useState(false);

  const barRef = useRef<HTMLElement>(null);
  const tone = useWallpaperTone(barRef, toneProp);
  const [ccOpen, setCcOpen] = useState(false);
  const [ncOpen, setNcOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [orgsOpen, setOrgsOpen] = useState(false);
  const [locked, setLocked] = useState(false);

  const closeCc = useCallback(() => setCcOpen(false), []);
  const closeNc = useCallback(() => setNcOpen(false), []);
  // One popover at a time: Quick settings, notifications and the brand menu close each other.
  useEffect(() => {
    if (ccOpen) announcePopover('quick-settings');
  }, [ccOpen]);
  useEffect(() => {
    if (ncOpen) announcePopover('notifications');
  }, [ncOpen]);
  useCloseOnOtherPopover('quick-settings', ccOpen, closeCc);
  useCloseOnOtherPopover('notifications', ncOpen, closeNc);
  const name = appName || t('webDesktopMenubar.desktop');

  const adminItems: MenuBarItem[] = [
    ...(gate
      ? [{ id: 'super-admin-access', label: t('webSuperAdminGate.button'), icon: <IconShieldLock size={16} stroke={1.75} />, onSelect: () => setGateOpen(true) }]
      : []),
    ...(isSuperAdmin
      ? [
          {
            id: 'system-console',
            label: t('webWork.shell.systemConsole'),
            icon: <IconTerminal2 size={16} stroke={1.75} />,
            onSelect: () => {
              setActiveOrgId(null);
              void checkAuth({ platformMode: true }).then(() => {
                resetOrgScopedClientState();
                router.push('/admin');
              });
            },
          },
        ]
      : []),
  ];

  const brandMenu: MenuBarMenu = {
    id: 'brand',
    label: t('webDesktopMenubar.brand'),
    items: [
      { id: 'about', label: t('webDesktopMenubar.about'), icon: <IconInfoCircle size={16} stroke={1.75} />, onSelect: () => setAboutOpen(true) },
      { id: 'd1', divider: true },
      { id: 'prefs', label: t('webDesktopMenubar.prefs'), icon: <IconUserCircle size={16} stroke={1.75} />, onSelect: () => (onPreferences ? onPreferences() : router.push('/dashboard/settings')) },
      {
        id: 'switch-org',
        label: t('webDesktopMenubar.switchOrg'),
        icon: <IconBuildingStore size={16} stroke={1.75} />,
        onSelect: () => {
          setOrgsOpen(true);
          if (!organizations.length) void loadOrganizations?.();
        },
      },
      ...adminItems,
      { id: 'd2', divider: true },
      {
        id: 'lock',
        label: t('webDesktopMenubar.lock'),
        icon: <IconLock size={16} stroke={1.75} />,
        onSelect: () => {
          setLocked(true);
          emitDesktop({ type: 'lock' });
        },
      },
      {
        id: 'logout',
        label: t('webDesktopMenubar.logout'),
        icon: <IconLogout size={16} stroke={1.75} />,
        onSelect: () => {
          logout();
          router.replace('/login');
        },
      },
    ],
  };

  const defaultMenus = useMemo<MenuBarMenu[]>(() => {
    const hints = hintsForPath(pathname ?? '', null) ?? [];
    const helpItems: MenuBarItem[] = hints.slice(0, 6).map((hint) => ({
      id: `hint-${hint.id}`,
      label: t(`webMcpHints.hint.${hint.id}` as Parameters<typeof t>[0]),
      icon: <IconPlugConnected size={16} stroke={1.75} />,
      onSelect: () => {
        const prompt = `${MCP_HEAD}\n${hint.prompt}\nTools to use: ${hint.tools.join(', ')}.`;
        void navigator.clipboard?.writeText(prompt).then(
          () => notifications.show({ color: 'success', message: t('webDesktopMenubar.promptCopied') }),
          () => undefined,
        );
      },
    }));
    return [
      {
        id: 'go',
        label: t('webDesktopMenubar.go'),
        items: [
          { id: 'agent', label: t('webDesktopMenubar.askAgent'), icon: <IconSparkles size={16} stroke={1.75} />, onSelect: () => bus.openAgent() },
          { id: 'go-d', divider: true },
          ...(apps ?? defaultApps).map((app) => ({ id: `app-${app.id}`, label: app.label, icon: app.icon, onSelect: () => bus.openApp(app.id) })),
        ],
      },
      {
        id: 'help',
        label: t('webDesktopMenubar.help'),
        items: [
          { id: 'help-agent', label: t('webDesktopMenubar.askAgent'), icon: <IconSparkles size={16} stroke={1.75} />, onSelect: () => bus.openAgent() },
          { id: 'help-d', divider: true },
          helpItems.length
            ? { id: 'help-ai', label: t('webDesktopMenubar.helpAi'), icon: <IconPlugConnected size={16} stroke={1.75} />, submenu: helpItems }
            : { id: 'help-none', label: t('webDesktopMenubar.helpNone'), disabled: true },
        ],
      },
    ];
  }, [pathname, t, apps, defaultApps, bus]);

  const appMenu: MenuBarMenu = {
    id: 'app',
    label: name,
    items: [
      { id: 'app-agent', label: t('webDesktopMenubar.askAgent'), icon: <IconSparkles size={16} stroke={1.75} />, onSelect: () => bus.openAgent() },
      { id: 'app-d', divider: true },
      { id: 'app-close', label: t('webDesktopMenubar.closeApp', { name }), icon: <IconX size={16} stroke={1.75} />, shortcut: 'Ctrl+W', onSelect: () => bus.closeApp() },
    ],
  };
  const allMenus = [brandMenu, appMenu, ...(menus ?? defaultMenus)];

  const setLanguage = async (language: AppLanguage) => {
    try {
      const info = await TaskEngineService.setMyLanguage(language);
      queryClient.setQueryData(TE_LANGUAGE_QUERY, info);
    } catch {
      notifications.show({ color: 'danger', message: t('app.tryAgain') });
    }
  };

  const timeText = now ? now.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : '';
  const dateText = now ? now.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }) : '';

  const credits = status.credits;
  const creditsLeftPct = credits && !credits.unlimited ? Math.max(0, 100 - Math.round(credits.usedPct ?? 0)) : 100;
  const creditsTone = credits?.exhausted ? 'danger' : credits?.warning ? 'caution' : 'ok';
  const agentState = !status.agent?.enabled ? 'off' : working ? 'working' : 'idle';
  const agentLabel = t(agentState === 'working' ? 'webDesktopMenubar.agentWorking' : agentState === 'idle' ? 'webDesktopMenubar.agentIdle' : 'webDesktopMenubar.agentOff');

  const clock = (
    <UnstyledButton
      className={`${classes.status} ${classes.clock}`}
      onClick={() => {
        setCcOpen(false);
        setNcOpen((v) => !v);
      }}
      aria-label={t('webDesktopMenubar.clock')}
      aria-expanded={ncOpen}
      data-testid="menubar-clock"
    >
      {!mobile ? <span className={classes.date}>{dateText}</span> : null}
      <span className={classes.time}>{timeText}</span>
    </UnstyledButton>
  );

  const extras = (
    <>
      {gate && gateOpen ? <SuperAdminUnlockModal status={gate} onClose={() => setGateOpen(false)} /> : null}
      <Modal opened={aboutOpen} onClose={() => setAboutOpen(false)} centered size="sm" title={t('webDesktopMenubar.about')}>
        <Stack align="center" gap="sm">
          <BrandMark size={48} />
          <Text size="sm" ta="center">{t('webDesktopMenubar.aboutBody')}</Text>
        </Stack>
      </Modal>

      <Modal opened={orgsOpen} onClose={() => setOrgsOpen(false)} centered size="sm" title={t('webDesktopMenubar.switchOrgTitle')}>
        <Stack gap={4}>
          {organizations.length ? (
            organizations.map((org) => (
              <UnstyledButton
                key={org.id}
                className={classes.orgRow}
                data-current={org.id === currentOrgId || undefined}
                disabled={!!switchingId}
                onClick={async () => {
                  if (org.id === currentOrgId) return setOrgsOpen(false);
                  if (await switchTo(org.id)) setOrgsOpen(false);
                }}
              >
                <IconBuildingStore size={18} />
                <span className={classes.itemLabel}>{org.name}</span>
                {switchingId === org.id ? <Loader size="xs" /> : org.id === currentOrgId ? <IconCheck size={16} stroke={1.75} /> : null}
              </UnstyledButton>
            ))
          ) : (
            <Text size="sm" c="dimmed">{t('webDesktopMenubar.noOrgs')}</Text>
          )}
        </Stack>
      </Modal>

      {locked ? (
        <div className={classes.lock} role="dialog" aria-modal="true" aria-label={t('webDesktopMenubar.locked')} data-testid="lock-screen">
          <BrandMark size={56} showName={false} />
          <span className={classes.lockTime}>{timeText}</span>
          <span className={classes.lockDate}>{now?.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          <button type="button" className={classes.lockButton} onClick={() => setLocked(false)} autoFocus>
            <IconLock size={18} /> {t('webDesktopMenubar.unlock')}
          </button>
        </div>
      ) : null}
    </>
  );

  // Phones use the tray too (no top bar anywhere, owner 2026-11-13); the shell shows it at the top of the Apps screen.
  const tray = variant === 'tray';
  const helpMenu = defaultMenus.find((m) => m.id === 'help');
  const trayMenu: MenuBarMenu = {
    id: 'brand',
    label: t('webDesktopMenubar.brand'),
    items: [
      ...brandMenu.items.slice(0, brandMenu.items.findIndex((it) => it.id === 'd2')),
      {
        id: 'language',
        label: t('webDesktopMenubar.language'),
        icon: <IconLanguage size={16} stroke={1.75} />,
        submenu: APP_LANGUAGE_OPTIONS.map((o) => ({ id: `lang-${o.value}`, label: o.label, checked: lang === o.value, onSelect: () => void setLanguage(o.value) })),
      },
      { id: 'customize', label: t('webDesktopCustomize.menu.customize'), icon: <IconAdjustmentsHorizontal size={16} stroke={1.75} />, onSelect: () => openCustomize() },
      { id: 'tour', label: t('webDesktopCustomize.menu.tour'), icon: <IconRoute size={16} stroke={1.75} />, onSelect: () => startTour(true) },
      ...(helpMenu ? helpMenu.items.filter((it) => it.id === 'help-ai' || it.id === 'help-none') : []),
      { id: 'd3', divider: true },
      ...brandMenu.items.slice(brandMenu.items.findIndex((it) => it.id === 'd2') + 1),
    ],
  };

  const panels = (
    <>
      <ControlCenter opened={ccOpen} onClose={closeCc} prefs={prefs} setPref={setPref} anchor={tray ? 'tray' : 'bar'} />
      <NotificationCenter opened={ncOpen} onClose={closeNc} now={now} anchor={tray ? 'tray' : 'bar'} />
    </>
  );

  if (tray) {
    return (
      <>
        <div ref={barRef as React.RefObject<HTMLDivElement>} className={`${classes.bar} ${classes.tray}`} data-tone={tone} data-mobile={mobile || undefined} data-testid="desktop-tray">
          <MenuBarMenus
            ariaLabel={t('webDesktopMenubar.bar')}
            menus={[trayMenu]}
            renderTrigger={(menu) => (
              <span className={classes.logo} aria-label={menu.label} data-testid="tray-brand">
                <BrandMark size={18} showName={false} />
              </span>
            )}
          />
          <span className={classes.traySep} aria-hidden />
          {presence && !hiddenItems.has('agent') ? (
            <UnstyledButton onClick={() => bus.openAgent()} aria-label={t('webDesktopLife.trayLabel', { agent: agentIdentity.name })} data-testid="tray-presence" style={{ minWidth: 0, maxWidth: 360 }}>
              {presence}
            </UnstyledButton>
          ) : null}
          {!hiddenItems.has('bell') ? (
            <span className={classes.bell} data-dnd={prefs.dnd || undefined}>
              <NotificationBell />
            </span>
          ) : null}
          {status.whatsapp && !hiddenItems.has('whatsapp') ? (
            <StatusTip label={status.whatsapp.all ? t('webDesktopMenubar.whatsapp', { on: status.whatsapp.on, all: status.whatsapp.all }) : t('webDesktopMenubar.whatsappNone')} position="top">
              <UnstyledButton
                className={classes.status}
                onClick={() => bus.openApp('whatsapp')}
                aria-label={status.whatsapp.all ? t('webDesktopMenubar.whatsapp', { on: status.whatsapp.on, all: status.whatsapp.all }) : t('webDesktopMenubar.whatsappNone')}
                data-testid="menubar-whatsapp"
              >
                <IconBrandWhatsapp size={16} stroke={1.75} className={classes.waIcon} data-all-on={status.whatsapp.all > 0 && status.whatsapp.on === status.whatsapp.all ? true : undefined} />
                <span className={classes.count}>
                  {status.whatsapp.on}/{status.whatsapp.all}
                </span>
              </UnstyledButton>
            </StatusTip>
          ) : null}
          <StatusTip label={t('webDesktopMenubar.controlCenter')} disabled={ccOpen} position="top">
            <UnstyledButton
              className={classes.status}
              onClick={() => {
                setNcOpen(false);
                setCcOpen((v) => !v);
              }}
              aria-label={t('webDesktopMenubar.controlCenter')}
              aria-expanded={ccOpen}
              data-testid="menubar-control-center"
            >
              <IconToggleRight size={17} stroke={1.75} />
            </UnstyledButton>
          </StatusTip>
          {!hiddenItems.has('clock') ? (
          <UnstyledButton
            className={`${classes.status} ${classes.clock} ${classes.trayClock}`}
            onClick={() => {
              setCcOpen(false);
              setNcOpen((v) => !v);
            }}
            aria-label={t('webDesktopMenubar.clock')}
            aria-expanded={ncOpen}
            data-testid="menubar-clock"
          >
            <span className={classes.time}>{timeText}</span>
            <span className={classes.date}>{dateText}</span>
          </UnstyledButton>
          ) : null}
        </div>
        {panels}
        {extras}
      </>
    );
  }

  return (
    <>
      <header ref={barRef} className={classes.bar} data-mobile={mobile || undefined} data-tone={tone} data-testid="desktop-menubar">
        <div className={classes.left}>
          {mobile ? (
            <>
              {clock}
              <span className={classes.mobileName}>{name}</span>
            </>
          ) : (
            <MenuBarMenus
              ariaLabel={t('webDesktopMenubar.bar')}
              menus={allMenus}
              renderTrigger={(menu, i) =>
                i === 0 ? (
                  <span className={classes.logo} aria-label={menu.label}>
                    <BrandMark size={16} showName={false} />
                  </span>
                ) : i === 1 ? (
                  <span className={classes.appName} data-testid="menubar-app-name">{menu.label}</span>
                ) : (
                  menu.label
                )
              }
            />
          )}
        </div>

        <div className={classes.right}>
          {!mobile ? (
            <>
              <StatusTip label={agentLabel}>
                <UnstyledButton className={classes.status} onClick={() => bus.openAgent()} aria-label={agentLabel} data-testid="menubar-agent">
                  <IconSparkles size={16} stroke={1.75} />
                  <span className={classes.agentDot} data-state={agentState} />
                </UnstyledButton>
              </StatusTip>

              {credits?.enabled !== false && credits ? (
                <StatusTip label={credits.unlimited ? t('webDesktopMenubar.creditsUnlimited') : t('webDesktopMenubar.credits', { left: Math.floor(credits.left ?? 0).toLocaleString(locale) })}>
                  <UnstyledButton
                    className={classes.status}
                    onClick={() => router.push('/dashboard/settings/billing#ai-credits')}
                    aria-label={credits.unlimited ? t('webDesktopMenubar.creditsUnlimited') : t('webDesktopMenubar.credits', { left: Math.floor(credits.left ?? 0).toLocaleString(locale) })}
                    data-testid="menubar-credits"
                  >
                    <span className={classes.meter} data-tone={creditsTone}>
                      <span className={classes.meterFill} style={{ width: `${creditsLeftPct}%` }} />
                    </span>
                  </UnstyledButton>
                </StatusTip>
              ) : null}
            </>
          ) : null}

          <span className={classes.bell} data-dnd={prefs.dnd || undefined}>
            <NotificationBell />
          </span>

          {!mobile ? (
            <>
              {status.whatsapp ? (
                <StatusTip
                  label={status.whatsapp.all ? t('webDesktopMenubar.whatsapp', { on: status.whatsapp.on, all: status.whatsapp.all }) : t('webDesktopMenubar.whatsappNone')}
                >
                  <UnstyledButton
                    className={classes.status}
                    onClick={() => bus.openApp('whatsapp')}
                    aria-label={status.whatsapp.all ? t('webDesktopMenubar.whatsapp', { on: status.whatsapp.on, all: status.whatsapp.all }) : t('webDesktopMenubar.whatsappNone')}
                    data-testid="menubar-whatsapp"
                  >
                    <IconBrandWhatsapp size={16} stroke={1.75} className={classes.waIcon} data-all-on={status.whatsapp.all > 0 && status.whatsapp.on === status.whatsapp.all ? true : undefined} />
                    <span className={classes.count}>
                      {status.whatsapp.on}/{status.whatsapp.all}
                    </span>
                  </UnstyledButton>
                </StatusTip>
              ) : null}

              <Menu position="bottom-end" offset={2} withinPortal width={200} transitionProps={MENU_OPENS_INSTANTLY} classNames={{ dropdown: classes.mDropdown, item: classes.mItem, label: classes.section }}>
                <Menu.Target>
                  <UnstyledButton className={classes.status} aria-label={t('webDesktopMenubar.language')} data-testid="menubar-language">
                    <IconLanguage size={16} stroke={1.75} />
                  </UnstyledButton>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>{t('webDesktopMenubar.language')}</Menu.Label>
                  {APP_LANGUAGE_OPTIONS.map((o) => (
                    <Menu.Item key={o.value} onClick={() => void setLanguage(o.value)} leftSection={<span className={classes.itemCheck}>{lang === o.value ? <IconCheck size={12} stroke={2.5} /> : null}</span>}>
                      {o.label}
                    </Menu.Item>
                  ))}
                </Menu.Dropdown>
              </Menu>

              <StatusTip label={t('webDesktopMenubar.search')}>
                <UnstyledButton className={classes.status} onClick={() => (onSpotlight ? onSpotlight() : emitDesktop({ type: 'spotlight' }))} aria-label={t('webDesktopMenubar.search')} data-testid="menubar-search">
                  <IconSearch size={16} stroke={1.75} />
                </UnstyledButton>
              </StatusTip>
            </>
          ) : null}

          <StatusTip label={t('webDesktopMenubar.controlCenter')} disabled={ccOpen}>
            <UnstyledButton
              className={classes.status}
              onClick={() => {
                setNcOpen(false);
                setCcOpen((v) => !v);
              }}
              aria-label={t('webDesktopMenubar.controlCenter')}
              aria-expanded={ccOpen}
              data-testid="menubar-control-center"
            >
              <IconToggleRight size={17} stroke={1.75} />
            </UnstyledButton>
          </StatusTip>

          {!mobile ? clock : null}
        </div>
      </header>

      {panels}
      {extras}
    </>
  );
}

function StatusTip({ label, children, disabled, position = 'bottom' }: { label: string; children: ReactNode; disabled?: boolean; position?: 'top' | 'bottom' }) {
  return (
    <Tooltip label={label} position={position} offset={6} openDelay={600} disabled={disabled} classNames={{ tooltip: classes.tip }}>
      {children}
    </Tooltip>
  );
}
