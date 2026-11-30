'use client';

import { useQuery } from '@tanstack/react-query';
import type { CalendarItem, CalendarViewData } from '@/components/calendar/calendarTypes';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { analyticsService, type CommandCenterSnapshot } from '@/services/analytics.service';
import { aiCreditsService, type AiSpendSummary } from '@/services/ai-credits.service';
import WorkTargetsService, { type WorkTargetsProgress } from '@/services/work-targets.service';
import { dashboardsApi, DASHBOARDS_KEY } from '@/components/custom-dashboards/api';
import { useLiveInvalidate } from '@/lib/live/live-bus';
import { CallsService, type CallsSummary } from '@/services/calls.service';

/**
 * Data for the desktop widgets. Every hook reads an endpoint the web app already uses, through the
 * same services, so the server applies the member's own scope (an agent only gets their numbers).
 * Refetch every minute while the desktop is open; react-query shares one request across widgets.
 */
const LIVE = { staleTime: 30_000, refetchInterval: 60_000, retry: 1 } as const;

/** One read for Today, Funnel, Escalations backup and Won: the Command Center snapshot (today). */
export function useTodaySnapshot(enabled = true) {
  return useQuery<CommandCenterSnapshot>({
    queryKey: ['command-center', 'day'],
    queryFn: () => analyticsService.getCommandCenter('day'),
    enabled,
    ...LIVE,
  });
}

export interface EscalationCounts {
  needs_agent?: number;
  agent_engaged?: number;
  all_paused?: number;
  [key: string]: number | undefined;
}

export function useEscalationCounts(enabled = true) {
  return useQuery<EscalationCounts>({
    queryKey: ['desktop-widgets', 'escalation-counts'],
    queryFn: () => api.get<EscalationCounts>('/admin/escalations/counts'),
    enabled,
    ...LIVE,
  });
}

/** Owner / admin only (the endpoint is role-guarded). Credits, never money. */
export function useAiSpend(enabled = true) {
  return useQuery<AiSpendSummary>({
    queryKey: ['ai-credits', 'summary'],
    queryFn: () => aiCreditsService.summary(),
    enabled,
    ...LIVE,
  });
}

export interface TodayTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueAt: string | null;
  isOverdue: boolean;
  leadName: string | null;
}

/**
 * My open tasks to do now: the Tasks page's "Today" segment (due today, or no due date) plus its
 * "Overdue" segment (due on an earlier day, still open), the late ones marked late. The "Today"
 * segment alone left out every task that went overdue before today.
 */
export function useTasksToday(enabled = true) {
  return useQuery<TodayTask[]>({
    queryKey: ['desktop-widgets', 'tasks-today'],
    queryFn: async () => {
      const [today, overdue] = await Promise.all([
        api.get<TodayTask[]>('/tasks', { tab: 'agent', segment: 'today', mine: 'true' }),
        api.get<TodayTask[]>('/tasks', { tab: 'agent', segment: 'overdue', mine: 'true' }),
      ]);
      const seen = new Set<string>();
      return [...(overdue ?? []).map((r) => ({ ...r, isOverdue: true })), ...(today ?? [])].filter((r) => {
        if (seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
      });
    },
    enabled,
    ...LIVE,
  });
}

/** One item of today from the AI calendar (GET /calendar/view, see components/calendar/calendarTypes.ts). */
export type CalendarEvent = Pick<
  CalendarItem,
  'key' | 'id' | 'type' | 'title' | 'dueAt' | 'startAt' | 'leadId' | 'leadName' | 'status' | 'done' | 'owner' | 'allDay'
>;

/** Today's calendar for the viewer: their own items, Veda's, and their AI employees'. */
export function useCalendarToday(enabled = true) {
  const day = dayjs().format('YYYY-MM-DD');
  return useQuery<CalendarViewData, Error, CalendarEvent[]>({
    queryKey: ['desktop-widgets', 'calendar', day],
    queryFn: () =>
      api.get<CalendarViewData>('/calendar/view', {
        from: dayjs().startOf('day').toISOString(),
        to: dayjs().endOf('day').toISOString(),
      }),
    enabled,
    ...LIVE,
    select: (v) => {
      const mine = new Set((v?.people ?? []).filter((p) => p.me || p.mine).map((p) => p.id));
      return (v?.items ?? [])
        .filter((i) => i.owner.kind === 'veda' || (!!i.owner.id && mine.has(i.owner.id)))
        .sort((a, b) => dayjs(a.startAt).valueOf() - dayjs(b.startAt).valueOf());
    },
  });
}

export function useTargetsToday(enabled = true) {
  return useQuery<WorkTargetsProgress>({
    queryKey: ['desktop-widgets', 'work-targets', 'day'],
    queryFn: () => WorkTargetsService.getProgress('day'),
    enabled,
    ...LIVE,
  });
}

export function useDashboards(enabled = true) {
  return useQuery({
    queryKey: [...DASHBOARDS_KEY],
    queryFn: () => dashboardsApi.list(),
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}

// ---- Daily-work widgets (Unread chats, Follow-ups, Needs you, Factory, Calls). Quantities only.

export interface UnreadChat {
  id: string;
  unreadCount: number;
  lastMessageAt: string | null;
  customerPhone?: string | null;
  customer?: { name?: string | null } | null;
  lead?: { name?: string | null } | null;
  lastMessage?: { content?: string | null; mediaType?: string | null } | null;
}

/** Chats with unread messages, newest first (`status=unread`; an agent only gets their own chats). */
export function useUnreadChats(enabled = true) {
  return useQuery<{ items: UnreadChat[]; total: number }>({
    queryKey: ['desktop-widgets', 'unread-chats'],
    queryFn: () => api.get('/inbox/conversations', { status: 'unread', sort: 'last_message', limit: 3 }),
    enabled,
    ...LIVE,
  });
}

export interface FollowupsSummary {
  /** Everything due by the end of today (late included). */
  scheduledToday: number;
  overdue: number;
}

export interface DueFollowup {
  id: string;
  leadId: string | null;
  dueAt: string;
  lead?: { id: string; name?: string | null; phone?: string | null } | null;
}

export function useFollowupsSummary(enabled = true) {
  return useQuery<FollowupsSummary>({
    queryKey: ['followups-summary'],
    queryFn: () => api.get('/v1/followups/monitor/summary'),
    enabled,
    ...LIVE,
  });
}

/** Today's follow-ups (late first: the server sorts by due time), one row per lead. */
export function useFollowupsToday(enabled = true) {
  return useQuery<DueFollowup[]>({
    queryKey: ['desktop-widgets', 'followups-today'],
    queryFn: () => api.get('/v1/followups', { view: 'today' }),
    enabled,
    ...LIVE,
    select: (rows) => {
      const seen = new Set<string>();
      return [...(rows ?? [])]
        .sort((a, b) => dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf())
        .filter((r) => {
          const k = r.leadId ?? r.id;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
    },
  });
}

export interface WaitingEscalation {
  leadId: string;
  conversationId: string | null;
  leadName: string | null;
  customerPhone?: string | null;
  pausedSince?: string | null;
  customerWaitingAt?: string | null;
}

/** Customers who need a person, the longest waiting first (team-scoped on the server). */
export function useWaitingEscalations(enabled = true) {
  return useQuery<{ items: WaitingEscalation[]; counts: EscalationCounts }>({
    queryKey: ['desktop-widgets', 'escalations-waiting'],
    queryFn: () => api.get('/admin/escalations', { status: 'needs_agent', sort: 'paused_longest', limit: 5 }),
    enabled,
    ...LIVE,
  });
}

export interface PendingApproval {
  id: string;
  artifactId: string | null;
  customerName: string | null;
  customerPhone?: string | null;
  createdAt: string;
}

/** Discount approvals waiting (owner / admin / manager: `manage_workflows`). */
export function usePendingApprovals(enabled = true) {
  return useQuery<PendingApproval[]>({
    queryKey: ['desktop-widgets', 'approvals'],
    queryFn: () => api.get('/v1/approvals'),
    enabled,
    ...LIVE,
    select: (rows) => [...(rows ?? [])].sort((a, b) => dayjs(a.createdAt).valueOf() - dayjs(b.createdAt).valueOf()),
  });
}

export interface FactoryToday {
  orgWide: boolean;
  dueToday: number;
  late: number;
  blocked: number;
  doneToday: number;
  blockedSteps: { stepId: string; name: string; count: number }[];
  /** null when this member may not read the stock book. */
  lowStock: number | null;
  lowStockItems: { id: string; name: string }[];
}

/** FMS slips due / late / blocked today and low stock (`GET /operations/factory-today`). */
export function useFactoryToday(enabled = true) {
  return useQuery<FactoryToday>({
    queryKey: ['desktop-widgets', 'factory-today'],
    queryFn: () => api.get('/operations/factory-today'),
    enabled,
    ...LIVE,
  });
}

/** Today's calls per agent (an agent only gets their own row). */
export function useCallsToday(enabled = true) {
  const day = dayjs().format('YYYY-MM-DD');
  return useQuery<CallsSummary>({
    queryKey: ['desktop-widgets', 'calls-today', day],
    queryFn: () => CallsService.getSummary(dayjs().startOf('day').toISOString(), dayjs().endOf('day').toISOString()),
    enabled,
    ...LIVE,
  });
}

/**
 * Live refresh for the desktop widgets: a change anywhere in Leadhood (record:changed) refetches the
 * widgets that show that kind of record at once; the minute poll above stays as a safety net
 * (incoming WhatsApp messages, for example, have their own socket events).
 */
export function useLiveWidgets() {
  useLiveInvalidate(['task', 'followup', 'lead', 'ops_entry', 'conversation', 'escalation'], [
    ['command-center', 'day'],
    ['desktop-widgets'],
    ['followups-summary'],
  ]);
}
