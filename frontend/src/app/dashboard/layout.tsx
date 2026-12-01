'use client';

import { AiCreditsBanner } from '@/components/billing/AiCreditsBanner';
import { AiSpendWidget } from '@/components/billing/AiSpendWidget';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import React, { Suspense, useEffect, useState } from 'react';
import {
  AppShell,
  Burger,
  Group,
  Button,
  Text,
  Stack,
  Center,
  Loader,
  Container,
  Avatar,
  ActionIcon,
  Tooltip,
  ScrollArea,
  Divider,
} from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { useTrackBackNav } from '@/hooks/useBackNav';
import { notifications } from '@mantine/notifications';
import {
  IconSettings,
  IconLayoutSidebar,
  IconAdjustmentsHorizontal,
  IconDeviceDesktop,
  IconSparkles,
  IconHistory,
} from '@tabler/icons-react';
import api from '@/utils/api';
import getSocket, { connectSocket } from '@/utils/socket';
import { resetOrgScopedClientState, useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';
import { useApiActivityStore } from '@/store/api-activity.store';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { isAllowedNavPath, defaultPathForAllowedNav } from '@/utils/nav-sections';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { McpHintsButton } from '@/components/mcp-hints/McpHintsButton';
import { PasskeyHeaderButton } from '@/components/passkeys/PasskeyHeaderButton';
import { GuideVideosButton } from '@/components/guide-videos/GuideVideosButton';
import { OrgSwitcher } from '@/components/layout/OrgSwitcher';
import { BrandMark, useAppBranding } from '@/components/branding/AppBranding';
import { TrialBanner } from '@/components/onboarding/TrialBanner';
import { TrialLockScreen } from '@/components/onboarding/TrialLockScreen';
import { AgentTourModal } from '@/components/onboarding/AgentTourModal';
import { SignupBriefModal } from '@/components/onboarding/SignupBriefModal';

/** Leadhood skips VentaIQ's AI-salesperson onboarding (business brief, agent tour, welcome screens). */
const SHOW_VENTAIQ_ONBOARDING = false;
import { WebMcpBridge } from '@/components/webmcp/WebMcpBridge';
import { AssistantNudgeListener } from '@/components/assistant/AssistantNudgeListener';
import { AgentPanelHost } from '@/components/assistant/panel/AgentPanelHost';
import { applyMotionSetting } from '@/components/assistant/motion';
import { setSoundsEnabled } from '@/components/assistant/sounds';
import { AGENT_HOME_SEEN_KEY } from '@/services/assistant.service';
import { MyPreferencesModal } from '@/components/settings/MyPreferencesModal';
import { useT } from '@/i18n/app';
import { SuperAdminAccessButton, SuperAdminElevationBanner } from '@/components/super-admin-gate/SuperAdminAccess';
import { OpenAsOrgBanner } from '@/components/platform-control/OpenAsOrgBanner';
import { DesktopBanners } from '@/components/desktop/DesktopBanners';
import { WelcomeScreens } from '@/components/platform-onboarding/WelcomeScreens';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useAppRegistry } from '@/components/desktop/useAppRegistry';

/** VentaIQ's trial / setup banner, AI-credit chip, passkey and MCP buttons stay off in Leadhood, even with the full menu. */
const HIDE_VENTAIQ_CHROME = true;
import { usePrefsStore } from '@/components/desktop/prefs/sync';
import { isDesktopModeStored, rememberFirstPaint, setDesktopModeEnabled, useDesktopModeEnabled, useDesktopStore } from '@/components/desktop/desktopStore';
import { useDesktopPrefsSync } from '@/components/desktop/prefs/sync';
import { useScreenViews } from '@/hooks/useScreenViews';
import { DesktopShell } from '@/components/desktop/DesktopShell';

const NavHeader = ({ children }: { children: React.ReactNode }) => (
  <Text
    size="10px"
    fw={600}
    style={{
      color: 'var(--color-text-muted)',
      letterSpacing: '0.12em',
      textTransform: 'uppercase',
      paddingLeft: '12px',
      marginBottom: '8px',
      marginTop: '8px',
    }}
  >
    {children}
  </Text>
);

/** Sets the browser tab title; a component because the layout returns early while loading. */
function TabTitle({ title }: { title: string | null }) {
  useEffect(() => {
    document.title = title ? `${title} · Leadhood` : 'Leadhood';
  }, [title]);
  return null;
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const apiBusy = useApiActivityStore((state) => state.pendingRequests > 0);

  const [opened, { toggle }] = useDisclosure(false);
  const [desktopOpened, { toggle: toggleDesktop, close: closeDesktop }] = useDisclosure(true);
  const formsNavClosed = React.useRef(false);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [openEscalations, setOpenEscalations] = useState(0);
  const [openTasks, setOpenTasks] = useState(0);
  
  const { isAuthenticated, authLoading, userProfile, checkAuth, logout, setAuthLoading } = useAuthStore();
  const activeOrgId = userProfile?.organizationId;
  const [prefsOpen, setPrefsOpen] = useState(false);
  const { hasPermission, isAgent, canNav, allowedNavSections } = usePermissions();
  // Desktop mode preferences (switch, dock, look, widgets…) live on the server, cached here.
  useDesktopPrefsSync(isAuthenticated && !!userProfile?.id && !!activeOrgId);
  // Desktop mode (beta): a per-member switch in My Preferences, off by default.
  const desktopMode = useDesktopModeEnabled();
  /** The saved Desktop switch is known (server prefs loaded or failed): before that, desktopMode reads false. */
  const prefsKnown = usePrefsStore((s) => s.synced || s.status === 'error');
  // Desktop mode off: forget the wallpaper first paint so the classic app never loads dark.
  useEffect(() => {
    // Read the switch itself: on the hydration pass desktopMode is still the server's false.
    if (userProfile?.id && !isDesktopModeStored(userProfile.id)) rememberFirstPaint(null);
  }, [userProfile?.id, desktopMode]);
  
  const router = useRouter();
  const pathname = usePathname();
  useTrackBackNav();
  // App usage (owner page): which screen is open and for how long; route pattern only.
  const deskWindowShowing = useDesktopStore((s) => !!s.window?.open && !s.window.minimized);
  useScreenViews({
    pathname,
    desktop: desktopMode,
    desktopWindowShowing: deskWindowShowing,
    enabled: isAuthenticated && !!userProfile?.id && !!activeOrgId,
  });

  useEffect(() => {
    // Only the form builder needs the full width; the forms list keeps the sidebar.
    const onForms = pathname.startsWith('/dashboard/operations/forms/builder');
    if (onForms && !formsNavClosed.current) {
      closeDesktop();
      formsNavClosed.current = true;
    }
    if (!onForms) formsNavClosed.current = false;
  }, [pathname, closeDesktop]);
  const isMobile = useMediaQuery('(max-width: 48em)');
  const vastuEditor = pathname.startsWith('/dashboard/vastu/');

  useEffect(() => {
    const hasToken = typeof window !== 'undefined' && !!localStorage.getItem('accessToken');
    if (!isAuthenticated) {
      checkAuth();
    } else {
      setAuthLoading(false);
    }

    // Generous fallback timeout (15s); never prematurely bounce users with active tokens
    const strictTimeout = setTimeout(() => {
      if (!hasToken) {
        setAuthLoading(false);
      }
    }, 15000);
    
    return () => clearTimeout(strictTimeout);
  }, [pathname, isAuthenticated, checkAuth, setAuthLoading]);

  useEffect(() => {
    if (isAuthenticated && userProfile && userProfile.isSuperAdmin && !userProfile.organizationId) {
      router.replace('/admin');
    }
  }, [isAuthenticated, userProfile, router]);

  // Route-level RBAC guard: redirect users away from sections they cannot
  // access if they navigate directly by URL (agents hitting automation/
  // settings/catalog pages). Only runs once the profile is loaded.
  useEffect(() => {
    if (!isAuthenticated || !userProfile) return;

    // Leadhood opens straight into Prospecting (Hunts).
    if (pathname === '/dashboard' && userProfile.organizationId) {
      router.replace('/dashboard/prospecting');
      return;
    }

    // AI Agent on: the first open of /dashboard in this browser session goes to the agent.
    // (Desktop mode: Veda already sits in the middle of the desktop and brings the morning brief there;
    // wait for the saved switch, else a fresh login redirected here and the desktop then opened the
    // AI Agent page as a window over Veda.)
    if (pathname === '/dashboard' && userProfile.appConfig?.aiAgent && !desktopMode && prefsKnown && !isDesktopModeStored(userProfile.id)) {
      let seen = true;
      try {
        seen = sessionStorage.getItem(AGENT_HOME_SEEN_KEY) === '1';
        if (!seen) sessionStorage.setItem(AGENT_HOME_SEEN_KEY, '1');
      } catch {
        seen = true;
      }
      if (!seen) {
        router.replace('/dashboard/agent');
        return;
      }
    }

    const workflowPrefixes = [
      '/dashboard/approvals',
      '/dashboard/playground',
      '/dashboard/ai-metrics',
      '/dashboard/ai-tuneup',
      '/dashboard/ai-tests',
      '/dashboard/ai-training',
      '/dashboard/ai-compare',
    ];
    const productPrefixes = ['/dashboard/catalogs', '/dashboard/categories'];
    const needsMarketing =
      pathname.startsWith('/dashboard/marketing-materials') ||
      pathname.startsWith('/dashboard/social') ||
      pathname.startsWith('/dashboard/website');
    // Block journeys are part of "Mera kaam" too (a worker looks up a block).
    const isBlockJourney = pathname.startsWith('/dashboard/operations/blocks');
    const needsOperations =
      pathname.startsWith('/dashboard/operations') &&
      !(isBlockJourney && canNav('my-work'));

    const needsWorkflows = workflowPrefixes.some((p) => pathname.startsWith(p));
    // Settings → Passkeys is everyone's own (sign-in, developer setup approval).
    const needsSettings =
      pathname.startsWith('/dashboard/settings') && !pathname.startsWith('/dashboard/settings/passkeys');
    const needsProducts = productPrefixes.some((p) => pathname.startsWith(p));
    const isManagerRole = userProfile.role === 'manager';
    const isTeamSettingsPath = pathname.startsWith(
      '/dashboard/settings/organization/team',
    );
    // Managers also own lead routing rules (Settings → Lead Routing).
    const isLeadRoutingPath = pathname.startsWith('/dashboard/settings/lead-routing');
    const canAccessSettingsPath =
      hasPermission(Permission.MANAGE_SETTINGS) ||
      (isManagerRole && (isTeamSettingsPath || isLeadRoutingPath));

    const canViewOperations =
      (hasPermission(Permission.VIEW_OPERATIONS) ||
        hasPermission(Permission.MANAGE_OPERATIONS)) &&
      canNav('operations');

    const blocked =
      !isAllowedNavPath(pathname, allowedNavSections) ||
      (needsWorkflows && !hasPermission(Permission.MANAGE_WORKFLOWS)) ||
      (needsOperations && !canViewOperations) ||
      (needsSettings && !canAccessSettingsPath) ||
      // Owner/admin always; managers and agents only when granted on the Team page.
      (needsProducts && !hasPermission(Permission.MANAGE_PRODUCTS)) ||
      (needsMarketing && !hasPermission(Permission.MANAGE_MARKETING));

    if (blocked) {
      router.replace(defaultPathForAllowedNav(allowedNavSections));
    }
  }, [isAuthenticated, userProfile, pathname, hasPermission, isAgent, canNav, allowedNavSections, router, desktopMode, prefsKnown]);

  // Badges belong to the active org: re-run (and re-subscribe on the new socket) on a switch.
  useEffect(() => {
    if (isAuthenticated) {
      setPendingApprovals(0);
      setOpenEscalations(0);
      setOpenTasks(0);
      connectSocket();
      const socket = getSocket();

      // Approval Inbox is an automation surface (manage_workflows). Skip the
      // fetch for roles without access (e.g. agents) so we don't trigger a 403.
      if (hasPermission(Permission.MANAGE_WORKFLOWS) && canNav('automation')) {
        api.get('/v1/approvals').then((res: any) => {
          setPendingApprovals(res.length);
        }).catch((err: any) => console.error('Failed to fetch approvals:', err));
      }

      api.get('/admin/escalations/counts').then((res: any) => {
        setOpenEscalations(res?.needs_agent ?? 0);
      }).catch(() => {
        api.get('/admin/escalations/summary').then((res: any) => {
          setOpenEscalations(res?.needsAgent ?? res?.openNow ?? 0);
        }).catch((err: any) => console.error('Failed to fetch escalations summary:', err));
      });

      // Tasks badge = today + overdue across every Tasks tab (agents: their own), same as the Tasks page.
      const fetchTaskBadge = () => {
        const isOwner = ['owner', 'admin', 'manager'].includes(userProfile?.role || '');
        api
          .get('/tasks/board', { tab: 'agent', mine: isOwner ? undefined : 'true' })
          .then((res: any) => {
            const tabs = res?.tabs ?? {};
            setOpenTasks(
              (tabs.agent ?? 0) +
                (tabs.delegation ?? tabs.office ?? 0) +
                (tabs.fms ?? 0) +
                (tabs.checklist ?? 0) +
                (tabs.help_slip ?? 0),
            );
          })
          .catch((err: any) => console.error('Failed to fetch tasks board:', err));
      };
      fetchTaskBadge();

      // Clear sticky realtime escalation toasts (autoClose: false) from prior sessions.
      // Form save / error toasts elsewhere still use notifications.show normally.
      notifications.clean();

      const handleApprovalCreated = () => {
        setPendingApprovals(prev => prev + 1);
      };

      socket.on('approval_request_created', handleApprovalCreated);

      // Trailing debounce: a burst of task:updated (bulk changes) costs one summary fetch.
      let refreshTimer: ReturnType<typeof setTimeout> | null = null;
      const refreshTasks = () => {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          refreshTimer = null;
          fetchTaskBadge();
        }, 2000);
      };
      socket.on('task:updated', refreshTasks);

      return () => {
        socket.off('approval_request_created', handleApprovalCreated);
        socket.off('task:updated', refreshTasks);
        if (refreshTimer) clearTimeout(refreshTimer);
      };
    }
    // Subscribe once per session and org; the permission helpers change identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, activeOrgId]);

  useEffect(() => {
    const onLocked = () => {
      useAuthStore.getState().refreshProfile();
    };
    window.addEventListener('trial-locked', onLocked);
    return () => window.removeEventListener('trial-locked', onLocked);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || userProfile?.isSuperAdmin) return;
    let cancelled = false;
    import('@/services/onboarding.service').then(({ OnboardingService }) =>
      OnboardingService.getStatus()
        .then(() => {
          if (!cancelled) return useAuthStore.getState().refreshProfile();
        })
        .catch(() => undefined),
    );
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, userProfile?.isSuperAdmin]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hasToken = !!localStorage.getItem('accessToken');
    if (!authLoading && !isAuthenticated && !hasToken) {
      // Keep a chat link (bot review card, alert) and the developer setup approval link through the login.
      const here = `${window.location.pathname}${window.location.search}`;
      const keep = here.startsWith('/dashboard/inbox?') || here.startsWith('/dashboard/developer-device');
      router.replace(keep ? `/login?next=${encodeURIComponent(here)}` : '/login');
    }
  }, [authLoading, isAuthenticated, router]);

  // Every app (sidebar, Desktop dock, Launchpad) with its permission checks: components/desktop/useAppRegistry.
  // Hooks must run before the early returns below (React error #310 otherwise).
  const registry = useAppRegistry();
  const { t } = useT();
  // White-label CRM: the business's own name and logo on its own app domain.
  const { branding: appBranding } = useAppBranding();
  const histAccess = useMyAccess();
  // The member's Animations and Sounds switches (Team → member → Phone & app). The --motion-*
  // CSS variables follow <html data-vq-motion>; the OS "reduce motion" setting still wins.
  const agentMotion = userProfile?.appConfig?.aiAgentMotion;
  const agentSounds = userProfile?.appConfig?.aiAgentSounds === true;
  useEffect(() => {
    applyMotionSetting(agentMotion);
    return () => applyMotionSetting(null);
  }, [agentMotion]);
  useEffect(() => {
    setSoundsEnabled(agentSounds);
    return () => setSoundsEnabled(false);
  }, [agentSounds]);
  if (authLoading) {
    return (
      <Center className="vq-boot" style={{ width: '100vw', height: '100vh', background: 'var(--vq-first-paint, var(--color-bg-page))' }}>
        <Stack align="center" gap="md">
          <BrandMark size={44} />
          <Loader color="caution" size="sm" type="oval" />
          <Text size="sm" c="dimmed">
            {t('webWork.shell.loadingWorkspace')}
          </Text>
        </Stack>
      </Center>
    );
  }

  if (!isAuthenticated) {
    const hasToken = typeof window !== 'undefined' && !!localStorage.getItem('accessToken');
    if (hasToken) {
      return (
        <Center style={{ width: '100vw', height: '100vh', background: 'var(--color-bg-page)' }}>
          <Stack align="center" gap="md">
            <BrandMark size={44} showName={false} />
            <Text size="sm" c="dimmed">
              {t('webWork.shell.reconnecting')}
            </Text>
            <Group gap="xs">
              <Button size="xs" variant="light" color="primary" onClick={() => checkAuth()}>
                {t('app.retry')}
              </Button>
              <Button
                size="xs"
                variant="subtle"
                color="neutral"
                onClick={() => {
                  logout();
                  router.push('/login');
                }}
              >
                {t('webWork.shell.signInAgain')}
              </Button>
            </Group>
          </Stack>
        </Center>
      );
    }
    return null; // Will redirect to login via the useEffect above
  }

  const subscriptionLocked =
    userProfile?.onboardingSummary?.locked ||
    userProfile?.subscription?.status === 'expired' ||
    userProfile?.subscription?.status === 'suspended' ||
    userProfile?.subscription?.status === 'pending_payment';

  if (subscriptionLocked && !userProfile?.isSuperAdmin) {
    return (
      <TrialLockScreen
        onLogout={() => {
          logout();
          router.push('/login');
        }}
      />
    );
  }

  const {
    agentLink,
    navLinks,
    automationLinks,
    dashboardLinks,
    operationsSections,
    operationsLinks,
    canViewOperations,
    canManageSettings,
    canOpenTeamSettings,
    fmsBlockers,
    opsSectionLabel,
  } = registry;

  // Browser tab title = the open page's menu name ("Inbox · Leadhood"), so many open tabs are
  // told apart. Longest matching menu link wins; pages outside the menu show plain "Leadhood".
  const pageTitle = (() => {
    let best: { href: string; label: string } | null = null;
    for (const link of [...navLinks, ...automationLinks, ...dashboardLinks, ...operationsLinks]) {
      const hit = link.href === '/dashboard' ? pathname === '/dashboard' : pathname === link.href || pathname.startsWith(`${link.href}/`);
      if (hit && (!best || link.href.length > best.href.length)) best = { href: link.href, label: link.label };
    }
    return best?.label ?? null;
  })();

  const getNavLinkStyle = (isActive: boolean) => {
    return {
      root: {
        borderRadius: '10px',
        fontWeight: isActive ? 600 : 500,
        transition:
          'background-color var(--motion-effects-fast) var(--motion-curve-standard), color var(--motion-effects-fast) var(--motion-curve-standard)',
        backgroundColor: isActive ? 'var(--color-action-primary)' : 'transparent',
        border: '1px solid transparent',
        color: isActive ? 'var(--mantine-color-accent-1)' : 'var(--color-text-secondary)',
        boxShadow: isActive ? '0 1px 2px color-mix(in srgb, var(--mantine-color-ink-9) 12%, transparent)' : 'none',
        position: 'relative' as const,
        overflow: 'hidden',
        marginTop: '2px',
        marginBottom: '2px',
      },
      inner: {
        justifyContent: 'flex-start',
      },
      label: {
        fontSize: '0.88rem',
        letterSpacing: '0.3px',
      }
    };
  };



  // Remount the page on an org switch so local state and effects start clean.
  const pageContent = (
    <React.Fragment key={activeOrgId ?? 'none'}>{children}</React.Fragment>
  );

  const logoutToLogin = () => {
    logout();
    router.push('/login');
  };

  if (desktopMode) {
    return (
      <>
        <TabTitle title={pageTitle} />
        <DesktopShell
          registry={registry}
          badges={{ escalations: openEscalations, tasks: openTasks, approvals: pendingApprovals, 'ops-workflows': fmsBlockers }}
          onPreferences={() => setPrefsOpen(true)}
          onLogout={logoutToLogin}
        >
          {pageContent}
        </DesktopShell>
        <DesktopBanners />
        {!SHOW_VENTAIQ_ONBOARDING || userProfile?.onboardingSummary?.needsBusinessBrief ? null : <WelcomeScreens />}
        <MyPreferencesModal opened={prefsOpen} onClose={() => setPrefsOpen(false)} />
        <AgentTourModal opened={SHOW_VENTAIQ_ONBOARDING && Boolean(userProfile?.onboardingSummary?.needsUserTour) && !userProfile?.onboardingSummary?.needsBusinessBrief} />
        <SignupBriefModal opened={SHOW_VENTAIQ_ONBOARDING && Boolean(userProfile?.onboardingSummary?.needsBusinessBrief)} />
        <WebMcpBridge orgId={activeOrgId ?? null} />
        {userProfile?.appConfig?.aiAgent ? <AssistantNudgeListener /> : null}
        {userProfile?.appConfig?.aiAgent ? <AgentPanelHost /> : null}
      </>
    );
  }

  return (
    <>
    <TabTitle title={pageTitle} />
    <AppShell
      header={{ height: 60 }}
      navbar={{
        width: 270,
        breakpoint: 'sm',
        collapsed: { mobile: !opened, desktop: !desktopOpened },
      }}
      padding={
        pathname.includes('/flow') || /^\/dashboard\/custom-dashboards\/[^/]+/.test(pathname)
          ? 0
          : pathname === '/dashboard/inbox' || vastuEditor
          ? { base: 0, sm: 'md' }
          : pathname.includes('/operations/forms/builder')
          ? 8
          : 'md'
      }
      styles={{
        root: {
          background: 'transparent',
        },
        header: {
          borderBottom: 'none',
          position: 'fixed',
          top: 0,
          zIndex: 'var(--mantine-z-index-app)',
        },
        navbar: {
          // Replaced with classname below
        },
        main: {
          background: 'transparent',
          // clip, not hidden: hidden makes main a scroll box and breaks sticky panels.
          overflowX: 'clip',
          minWidth: 0,
        },
      }}
    >
      <AppShell.Header
        className="glass-header"
        data-api-busy={apiBusy || undefined}
        style={{
          position: 'fixed',
          top: 0,
          zIndex: 'var(--mantine-z-index-app)',
        }}
      >
        <Group h="100%" px={{ base: 'md', sm: 'xl' }} justify="space-between" wrap="nowrap">
          <Group wrap="nowrap">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" color="dimmed" />
            <ActionIcon 
              variant="subtle" 
              color="neutral" 
              onClick={toggleDesktop} 
              visibleFrom="sm" 
              size="lg"
              title={t('webWork.shell.toggleSidebar')}
            >
              <IconLayoutSidebar size={20} stroke={1.5} />
            </ActionIcon>
            <Link href="/dashboard" className="app-brand" aria-label={appBranding?.name ?? 'Leadhood'}>
              <BrandMark />
            </Link>
          </Group>
          <Group gap="md" wrap="nowrap">
            <Group gap="sm" visibleFrom="sm" className="app-org-pill">
              <OrgSwitcher variant="header" />
            </Group>

            <Group gap="sm" wrap="nowrap">
              {/* Super Admin gate (plan 9.3): PIN / WhatsApp code, Leadhood org owners/admins. */}
              <SuperAdminAccessButton />
              {userProfile?.isSuperAdmin && (
                <Button
                  size="xs"
                  variant="light"
                  color="primary"
                  onClick={async () => {
                    setActiveOrgId(null);
                    await checkAuth({ platformMode: true });
                    resetOrgScopedClientState();
                    router.push('/admin');
                  }}
                  visibleFrom="sm"
                >
                  🔧 {t('webWork.shell.systemConsole')}
                </Button>
              )}
              
              {pathname.startsWith('/dashboard/tasks') && histAccess.can('history') && (
                <Tooltip label={t('hist.title')}>
                  <ActionIcon
                    component={Link}
                    href="/dashboard/tasks/history"
                    variant="subtle"
                    color="neutral"
                    size="lg"
                    radius="xl"
                    aria-label={t('hist.title')}
                  >
                    <IconHistory size={20} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              )}
              {/* AI spend today (owner / admin); hover or tap for week, month, quota and top-ups. */}
              {!HIDE_VENTAIQ_CHROME && <AiSpendWidget />}
              {/* Reads ?tab=, which needs a Suspense boundary in the app router. */}
              {/* "How it works" tutorial videos, only on pages that have them. */}
              <GuideVideosButton />
              <Suspense fallback={null}>
                {!HIDE_VENTAIQ_CHROME && <PasskeyHeaderButton />}
                {!HIDE_VENTAIQ_CHROME && <McpHintsButton />}
              </Suspense>
              <NotificationBell />

              {/* One click into Desktop mode (beta); My preferences switches it back. */}
              {userProfile ? (
                <Tooltip label={t('webDesktop.prefs.switch')}>
                  <ActionIcon
                    variant="subtle"
                    color="neutral"
                    size="lg"
                    radius="xl"
                    aria-label={t('webDesktop.prefs.switch')}
                    onClick={() => setDesktopModeEnabled(userProfile.id, true)}
                    data-testid="desktop-mode-header"
                  >
                    <IconDeviceDesktop size={20} stroke={1.5} />
                  </ActionIcon>
                </Tooltip>
              ) : null}

              {/* Everyone: language and the Desktop mode (beta) switch live here too. */}
              {userProfile ? (
              <Tooltip label={t('webWork.shell.myPreferences')}>
                <ActionIcon
                  variant="subtle"
                  color="neutral"
                  size="lg"
                  radius="xl"
                  aria-label={t('webWork.shell.myPreferences')}
                  onClick={() => setPrefsOpen(true)}
                >
                  <IconAdjustmentsHorizontal size={20} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
              ) : null}

              <Group gap="xs" wrap="nowrap">
                <Avatar 
                  size="sm" 
                  radius="xl" 
                  name={userProfile?.name || 'User'}
                  color="primary"
                  variant="filled"
                />
                <Stack gap={0} visibleFrom="sm">
                  <Text size="sm" fw={600} lh={1.1}>
                    {userProfile?.name || t('webWork.shell.loggedIn')}
                  </Text>
                  <Text size="xs" c="dimmed" lh={1.1} style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {userProfile?.isSuperAdmin ? t('webWork.shell.superAdmin') : userProfile?.role}
                  </Text>
                </Stack>
              </Group>
              
              <Button
                size="xs"
                color="danger"
                variant="subtle"
                onClick={() => {
                  logout();
                  router.push('/login');
                }}
                visibleFrom="sm"
              >
                {t('webWork.shell.logout')}
              </Button>
            </Group>
          </Group>
        </Group>
      </AppShell.Header>
      <MyPreferencesModal opened={prefsOpen} onClose={() => setPrefsOpen(false)} />

      <AppShell.Navbar
        className="glass-panel"
        style={{
          borderTop: 'none',
          borderBottom: 'none',
          background: 'var(--color-bg-sidebar)',
          boxShadow: 'none',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <ScrollArea style={{ flex: 1 }} p="md" offsetScrollbars scrollbarSize={4}>
            {agentLink.show && (
              <Button
                variant="transparent"
                fullWidth
                justify="flex-start"
                mb="md"
                leftSection={<IconSparkles size={18} stroke={1.5} />}
                styles={getNavLinkStyle(pathname.startsWith('/dashboard/agent'))}
                onClick={() => {
                  router.push(agentLink.href);
                  if (opened) toggle();
                }}
              >
                {agentLink.label}
              </Button>
            )}
            {dashboardLinks.length > 0 && (
            <Stack gap={0} mb="md">
              <NavHeader>{t('webWork.shell.navCustomDashboards')}</NavHeader>
              {dashboardLinks.map((link, i) => {
                const isActive = link.match ? link.match(pathname) : pathname.startsWith(link.href);
                // Owner's dashboard groups: a small title where a new group starts.
                const groupTitle = link.section && link.section !== dashboardLinks[i - 1]?.section ? link.section : null;
                return (
                  <React.Fragment key={link.href}>
                  {groupTitle && (
                    <Text size="xs" c="dimmed" px="sm" pt="xs" pb={2} truncate>{groupTitle}</Text>
                  )}
                  <Button
                    variant="transparent"
                    fullWidth
                    justify="flex-start"
                    leftSection={link.icon}
                    styles={getNavLinkStyle(isActive)}
                    onClick={() => {
                      router.push(link.href);
                      if (opened) toggle();
                    }}
                  >
                    {link.label}
                  </Button>
                  </React.Fragment>
                );
              })}
            </Stack>
            )}

            <Stack gap={0}>
              <NavHeader>{t('webWork.shell.navMain')}</NavHeader>
              {navLinks.map((link) => {
                // The blog stays highlighted while a post is open (/dashboard/website/blog/<id>).
                const isActive = pathname === link.href || (link.id === 'blog' && pathname.startsWith(`${link.href}/`));
                const badgeCount =
                  link.id === 'escalations' && openEscalations > 0
                    ? openEscalations
                    : link.id === 'tasks' && openTasks > 0
                      ? openTasks
                      : null;
                return (
                  <Button
                    key={link.href}
                    variant="transparent"
                    fullWidth
                    justify="flex-start"
                    leftSection={link.icon}
                    rightSection={badgeCount ? (
                      <div style={{
                        background: 'var(--mantine-color-danger-filled)',
                        color: 'var(--color-text-on-primary)',
                        borderRadius: '10px',
                        padding: '2px 6px',
                        fontSize: '10px',
                        fontWeight: 'bold',
                        marginLeft: 'auto',
                      }}>
                        {badgeCount}
                      </div>
                    ) : null}
                    styles={getNavLinkStyle(isActive)}
                    onClick={() => {
                      router.push(link.href);
                      if (opened) toggle();
                    }}
                  >
                    {link.label}
                  </Button>
                );
              })}
            </Stack>

            {automationLinks.length > 0 && (
            <Stack gap={0} mt="md">
              <NavHeader>{t('webWork.shell.navAutomation')}</NavHeader>
              {automationLinks.map((link) => {
                const isActive = pathname.startsWith(link.href);
                return (
                  <Button
                    key={link.href}
                    variant="transparent"
                    fullWidth
                    justify="flex-start"
                    leftSection={link.icon}
                    rightSection={link.id === 'approvals' && pendingApprovals > 0 ? (
                      <div style={{
                        background: 'var(--mantine-color-danger-filled)',
                        color: 'var(--color-text-on-primary)',
                        borderRadius: '10px',
                        padding: '2px 6px',
                        fontSize: '10px',
                        fontWeight: 'bold',
                        marginLeft: 'auto',
                      }}>
                        {pendingApprovals}
                      </div>
                    ) : null}
                    styles={getNavLinkStyle(isActive)}
                    onClick={() => {
                      router.push(link.href);
                      if (opened) toggle();
                    }}
                  >
                    {link.label}
                  </Button>
                );
              })}
            </Stack>
            )}

            {canViewOperations && <ActionButtonsBar place="menu" vertical size="xs" py="xs" />}

            {operationsLinks.length > 0 && (
            <Stack gap={0} mt="md">
              <NavHeader>{opsSectionLabel}</NavHeader>
              {operationsSections.map((sec) => (
                <React.Fragment key={sec.id}>
                {operationsSections.length > 1 && (
                  <Text size="xs" c="dimmed" px="sm" pt="xs" pb={2}>{sec.title}</Text>
                )}
                {sec.links.map((link) => {
                const isActive = link.match ? link.match(pathname) : pathname.startsWith(link.href);
                const badgeCount = link.id === 'ops-workflows' && fmsBlockers > 0 ? fmsBlockers : null;
                return (
                  <Button
                    key={link.href}
                    variant="transparent"
                    fullWidth
                    justify="flex-start"
                    leftSection={link.icon}
                    rightSection={badgeCount ? (
                      <div style={{
                        background: 'var(--mantine-color-danger-filled)',
                        color: 'var(--color-text-on-primary)',
                        borderRadius: '10px',
                        padding: '2px 6px',
                        fontSize: '10px',
                        fontWeight: 'bold',
                        marginLeft: 'auto',
                      }}>
                        {badgeCount}
                      </div>
                    ) : null}
                    styles={getNavLinkStyle(isActive)}
                    onClick={() => {
                      router.push(link.href);
                      if (opened) toggle();
                    }}
                  >
                    {link.label}
                  </Button>
                );
              })}
                </React.Fragment>
              ))}
            </Stack>
            )}

            {canOpenTeamSettings && (
            <Stack gap={0} mt="md">
              <NavHeader>{t('webWork.shell.navConfiguration')}</NavHeader>
              <Button
                variant="transparent"
                fullWidth
                justify="flex-start"
                leftSection={<IconSettings size={18} stroke={1.5} />}
                styles={getNavLinkStyle(pathname.startsWith('/dashboard/settings'))}
                onClick={() => {
                  router.push(
                    canManageSettings
                      ? '/dashboard/settings/organization'
                      : '/dashboard/settings/organization/team',
                  );
                  if (opened) toggle();
                }}
              >
                {t('app.settings')}
              </Button>
            </Stack>
            )}
          </ScrollArea>

          <Divider color="var(--color-border-default)" hiddenFrom="sm" />

          <Stack p="md" gap="sm" style={{ flexShrink: 0 }} hiddenFrom="sm">
            {userProfile && (
              <Group gap="xs" wrap="nowrap">
                <Avatar 
                  size="sm" 
                  radius="xl" 
                  name={userProfile.name || 'User'}
                  color="primary"
                  variant="filled"
                />
                <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
                  <Text size="xs" fw={600} truncate="end">
                    {userProfile.name}
                  </Text>
                  <OrgSwitcher
                    variant="sidebar"
                    onNavigate={() => {
                      if (opened) toggle();
                    }}
                  />
                </Stack>
              </Group>
            )}
            
            {/* Everyone: language and the Desktop mode (beta) switch live here too. */}
              {userProfile ? (
              <Button
                size="xs"
                variant="default"
                leftSection={<IconAdjustmentsHorizontal size={14} />}
                onClick={() => setPrefsOpen(true)}
                style={{ fontSize: '11px' }}
              >
                {t('webWork.shell.myPreferences')}
              </Button>
            ) : null}
            <Group grow gap="xs">
              <Button
                size="xs"
                variant="light"
                color="danger"
                onClick={() => {
                  logout();
                  router.push('/login');
                }}
                style={{ fontSize: '11px' }}
              >
                {t('webWork.shell.logout')}
              </Button>
            </Group>
            
            <SuperAdminAccessButton compact />
            {userProfile?.isSuperAdmin && (
              <Button
                size="xs"
                variant="light"
                color="primary"
                onClick={async () => {
                  setActiveOrgId(null);
                  await checkAuth({ platformMode: true });
                  resetOrgScopedClientState();
                  router.push('/admin');
                  if (opened) toggle();
                }}
                fullWidth
                style={{ fontSize: '11px' }}
              >
                🔧 {t('webWork.shell.systemConsole')}
              </Button>
            )}
          </Stack>
        </div>
      </AppShell.Navbar>

      <AppShell.Main>
        <OpenAsOrgBanner />
        {!SHOW_VENTAIQ_ONBOARDING || userProfile?.onboardingSummary?.needsBusinessBrief ? null : <WelcomeScreens />}
        <SuperAdminElevationBanner showConsoleLink />
        {pathname !== '/dashboard/onboarding' && (
          <div style={{ padding: pathname.includes('/operations/forms/builder') ? '4px 8px 0' : '8px 16px 0' }}>
            {!HIDE_VENTAIQ_CHROME && <TrialBanner
              subscription={userProfile?.subscription}
              onboarding={userProfile?.onboardingSummary}
              onOpenSetup={() => router.push('/dashboard/onboarding')}
              onChoosePlan={
                hasPermission(Permission.MANAGE_BILLING)
                  ? () => router.push('/dashboard/settings/billing')
                  : undefined
              }
            />}
            {!HIDE_VENTAIQ_CHROME && pathname !== '/dashboard/settings/billing' && <AiCreditsBanner />}
          </div>
        )}
        {pathname.includes('/flow') ? (
          <div style={{ height: 'calc(100vh - 60px)', width: '100%' }}>
            {pageContent}
          </div>
        ) : pathname === '/dashboard/inbox' && isMobile ? (
          // The header is fixed and Main has no top padding here, so clear it ourselves.
          <div style={{ paddingTop: 60, width: '100%' }}>
            {pageContent}
          </div>
        ) : (
          <Container
            className="org-page"
            size="xl"
            // The Command Center is a wall display: let it use the full width.
            fluid={pathname === '/dashboard'}
            // The Vastu editor is a full-screen tool: no gutter on phones. Main has no padding there (see
            // AppShell padding), so clear the fixed 60 px header ourselves.
            px={vastuEditor ? { base: 0, sm: 'md' } : { base: 'sm', md: 'md' }}
            pt={pathname.includes('/operations/forms/builder') ? 0 : vastuEditor ? { base: 60, sm: 'md' } : { base: 'sm', md: 'md' }}
            pb={vastuEditor ? { base: 0, sm: 'md' } : { base: 'sm', md: 'md' }}
          >
            {pageContent}
          </Container>
        )}
      </AppShell.Main>
      <AgentTourModal opened={SHOW_VENTAIQ_ONBOARDING && Boolean(userProfile?.onboardingSummary?.needsUserTour) && !userProfile?.onboardingSummary?.needsBusinessBrief} />
      <SignupBriefModal opened={SHOW_VENTAIQ_ONBOARDING && Boolean(userProfile?.onboardingSummary?.needsBusinessBrief)} />
      <WebMcpBridge orgId={activeOrgId ?? null} />
      {userProfile?.appConfig?.aiAgent ? <AssistantNudgeListener /> : null}
      {userProfile?.appConfig?.aiAgent ? <AgentPanelHost /> : null}
    </AppShell>
    </>
  );
}
