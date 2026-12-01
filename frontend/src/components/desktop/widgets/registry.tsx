'use client';

import {
  IconAlertCircle,
  IconBuildingFactory2,
  IconHandStop,
  IconMessageCircle,
  IconPhoneCall,
  IconRobot,
  IconClockHour4,
  IconCalendar,
  IconChecklist,
  IconClock,
  IconFilter,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconNote,
  IconSparkles,
  IconSun,
  IconTarget,
  IconBuildingStore,
  IconUserPlus,
  IconBug,
  IconCoin,
} from '@tabler/icons-react';
import { Permission } from '@/utils/permissions';
import type { WidgetAccess, WidgetDef, WidgetKind } from './types';
import { ClockWidget } from './kinds/Clock';
import { TodayWidget } from './kinds/Today';
import { FunnelWidget } from './kinds/Funnel';
import { TargetWidget } from './kinds/Target';
import { TasksWidget } from './kinds/Tasks';
import { EscalationsWidget } from './kinds/Escalations';
import { AiSpendWidget } from './kinds/AiSpend';
import { CalendarWidget } from './kinds/Calendar';
import { NoteWidget } from './kinds/Note';
import { DashboardWidget } from './kinds/Dashboard';
import { UnreadChatsWidget } from './kinds/UnreadChats';
import { FollowUpsWidget } from './kinds/FollowUps';
import { NeedsYouWidget } from './kinds/NeedsYou';
import { FactoryWidget } from './kinds/Factory';
import { CallsWidget } from './kinds/Calls';
import { AiEmployeesWidget } from './kinds/AiEmployees';
import { CustomWidgetBody } from './kinds/Custom';
import { PlatformAiSpendWidget, PlatformErrorsWidget, PlatformSignupsWidget, PlatformTenantsWidget } from './kinds/Platform';

const everyone = () => true;
const inbox = (a: WidgetAccess) => a.hasPermission(Permission.READ_INBOX);
const analytics = (a: WidgetAccess) => a.hasPermission(Permission.READ_ANALYTICS);
/** /ai/credits/summary is owner / admin only on the server. */
const ownerAdmin = (a: WidgetAccess) => a.role === 'owner' || a.role === 'admin';
const leadsWork = (a: WidgetAccess) => a.hasPermission(Permission.MANAGE_LEADS);
const operations = (a: WidgetAccess) => a.hasPermission(Permission.VIEW_OPERATIONS) || a.hasPermission(Permission.MANAGE_OPERATIONS);
/** Same people as the AI employees side dock (Settings → AI Employees). */
const employees = (a: WidgetAccess) => a.role === 'owner' || a.role === 'admin' || a.role === 'super_admin';
/** Platform numbers: the Leadhood Super Admin in their own org. */
const platform = (a: WidgetAccess) => a.platform === true;

/**
 * Every widget, in gallery order. `canSee` mirrors what the server lets this member read, so an
 * agent is never offered a widget that would come back empty or 403. The data itself is still
 * scoped server-side (an agent's Today / Tasks / Waiting are their own).
 */
export const WIDGETS: WidgetDef[] = [
  { kind: 'platformTenants', title: 'webPlatform.widget.tenants', blurb: 'webPlatform.widget.tenantsBlurb', about: 'webDesktopWidgets.about.platformTenants', sizes: ['small', 'medium'], defaultSize: 'medium', accent: 'var(--color-series-1)', icon: IconBuildingStore, canSee: platform, Body: PlatformTenantsWidget },
  { kind: 'platformSignups', title: 'webPlatform.widget.signups', blurb: 'webPlatform.widget.signupsBlurb', about: 'webDesktopWidgets.about.platformSignups', sizes: ['small', 'medium'], defaultSize: 'medium', accent: 'var(--color-status-success-fg)', icon: IconUserPlus, canSee: platform, Body: PlatformSignupsWidget },
  { kind: 'platformAiSpend', title: 'webPlatform.widget.aiSpend', blurb: 'webPlatform.widget.aiSpendBlurb', about: 'webDesktopWidgets.about.platformAiSpend', sizes: ['small', 'medium'], defaultSize: 'medium', accent: 'var(--color-series-5)', icon: IconCoin, canSee: platform, Body: PlatformAiSpendWidget },
  { kind: 'platformErrors', title: 'webPlatform.widget.errors', blurb: 'webPlatform.widget.errorsBlurb', about: 'webDesktopWidgets.about.platformErrors', sizes: ['small', 'medium'], defaultSize: 'medium', accent: 'var(--color-status-danger-fg)', icon: IconBug, canSee: platform, Body: PlatformErrorsWidget },
  { kind: 'unreadChats', title: 'webDesktopWidgets.unread.title', blurb: 'webDesktopWidgets.unread.blurb', about: 'webDesktopWidgets.about.unreadChats', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', accent: 'var(--color-series-1)', icon: IconMessageCircle, canSee: inbox, Body: UnreadChatsWidget },
  { kind: 'needsYou', title: 'webDesktopWidgets.needsYou.title', blurb: 'webDesktopWidgets.needsYou.blurb', about: 'webDesktopWidgets.about.needsYou', sizes: ['small', 'medium', 'large'], defaultSize: 'small', accent: 'var(--color-status-danger-fg)', icon: IconHandStop, canSee: inbox, Body: NeedsYouWidget },
  { kind: 'followups', title: 'webDesktopWidgets.followups.title', blurb: 'webDesktopWidgets.followups.blurb', about: 'webDesktopWidgets.about.followups', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', accent: 'var(--color-status-warning-fg)', icon: IconClockHour4, canSee: leadsWork, Body: FollowUpsWidget },
  { kind: 'calls', title: 'webDesktopWidgets.calls.title', blurb: 'webDesktopWidgets.calls.blurb', about: 'webDesktopWidgets.about.calls', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', accent: 'var(--color-status-success-fg)', icon: IconPhoneCall, canSee: everyone, Body: CallsWidget },
  { kind: 'factory', title: 'webDesktopWidgets.factory.title', blurb: 'webDesktopWidgets.factory.blurb', about: 'webDesktopWidgets.about.factory', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', accent: 'var(--color-series-4)', icon: IconBuildingFactory2, canSee: operations, Body: FactoryWidget },
  { kind: 'aiEmployees', title: 'webDesktopWidgets.aiEmployees.title', blurb: 'webDesktopWidgets.aiEmployees.blurb', about: 'webDesktopWidgets.about.aiEmployees', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', accent: 'var(--color-series-5)', icon: IconRobot, canSee: employees, Body: AiEmployeesWidget },
  { kind: 'today', title: 'webDesktopWidgets.today.title', blurb: 'webDesktopWidgets.today.blurb', about: 'webDesktopWidgets.about.today', sizes: ['small', 'medium', 'large', 'xlarge'], defaultSize: 'medium', accent: 'var(--color-series-1)', icon: IconSun, canSee: inbox, Body: TodayWidget },
  { kind: 'tasks', title: 'webDesktopWidgets.tasks.title', blurb: 'webDesktopWidgets.tasks.blurb', about: 'webDesktopWidgets.about.tasks', sizes: ['small', 'medium', 'large', 'xlarge'], defaultSize: 'large', accent: 'var(--color-status-warning-fg)', icon: IconChecklist, canSee: everyone, Body: TasksWidget },
  { kind: 'escalations', title: 'webDesktopWidgets.escalations.title', blurb: 'webDesktopWidgets.escalations.blurb', about: 'webDesktopWidgets.about.escalations', sizes: ['small', 'medium'], defaultSize: 'small', accent: 'var(--color-status-danger-fg)', icon: IconAlertCircle, canSee: inbox, Body: EscalationsWidget },
  { kind: 'funnel', title: 'webDesktopWidgets.funnel.title', blurb: 'webDesktopWidgets.funnel.blurb', about: 'webDesktopWidgets.about.funnel', sizes: ['small', 'medium', 'large', 'xlarge'], defaultSize: 'medium', accent: 'var(--color-series-3)', icon: IconFilter, canSee: analytics, Body: FunnelWidget },
  { kind: 'target', title: 'webDesktopWidgets.target.title', blurb: 'webDesktopWidgets.target.blurb', about: 'webDesktopWidgets.about.target', sizes: ['small', 'medium', 'large'], defaultSize: 'small', accent: 'var(--color-status-success-fg)', icon: IconTarget, canSee: everyone, Body: TargetWidget },
  { kind: 'calendar', title: 'webDesktopWidgets.calendar.title', blurb: 'webDesktopWidgets.calendar.blurb', about: 'webDesktopWidgets.about.calendar', sizes: ['small', 'medium', 'large', 'xlarge'], defaultSize: 'medium', accent: 'var(--color-status-danger-fg)', icon: IconCalendar, canSee: everyone, Body: CalendarWidget },
  { kind: 'clock', title: 'webDesktopWidgets.clock.title', blurb: 'webDesktopWidgets.clock.blurb', about: 'webDesktopWidgets.about.clock', sizes: ['small', 'medium', 'large'], defaultSize: 'small', accent: 'var(--color-text-secondary)', icon: IconClock, canSee: everyone, Body: ClockWidget },
  { kind: 'aiSpend', title: 'webDesktopWidgets.aiSpend.title', blurb: 'webDesktopWidgets.aiSpend.blurb', about: 'webDesktopWidgets.about.aiSpend', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', accent: 'var(--color-series-5)', icon: IconSparkles, canSee: ownerAdmin, Body: AiSpendWidget },
  { kind: 'note', title: 'webDesktopWidgets.note.title', blurb: 'webDesktopWidgets.note.blurb', about: 'webDesktopWidgets.about.note', sizes: ['small', 'medium', 'large'], defaultSize: 'small', accent: 'var(--color-status-caution-fg)', icon: IconNote, canSee: everyone, Body: NoteWidget },
  { kind: 'dashboard', title: 'webDesktopWidgets.dashboard.title', blurb: 'webDesktopWidgets.dashboard.blurb', about: 'webDesktopWidgets.about.dashboard', sizes: ['small', 'medium', 'large', 'xlarge'], defaultSize: 'medium', accent: 'var(--color-series-2)', icon: IconLayoutDashboard, canSee: everyone, Body: DashboardWidget },
];

/**
 * Widget Studio widgets: one generic entry; each published widget becomes its own gallery entry
 * (name, icon, colour, sizes) through useCustomWidgetDefs (kinds/Custom.tsx). Not in WIDGETS, so
 * the gallery never lists the generic one. The server decides who sees each widget.
 */
export const CUSTOM_WIDGET_DEF: WidgetDef = { kind: 'custom', title: 'webWidgetStudio.widget.title', blurb: 'webWidgetStudio.widget.blurb', about: 'webDesktopWidgets.about.custom', sizes: ['small', 'medium', 'large', 'xlarge'], defaultSize: 'small', accent: 'var(--color-series-1)', icon: IconLayoutGrid, canSee: everyone, Body: CustomWidgetBody };

export const WIDGET_BY_KIND: Record<WidgetKind, WidgetDef> = Object.fromEntries([...WIDGETS, CUSTOM_WIDGET_DEF].map((w) => [w.kind, w])) as Record<WidgetKind, WidgetDef>;

/** Where a tap on a widget goes (app ids for the Desktop shell). */
export const WIDGET_APP: Record<WidgetKind, string | null> = {
  today: 'inbox',
  tasks: 'tasks',
  escalations: 'escalations',
  funnel: 'leads',
  target: 'team-app',
  calendar: 'calendar',
  clock: null,
  aiSpend: 'ai-credits',
  note: null,
  dashboard: 'custom-dashboards',
  unreadChats: 'inbox',
  needsYou: 'escalations',
  followups: 'followups',
  calls: '/dashboard/team?tab=calls',
  factory: '/dashboard/operations',
  aiEmployees: '/dashboard/settings/organization/ai-employees',
  // A custom widget is used where it is (its buttons work); no tap-through.
  custom: null,
  platformTenants: '/dashboard/platform?tab=tenants',
  platformSignups: '/dashboard/platform?tab=tenants',
  platformAiSpend: '/dashboard/tenants/usage',
  platformErrors: '/dashboard/platform?tab=audit',
};
