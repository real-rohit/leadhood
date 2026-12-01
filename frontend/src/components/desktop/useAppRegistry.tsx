'use client';

/**
 * Every screen of the dashboard as one list, with the permission checks of the sidebar.
 * The sidebar (app/dashboard/layout.tsx), the Desktop dock and the Launchpad all read this,
 * so an agent sees exactly the apps they may open, in every shell.
 */
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  IconDashboard,
  IconSunrise,
  IconMessage,
  IconMail,
  IconUsers,
  IconUserQuestion,
  IconBox,
  IconBooks,
  IconChartHistogram,
  IconCategory,
  IconSchool,
  IconSettings,
  IconRobot,
  IconClockHour4,
  IconBellRinging,
  IconChecklist,
  IconHammer,
  IconClick,
  IconListDetails,
  IconChartBar,
  IconTable,
  IconUserCheck,
  IconStar,
  IconTruck,
  IconArrowsExchange,
  IconWorldDownload,
  IconHandClick,
  IconAd2,
  IconPhoto,
  IconPhotoVideo,
  IconCompass,
  IconBuildingCommunity,
  IconBuildingStore,
  IconPresentation,
  IconBrandInstagram,
  IconWorldWww,
  IconWriting,
  IconHeartbeat,
  IconFlask,
  IconEye,
  IconSpeakerphone,
  IconMailbox,
  IconClipboardList,
  IconSend,
  IconPhoneCall,
  IconUsersGroup,
  IconCalendarEvent,
  IconGitBranch,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconFileInvoice,
  IconReceipt,
  IconPackage,
  IconSparkles,
  IconRoute,
  IconUserCircle,
  IconAdjustments,
  IconTemplate,
  IconUserSearch,
  IconLifebuoy,
} from '@tabler/icons-react';
import { VastuService, VASTU_CONFIG_KEY } from '@/services/vastu.service';
import { tenantsService } from '@/services/tenants.service';
import { supportDeskService, SUPPORT_DESK_KEYS } from '@/services/support-desk.service';
import { PitchService, PITCH_CONFIG_KEY } from '@/services/pitch.service';
import { BrowserHandsService, BROWSER_HANDS_KEYS } from '@/services/browser-hands.service';
import { dashboardsApi, DASHBOARDS_KEY, type CustomDashboardSummary } from '@/components/custom-dashboards/api';
import { DashboardIcon } from '@/components/custom-dashboards/icons';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { hasPortfolioAccess } from '@/components/layout/OrgSwitcher';
import { TaskEngineAdmin, TaskEngineService } from '@/services/task-engine.service';
import { ASSISTANT_KEYS, AssistantService } from '@/services/assistant.service';
import { TRADING_KEYS, TradingService } from '@/services/trading.service';
import { SALES_KEYS, SalesService } from '@/services/sales.service';
import { useTe } from '@/i18n/task-engine';
import { useT } from '@/i18n/app';
import { useOpsNavLabels, type OpsNavId } from '@/components/operations/opsNav';
import { AppArt } from './icons';

type TablerIcon = React.ComponentType<{ size?: number; stroke?: number }>;

/** Icon tile colour of an app on the Desktop (a Mantine theme colour name, never a literal). */
export type AppTone =
  | 'primary'
  | 'accent'
  | 'success'
  | 'warning'
  | 'caution'
  | 'info'
  | 'highlight'
  | 'danger'
  | 'series5'
  | 'series7'
  | 'neutral';

export type AppGroup = 'agent' | 'dashboards' | 'main' | 'automation' | 'operations' | 'settings';

export type AppItem = {
  id: string;
  label: string;
  href: string;
  /** Sidebar icon (18 px). */
  icon: React.ReactNode;
  /** The 3D app icon (a whole tile, icons/AppArt.tsx) at any size: dock, Launchpad, window title, menus. */
  renderIcon: (size: number) => React.ReactNode;
  group: AppGroup;
  /** Operations sub-section title (Work / Track / Setup). */
  section?: string;
  match?: (path: string) => boolean;
  tone: AppTone;
  /** Custom dashboards only: what the dock stack, Launchpad search and widgets show. */
  dashboard?: { description: string | null; updatedAt: string; pinned: boolean };
};

const TONES: Record<string, AppTone> = {
  agent: 'primary',
  dashboard: 'primary',
  inbox: 'success',
  mail: 'info',
  'whatsapp-groups': 'success',
  escalations: 'danger',
  tasks: 'warning',
  enquiries: 'caution',
  leads: 'accent',
  proformas: 'series7',
  customers: 'series5',
  sales: 'series7',
  vendors: 'neutral',
  followups: 'info',
  calendar: 'danger',
  broadcasts: 'highlight',
  'email-marketing': 'info',
  'photo-gallery': 'highlight',
  products: 'series5',
  catalogs: 'series5',
  marketing: 'highlight',
  social: 'highlight',
  prospecting: 'highlight',
  website: 'info',
  calls: 'success',
  'meta-ads': 'info',
  settings: 'neutral',
};

const toneFor = (id: string, group: AppGroup): AppTone =>
  TONES[id] ?? (group === 'automation' ? 'series5' : group === 'operations' ? 'warning' : group === 'dashboards' ? 'primary' : 'info');

function item(
  id: string,
  label: string,
  href: string,
  Icon: TablerIcon,
  group: AppGroup,
  extra: Partial<Pick<AppItem, 'section' | 'match'>> = {},
): AppItem {
  return {
    id,
    label,
    href,
    icon: <Icon size={18} stroke={1.5} />,
    renderIcon: (size: number) => <AppArt id={id} size={size} />,
    group,
    tone: toneFor(id, group),
    ...extra,
  };
}

const MINOR_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with', '&']);

/**
 * English app names in Title Case ("Packing lists" → "Packing Lists"), the same casing as the other
 * names next to them (critique #11). Words that already carry capitals (WhatsApp, AI) stay as they are.
 */
export function titleCase(label: string): string {
  return label
    .split(' ')
    .map((w, i) => (i > 0 && MINOR_WORDS.has(w) ? w : w.charAt(0).toLocaleUpperCase('en') + w.slice(1)))
    .join(' ');
}

export type OpsSection = { id: OpsNavId; title: string; links: AppItem[] };

export type AppRegistry = {
  /** The member's AI Agent (or the owner's instructions page). */
  agentLink: { label: string; href: string; show: boolean };
  navLinks: AppItem[];
  automationLinks: AppItem[];
  dashboardLinks: AppItem[];
  /** Every custom dashboard the member can see, as an app (most recently updated first). */
  dashboardApps: AppItem[];
  operationsSections: OpsSection[];
  operationsLinks: AppItem[];
  /** Settings is always there: org settings for owner / admin, team for managers, own profile for agents. */
  settingsApp: AppItem & { kind: 'org' | 'team' | 'profile' };
  /** Every app a Desktop can launch, in sidebar order (the Settings app last). */
  apps: AppItem[];
  canViewOperations: boolean;
  canManageSettings: boolean;
  canOpenTeamSettings: boolean;
  fmsBlockers: number;
  opsSectionLabel: string;
};

/**
 * Leadhood shows only its own screens (Prospecting, email campaigns, settings). Set
 * NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM=true to show the full workspace navigation.
 */
export const LEADHOOD_FOCUS = process.env.NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM !== 'true';
const LEADHOOD_APPS = new Set(['prospecting', 'email-marketing', 'review-watch']);

/** Area switched off for the org (colony workspaces, Super Admin → Modules). */
function useModuleOff() {
  const off = useAuthStore((s) => s.userProfile?.orgModules?.off);
  return (key: string) => Boolean(off?.includes(key));
}

export function useAppRegistry(): AppRegistry {
  const { isAuthenticated, userProfile } = useAuthStore();
  const organizations = useAuthStore((state) => state.organizations);
  const { hasPermission, isAgent, isSourcingAgent, canNav } = usePermissions();
  const moduleOff = useModuleOff();
  const { t, lang } = useT();

  // Custom dashboards pinned to the sidebar.
  const canViewDashboards = canNav('custom-dashboards');
  const { data: customDashboards } = useQuery({
    queryKey: DASHBOARDS_KEY,
    queryFn: dashboardsApi.list,
    enabled: Boolean(isAuthenticated && userProfile && canViewDashboards),
    staleTime: 60_000,
  });

  // Vastu Map: only for organizations with the module turned on (GET /vastu/config).
  const canSeeVastu = canNav('vastu') && hasPermission(Permission.USE_VASTU);
  const { data: vastuConfig } = useQuery({
    queryKey: VASTU_CONFIG_KEY,
    queryFn: VastuService.config,
    enabled: Boolean(isAuthenticated && userProfile && canSeeVastu),
    staleTime: 5 * 60_000,
  });

  // Digital pitches: only for organizations with the module turned on (GET /pitches/config).
  const canSeePitches = canNav('pitches') && hasPermission(Permission.MANAGE_MARKETING);
  const { data: pitchConfig } = useQuery({
    queryKey: PITCH_CONFIG_KEY,
    queryFn: PitchService.config,
    enabled: Boolean(isAuthenticated && userProfile && canSeePitches),
    staleTime: 5 * 60_000,
  });

  // Tenants: owners / admins of the Leadhood workspace (and super admins) manage customer workspaces.
  const isOwnerOrAdmin = ['owner', 'admin'].includes(String(userProfile?.role || '').toLowerCase());
  const { data: tenantsAccess } = useQuery({
    queryKey: ['tenants', 'access'],
    queryFn: tenantsService.access,
    enabled: Boolean(isAuthenticated && userProfile && (isOwnerOrAdmin || userProfile?.isSuperAdmin)),
    staleTime: 10 * 60_000,
  });

  // Support desk: owners / admins of the Leadhood workspace only (GET /support-desk/access).
  const { data: supportDeskAccess } = useQuery({
    queryKey: SUPPORT_DESK_KEYS.access,
    queryFn: supportDeskService.access,
    enabled: Boolean(isAuthenticated && userProfile && (isOwnerOrAdmin || userProfile?.isSuperAdmin)),
    staleTime: 10 * 60_000,
    retry: false,
  });

  // Leadhood Super Admin in their own org (not while open as a tenant): Platform Control apps.
  const isPlatformAdmin = Boolean(userProfile?.isSuperAdmin && !userProfile?.viaSuperAdmin);

  // Browser hands (WS8): owner / admin, only once the module is on for the org (GET /browser-hands/status).
  const canSeeBrowserHands =
    canNav('web-capture') && (userProfile?.isSuperAdmin || userProfile?.role === 'owner' || userProfile?.role === 'admin');
  const { data: browserHandsStatus } = useQuery({
    queryKey: BROWSER_HANDS_KEYS.status,
    queryFn: BrowserHandsService.status,
    enabled: Boolean(isAuthenticated && userProfile && canSeeBrowserHands),
    staleTime: 5 * 60_000,
    retry: false,
  });

  // Own Task Engine work on Tasks (my-work, or Operations alone) only once the org runs a chain or checklist.
  const canSeeMyWork =
    (canNav('my-work') || canNav('operations')) &&
    (hasPermission(Permission.VIEW_OPERATIONS) || hasPermission(Permission.MANAGE_OPERATIONS));
  const { data: taskEngineStatus } = useQuery({
    queryKey: ['task-engine-status'],
    queryFn: () => TaskEngineService.status(),
    enabled: Boolean(
      isAuthenticated &&
        userProfile &&
        (hasPermission(Permission.VIEW_OPERATIONS) || hasPermission(Permission.MANAGE_OPERATIONS)) &&
        (canNav('my-work') || canNav('operations')),
    ),
    staleTime: 5 * 60_000,
    retry: false,
  });
  // Owner-granted permissions (Settings → Permissions): someone given setup sees FMS too.
  const { data: myTeAccess } = useQuery({
    queryKey: ['task-engine-access-me'],
    queryFn: () => TaskEngineService.myAccess(),
    enabled: Boolean(
      isAuthenticated &&
        userProfile &&
        (hasPermission(Permission.VIEW_OPERATIONS) || hasPermission(Permission.MANAGE_OPERATIONS)),
    ),
    staleTime: 60_000,
    retry: false,
  });
  const canSetupFms = Boolean(
    myTeAccess?.areas && (myTeAccess.areas.chains || myTeAccess.areas.groups || myTeAccess.areas.settings),
  );
  // Chain Health blockers (tasks workers cannot open, steps without people…) — a red count on FMS.
  const { data: chainHealth } = useQuery({
    queryKey: ['task-engine-health-summary'],
    queryFn: () => TaskEngineAdmin.healthSummary(),
    enabled: Boolean(myTeAccess?.areas && (myTeAccess.areas.chains || myTeAccess.areas.health)),
    staleTime: 5 * 60_000,
    retry: false,
  });
  // Blockers and warnings both: a warning (e.g. form entries that reached no item) hides work too.
  const fmsBlockers = (Array.isArray(chainHealth) ? chainHealth : []).reduce((n, c) => n + c.blockers + c.warnings, 0);
  // Plan: "To plan" lists this person may plan (planners can be any member).
  const { data: planningLists } = useQuery({
    queryKey: ['task-engine-planning-lists'],
    queryFn: () => TaskEngineAdmin.planningLists(),
    enabled: Boolean(taskEngineStatus?.active),
    staleTime: 60_000,
    retry: false,
  });
  const planningWaiting = (Array.isArray(planningLists?.lists) ? planningLists.lists : []).reduce((n, l) => n + l.count, 0);
  const canPlan = (planningLists?.lists?.length ?? 0) > 0;
  // Task Engine labels follow the reader's Task Engine language.
  const { t: te } = useTe({ enabled: Boolean(taskEngineStatus?.active) });
  const opsNames = useOpsNavLabels();
  const aiAgentOn = Boolean(userProfile?.appConfig?.aiAgent);
  const canDirectAgent = userProfile?.role === 'owner' || userProfile?.role === 'admin';
  // Trading desk is off by default; members other than owner / admin see it once it is switched on.
  const { data: tradingSettings } = useQuery({
    queryKey: TRADING_KEYS.settings,
    queryFn: TradingService.settings,
    enabled: Boolean(isAuthenticated && userProfile && !canDirectAgent && canNav('vendors') && hasPermission(Permission.MANAGE_LEADS)),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const tradingOn = Boolean(tradingSettings?.enabled);
  // Sales ledger (org module salesLedger, off by default): the Sales app shows once it is on.
  const canSeeSales = canNav('customers') && hasPermission(Permission.MANAGE_LEADS);
  const { data: salesSettings } = useQuery({
    queryKey: SALES_KEYS.settings,
    queryFn: () => SalesService.settings(),
    enabled: Boolean(isAuthenticated && userProfile && canSeeSales),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const salesOn = Boolean(salesSettings?.moduleOn);
  // The module is off by default: owner/admin see the instructions page only once a member has the agent on.
  const { data: agentStatus } = useQuery({
    queryKey: ASSISTANT_KEYS.status,
    queryFn: () => AssistantService.status(),
    enabled: Boolean(isAuthenticated && canDirectAgent && !aiAgentOn),
    staleTime: 5 * 60_000,
    retry: false,
  });

  // Agents get a focused workspace: their inbox, leads, tasks, escalations,
  // follow-ups and read-only products. Catalog/category config, the entire
  // automation section and settings are limited to managers/admins/owners.
  const canManageProducts = hasPermission(Permission.MANAGE_PRODUCTS);
  const canManageMarketing = hasPermission(Permission.MANAGE_MARKETING);
  const canManageWorkflows = hasPermission(Permission.MANAGE_WORKFLOWS) && canNav('automation');
  const isManagerRole = userProfile?.role === 'manager';
  const canManageSettings = hasPermission(Permission.MANAGE_SETTINGS) && canNav('settings');
  const canOpenTeamSettings = (canManageSettings || isManagerRole) && canNav('settings');
  const canViewOperations =
    (hasPermission(Permission.VIEW_OPERATIONS) || hasPermission(Permission.MANAGE_OPERATIONS)) && canNav('operations');

  // AI Agent sits above everything: the member's own agent, or the instructions page for owner/admin.
  const agentLink = {
    label: aiAgentOn ? t('webAgent.title') : t('webAgent.nav.instructions'),
    href: aiAgentOn ? '/dashboard/agent' : '/dashboard/agent/instructions',
    show: aiAgentOn || (canDirectAgent && Boolean(agentStatus?.orgEnabled)),
  };

  const main = (id: string, label: string, href: string, Icon: TablerIcon, show: boolean) => ({
    ...item(id, label, href, Icon, 'main'),
    show,
  });
  const navLinks: AppItem[] = [
    main('onboarding', t('webWork.shell.nav.workspaceSetup'), '/dashboard/onboarding', IconChecklist, Boolean(userProfile?.onboardingSummary?.needsOrgSetup)),
    main('dashboard', t('webWork.shell.nav.dashboardOverview'), '/dashboard', IconDashboard, canNav('dashboard')),
    // Cross-org monitoring for owners/admins of several orgs (not a per-org nav section).
    main('portfolio', t('webWork.shell.nav.portfolio'), '/dashboard/portfolio', IconLayoutGrid, (userProfile?.organizationsCount ?? 0) > 1 && hasPortfolioAccess(organizations)),
    main('inbox', t('webWork.shell.nav.inbox'), '/dashboard/inbox', IconMessage, canNav('inbox') && hasPermission(Permission.READ_INBOX)),
    main('mail', t('webWork.shell.nav.mail'), '/dashboard/mail', IconMail, true),
    main('whatsapp-groups', t('webWork.shell.nav.whatsappGroups'), '/dashboard/whatsapp-groups', IconUsersGroup, canNav('whatsapp-groups') && hasPermission(Permission.READ_INBOX)),
    main('escalations', t('webWork.shell.nav.escalations'), '/dashboard/escalations', IconBellRinging, canNav('escalations') && hasPermission(Permission.READ_INBOX)),
    // One Tasks page for all work; "My work" is its first tab (a factory worker sees only that).
    main('tasks', t('webWork.shell.nav.tasks'), '/dashboard/tasks', IconChecklist, canNav('tasks') || (canSeeMyWork && Boolean(taskEngineStatus?.active))),
    main('enquiries', t('webWork.shell.nav.enquiries'), '/dashboard/enquiries', IconClipboardList, canNav('enquiries') && (hasPermission(Permission.MANAGE_LEADS) || isSourcingAgent)),
    main('leads', t('webWork.shell.nav.leads'), '/dashboard/leads', IconUsers, canNav('leads') && hasPermission(Permission.MANAGE_LEADS)),
    // Morning next-best-action list (chat brain v3 P7): only when the Episodes module is on.
    main('morning-list', t('webEpisodes.nav'), '/dashboard/leads/morning', IconSunrise, canNav('leads') && hasPermission(Permission.MANAGE_LEADS) && !moduleOff('episodesV3')),
    // Proforma invoices live under the Leads page access (same people make them).
    main('proformas', t('webDocs.nav'), '/dashboard/proformas', IconFileInvoice, canNav('leads') && hasPermission(Permission.MANAGE_LEADS) && !moduleOff('proformas')),
    // Packing lists: on for owner / admin; other members only when ticked in their pages.
    main('packing-lists', t('webDocs.packingNav'), '/dashboard/packing-lists', IconPackage, canNav('packing-lists') && hasPermission(Permission.MANAGE_LEADS)),
    main('customers', t('webWork.shell.nav.customers'), '/dashboard/customers', IconUserCheck, canNav('customers') && hasPermission(Permission.MANAGE_LEADS)),
    // Leadhood: Google reviews of your business and competitors, live through Scrapingdog.
    main('review-watch', t('webLeadhood.sdApps.reviews.nav'), '/dashboard/review-watch', IconStar, canNav('customers') && hasPermission(Permission.MANAGE_MARKETING)),
    // Sales ledger: same access as Customers (no nav section of its own), once the module is on.
    main('sales', t('webSalesLedger.nav'), '/dashboard/sales', IconReceipt, canSeeSales && salesOn),
    main('vendors', t('webWork.shell.nav.vendors'), '/dashboard/vendors', IconTruck, canNav('vendors') && hasPermission(Permission.MANAGE_LEADS)),
    // Trading desk: owner / admin always (they switch it on); others once it is on (the server shows them their own deals).
    main('trading', t('webTrading.nav'), '/dashboard/trading', IconArrowsExchange, canNav('vendors') && hasPermission(Permission.MANAGE_LEADS) && (canDirectAgent || tradingOn)),
    main('web-capture', t('webWork.shell.nav.webCapture'), '/dashboard/web-capture', IconWorldDownload, canNav('web-capture') && hasPermission(Permission.MANAGE_LEADS)),
    // Browser hands: setup helpers for owner / admin / manager always; agents once browser hands is on.
    main('browser-hands', t('webBrowserHands.nav'), '/dashboard/browser-hands', IconHandClick, !isAgent || (canSeeBrowserHands && Boolean(browserHandsStatus?.v2On && browserHandsStatus?.moduleOn))),
    main('followups', t('webWork.shell.nav.followups'), '/dashboard/followups', IconClockHour4, canNav('followups') && hasPermission(Permission.MANAGE_LEADS)),
    main('calendar', t('webWork.shell.nav.calendar'), '/dashboard/calendar', IconCalendarEvent, canNav('calendar')),
    main('broadcasts', t('webWork.shell.nav.broadcasts'), '/dashboard/broadcasts', IconSpeakerphone, canNav('followups') && hasPermission(Permission.MANAGE_LEADS) && !isAgent && !moduleOff('broadcast')),
    // Email marketing: everyone with lead access sees it (agents draft and read reports; owners send).
    main('email-marketing', t('webEmailMarketing.nav'), '/dashboard/email-marketing', IconMailbox, canNav('followups') && hasPermission(Permission.MANAGE_LEADS)),
    main('photo-gallery', t('webWork.shell.nav.photoGallery'), '/dashboard/photo-gallery', IconPhoto, canNav('photo-gallery')),
    // App usage: which screens the team opens and for how long (owner / admin; information only, nothing is hidden).
    main('app-usage', t('webAppUsage.nav'), '/dashboard/app-usage', IconChartBar, canDirectAgent),
    // One Team app (People + Calls) in place of Agent Reports, Agent Health, Calls and Call Report.
    {
      ...item('team-app', t('webTeamApp.title'), canNav('agent-reports') || isAgent ? '/dashboard/team?tab=people' : '/dashboard/team?tab=calls', IconUsersGroup, 'main', {
        match: (path: string) =>
          path === '/dashboard/team' || ['/dashboard/agent-reports', '/dashboard/agent-health', '/dashboard/calls', '/dashboard/call-report'].some((p) => path.startsWith(p)),
      }),
      show: canNav('agent-reports') || canNav('calls') || isAgent,
    },
    main('meta-ads', t('webWork.shell.nav.metaAds'), '/dashboard/meta-ads', IconAd2, canNav('meta-ads') && !isAgent),
    main('products', t('webWork.shell.nav.products'), '/dashboard/products', IconBox, canNav('products')),
    main('catalogs', t('webWork.shell.nav.catalogs'), '/dashboard/catalogs', IconBooks, canNav('catalogs') && canManageProducts),
    main('catalog-analytics', t('webCatalogAnalytics.nav'), '/dashboard/catalogs/analytics', IconChartHistogram, canNav('catalog-analytics') && canManageProducts),
    main('categories', t('webWork.shell.nav.categories'), '/dashboard/categories', IconCategory, canNav('categories') && canManageProducts),
    main('marketing', t('webWork.shell.nav.marketing'), '/dashboard/marketing-materials', IconPhotoVideo, canNav('marketing') && canManageMarketing),
    main('social', t('webWork.shell.nav.social'), '/dashboard/social', IconBrandInstagram, canNav('social') && canManageMarketing),
    main('prospecting', t('webProspecting.nav'), '/dashboard/prospecting', IconUserSearch, canNav('social') && canManageMarketing),
    main('website', t('webWork.shell.nav.website'), '/dashboard/website', IconWorldWww, canNav('website') && canManageMarketing),
    // The website's blog (G9.1–G9.7): its own entry, so owners find it without opening Website first.
    main('blog', t('webBlog.nav'), '/dashboard/website/blog', IconWriting, canNav('website') && canManageMarketing),
    main('pitches', t('webPitch.nav'), '/dashboard/pitches', IconPresentation, canSeePitches && pitchConfig?.enabled === true),
    main('tenants', t('webTenants.nav'), '/dashboard/tenants', IconBuildingStore, tenantsAccess?.allowed === true),
    main('support-desk', t('webSupportDesk.nav'), '/dashboard/support-desk', IconLifebuoy, supportDeskAccess?.allowed === true),
    // Super Admin (not while open as a tenant): Platform Control and its parts as apps (Desktop dock).
    // The tab apps open the same page; only Platform Control claims the path, so a window keeps its name.
    main('platform-control', t('webPlatform.app.control'), '/dashboard/platform', IconAdjustments, isPlatformAdmin),
    { ...item('platform-tenants', t('webPlatform.app.tenants'), '/dashboard/platform?tab=tenants', IconBuildingStore, 'main', { match: () => false }), show: isPlatformAdmin },
    { ...item('platform-templates', t('webPlatform.app.templates'), '/dashboard/platform?tab=templates', IconTemplate, 'main', { match: () => false }), show: isPlatformAdmin },
    main('platform-ai', t('webPlatform.app.ai'), '/dashboard/platform/ai', IconSparkles, isPlatformAdmin),
    main('platform-onboarding', t('webOnboardingFlow.app'), '/dashboard/platform/onboarding', IconRoute, isPlatformAdmin),
    main('tenants-usage', t('webPlatform.app.usage'), '/dashboard/tenants/usage', IconChartBar, isPlatformAdmin),
    // Website analytics (ventaiq.ai): same people as Tenants (owners / admins of the Leadhood workspace, super admins).
    main('website-analytics', t('webSiteAnalytics.nav'), '/dashboard/website-analytics', IconChartHistogram, tenantsAccess?.allowed === true),
    main('colony', t('webColony.nav'), '/dashboard/colony', IconBuildingCommunity, canNav('colony') && Boolean(userProfile?.orgModules?.colony) && hasPermission(Permission.MANAGE_SETTINGS)),
    main('vastu', t('webWork.shell.nav.vastu'), '/dashboard/vastu', IconCompass, canSeeVastu && vastuConfig?.enabled === true),
  ]
    .filter((link) => link.show)
    .map((link) => {
      const { show, ...rest } = link;
      void show;
      return rest;
    });

  // Process Library, Goal Library, AI Rules & Knowledge and AI Brain now live inside AI Orchestration
  // (§10av). Their routes still work by URL until the old engine is cut over.
  const auto = (id: string, label: string, href: string, Icon: TablerIcon) => item(id, label, href, Icon, 'automation');
  const automationLinks: AppItem[] = canManageWorkflows
    ? [
        auto('ai-orchestration', t('webWork.shell.nav.aiOrchestration'), '/dashboard/ai-orchestration', IconGitBranch),
        auto('approvals', t('webWork.shell.nav.approvals'), '/dashboard/approvals', IconBox),
        auto('segment-review', t('webWork.shell.nav.segmentReview'), '/dashboard/leads/segment-review', IconUserQuestion),
        auto('playground', t('webWork.shell.nav.playground'), '/dashboard/playground', IconSchool),
        auto('ai-metrics', t('webWork.shell.nav.aiMetrics'), '/dashboard/ai-metrics', IconRobot),
        auto('ai-tuneup', t('webTuneup.nav'), '/dashboard/ai-tuneup', IconHeartbeat),
        auto('ai-tests', t('webAiTests.nav'), '/dashboard/ai-tests', IconFlask),
        auto('ai-training', t('webAiTraining.nav'), '/dashboard/ai-training', IconSchool),
        auto('ai-compare', t('webBrainV3Review.nav'), '/dashboard/ai-compare', IconEye),
      ]
    : [];

  // Every dashboard the member can see is an app (Desktop: dock, stack, Launchpad, widgets, the agent);
  // the sidebar and Launchpad's first row keep "All dashboards" + the pinned ones.
  const dashboardApp = (d: CustomDashboardSummary): AppItem => ({
    id: `custom-dashboard-${d.id}`,
    label: d.displayName || d.name,
    href: `/dashboard/custom-dashboards/${d.id}`,
    icon: <DashboardIcon name={d.displayIcon} />,
    renderIcon: (size: number) => (
      <AppArt id={`custom-dashboard-${d.id}`} size={size} dashboardIcon={d.displayIcon}>
        <DashboardIcon name={d.displayIcon} size={Math.round(size * 0.34)} />
      </AppArt>
    ),
    group: 'dashboards' as const,
    // The owner's folder: the sidebar shows pinned dashboards under their group name.
    section: d.groupName || undefined,
    tone: 'primary' as const,
    match: (path: string) => path === `/dashboard/custom-dashboards/${d.id}`,
    dashboard: { description: d.description, updatedAt: d.updatedAt, pinned: d.pinned },
  });
  const allDashboards = canViewDashboards ? (customDashboards?.dashboards || []).map(dashboardApp) : [];
  const dashboardLinks: AppItem[] = canViewDashboards
    ? [
        item('custom-dashboards', t('webWork.shell.nav.allDashboards'), '/dashboard/custom-dashboards', IconLayoutDashboard, 'dashboards', {
          match: (path: string) => path === '/dashboard/custom-dashboards',
        }),
        // Widget Studio: the people who may make dashboards make widgets (same rule as the server).
        ...(hasPermission(Permission.MANAGE_WORKFLOWS) || userProfile?.role === 'owner' || userProfile?.role === 'admin'
          ? [item('widget-studio', t('webWidgetStudio.nav'), '/dashboard/widget-studio', IconLayoutGrid, 'dashboards')]
          : []),
        // Ungrouped first, then each group together (A-Z); the list order stays inside a group.
        ...allDashboards
          .filter((d) => d.dashboard?.pinned)
          .map((d, i) => ({ d, i }))
          .sort((a, b) =>
            (a.d.section ?? '') === (b.d.section ?? '')
              ? a.i - b.i
              : !a.d.section ? -1 : !b.d.section ? 1 : a.d.section.localeCompare(b.d.section),
          )
          .map(({ d }) => d),
      ]
    : [];

  // Operations menu (U4): Work / Track / Setup. The owner may rename any entry (Ops settings → Names).
  const opsActive = Boolean(taskEngineStatus?.active);
  const canSeeSetup = !isAgent || canSetupFms;
  const opsLabel = (id: OpsNavId, fallback: string) => opsNames.label(id, fallback);
  const opsLink = (id: OpsNavId, fallback: string, href: string, Icon: TablerIcon, sectionTitle: string, also: string[] = []): AppItem =>
    item(id, opsLabel(id, fallback), href, Icon, 'operations', {
      section: sectionTitle,
      match: (path: string) => [href, ...also].some((p) => path.startsWith(p)),
    });
  const workTitle = opsLabel('sec-work', te('nav.secWork'));
  const watchTitle = opsLabel('sec-watch', te('nav.secWatch'));
  const setupTitle = opsLabel('sec-setup', te('nav.secSetup'));
  const operationsSections: OpsSection[] = canViewOperations
    ? [
        {
          id: 'sec-work' as OpsNavId,
          title: workTitle,
          links: [
            // Plan: board, lists, calendar, production board, find block, work progress.
            ...(opsActive && canPlan && !moduleOff('fms')
              ? [opsLink('ops-planning', planningWaiting ? `${te('plan.navTitle')} · ${planningWaiting}` : te('plan.navTitle'),
                  '/dashboard/operations/planning', IconCalendarEvent, workTitle,
                  ['/dashboard/operations/board', '/dashboard/operations/blocks'])]
              : []),
            ...(!isAgent && opsActive
              ? [
                  opsLink('ops-kaam-do', te('nav.kaamDo'), '/dashboard/operations/kaam-do', IconSend, workTitle, ['/dashboard/operations/delegations']),
                  opsLink('ops-follow-up', te('nav.followUp'), '/dashboard/operations/follow-up', IconPhoneCall, workTitle),
                ]
              : []),
            // People who fill forms but don't set up workflows reach forms here.
            ...(!canSeeSetup
              ? [opsLink('ops-forms', t('webWork.shell.nav.forms'), '/dashboard/operations/forms', IconClipboardList, workTitle)]
              : []),
          ],
        },
        {
          id: 'sec-watch' as OpsNavId,
          title: watchTitle,
          links: [
            ...(!isAgent && opsActive && !moduleOff('fms')
              ? [opsLink('ops-ek-nazar', te('nav.ekNazar'), '/dashboard/operations/ek-nazar', IconChartBar, watchTitle)]
              : []),
            ...(opsActive ? [opsLink('ops-records', t('webRecords.nav'), '/dashboard/operations/records', IconTable, watchTitle)] : []),
            ...(hasPermission(Permission.MANAGE_OPERATIONS) && !moduleOff('fms')
              ? [opsLink('ops-stock', t('webWork.forms.tabStock'), '/dashboard/operations/stock', IconBox, watchTitle)]
              : []),
          ],
        },
        {
          id: 'sec-setup' as OpsNavId,
          title: setupTitle,
          links: [
            ...(canSeeSetup
              ? [opsLink('ops-workflows', te('nav.workflows'), '/dashboard/operations/workflows', IconHammer, setupTitle,
                  ['/dashboard/operations/task-engine', '/dashboard/operations/checklists', '/dashboard/operations/forms'])]
              : []),
            // Masters live on forms alone, so they show without the Task Engine.
            ...(canSeeSetup ? [opsLink('ops-masters', t('webMasters.nav'), '/dashboard/operations/masters', IconListDetails, setupTitle)] : []),
            ...(canSeeSetup && opsActive ? [opsLink('ops-buttons', te('nav.buttons'), '/dashboard/operations/buttons', IconClick, setupTitle)] : []),
            ...(!isAgent && opsActive
              ? [opsLink('ops-people', te('nav.people'), '/dashboard/operations/people', IconUsersGroup, setupTitle,
                  ['/dashboard/operations/teams', '/dashboard/operations/groups'])]
              : []),
            ...(canSeeSetup ? [opsLink('ops-settings', te('nav.opsSettings'), '/dashboard/operations/settings', IconSettings, setupTitle)] : []),
          ],
        },
      ].filter((sec) => sec.links.length > 0)
    : [];
  const operationsLinks = operationsSections.flatMap((sec) => sec.links);

  const settingsKind: 'org' | 'team' | 'profile' = canManageSettings ? 'org' : canOpenTeamSettings ? 'team' : 'profile';
  const settingsApp = {
    ...item(
      'settings',
      settingsKind === 'profile' ? t('webDesktop.app.profileSettings') : t('app.settings'),
      settingsKind === 'org' ? '/dashboard/settings/organization' : settingsKind === 'team' ? '/dashboard/settings/organization/team' : '#preferences',
      settingsKind === 'profile' ? IconUserCircle : IconSettings,
      'settings',
      { match: (path: string) => settingsKind !== 'profile' && path.startsWith('/dashboard/settings') },
    ),
    kind: settingsKind,
    ...(settingsKind === 'profile' ? { renderIcon: (size: number) => <AppArt id="profile" size={size} /> } : {}),
  };

  const agentApp = agentLink.show ? [item('agent', agentLink.label, agentLink.href, IconSparkles, 'agent', { match: (p) => p.startsWith('/dashboard/agent') })] : [];
  // English names in Title Case everywhere the desktop shows them; custom dashboards keep the name their owner typed.
  const cased = <T extends AppItem>(a: T): T => (lang === 'english' && !a.id.startsWith('custom-dashboard-') ? { ...a, label: titleCase(a.label) } : a);
  const casedNav = navLinks.map(cased);
  const casedAutomation = automationLinks.map(cased);
  const casedDashboards = dashboardLinks.map(cased);
  const casedOps = operationsLinks.map(cased);
  const casedSections = operationsSections.map((sec) => ({ ...sec, links: sec.links.map(cased) }));
  const casedSettings = cased(settingsApp);
  const dashboardApps = [...allDashboards].sort((a, b) => (b.dashboard?.updatedAt ?? '').localeCompare(a.dashboard?.updatedAt ?? ''));
  // Unpinned dashboards go after the other apps (the menu bar shows the first twelve), Settings stays last.
  const unpinned = dashboardApps.filter((d) => !d.dashboard?.pinned);
  const apps = [...agentApp.map(cased), ...casedDashboards, ...casedNav, ...casedAutomation, ...casedOps, ...unpinned, casedSettings];

  if (LEADHOOD_FOCUS) {
    // Leadhood shows only its own story: hunts, the email campaigns approved openers go to, settings.
    const keep = (a: AppItem) => LEADHOOD_APPS.has(a.id);
    return {
      agentLink: { ...agentLink, show: false },
      navLinks: casedNav.filter(keep),
      automationLinks: [],
      dashboardLinks: [],
      dashboardApps: [],
      operationsSections: [],
      operationsLinks: [],
      settingsApp: casedSettings,
      apps: [...casedNav.filter(keep), casedSettings],
      canViewOperations: false,
      canManageSettings,
      canOpenTeamSettings,
      fmsBlockers,
      opsSectionLabel: opsLabel('section', t('webWork.shell.navOperations')),
    };
  }

  return {
    agentLink,
    navLinks: casedNav,
    automationLinks: casedAutomation,
    dashboardLinks: casedDashboards,
    dashboardApps,
    operationsSections: casedSections,
    operationsLinks: casedOps,
    settingsApp: casedSettings,
    apps,
    canViewOperations,
    canManageSettings,
    canOpenTeamSettings,
    fmsBlockers,
    opsSectionLabel: opsLabel('section', t('webWork.shell.navOperations')),
  };
}

/** The menu link that matches a path best (longest href wins); the window title and the tab title. */
export function matchApp(apps: AppItem[], pathname: string): AppItem | null {
  let best: AppItem | null = null;
  for (const link of apps) {
    if (link.href.startsWith('#')) continue;
    const hit = link.match
      ? link.match(pathname)
      : link.href === '/dashboard'
        ? pathname === '/dashboard'
        : pathname === link.href || pathname.startsWith(`${link.href}/`);
    if (hit && (!best || link.href.length > best.href.length)) best = link;
  }
  return best;
}
