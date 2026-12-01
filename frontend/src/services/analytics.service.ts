import api from '@/utils/api';

export type CommandCenterPeriod = 'day' | 'month' | 'year';

/** Counts named *Today / doneToday / sentToday cover the selected period; due* stay calendar-day. */
export interface CommandCenterSnapshot {
  generatedAt: string;
  timezone: string;
  period: CommandCenterPeriod;
  pulse: {
    inbound: number;
    humanOut: number;
    aiOut: number;
    activeChats: number;
    newLeads: number;
    calls: number;
    callSeconds: number;
    wonToday: number;
    enquiriesToday: number;
    /** The previous period up to the same point (yesterday / last month / last year so far). */
    yesterday: {
      inbound: number;
      humanOut: number;
      aiOut: number;
      activeChats: number;
      newLeads: number;
      calls: number;
    };
  };
  /** By hour today, by day this month, or by month this year. */
  flow: {
    unit: 'hour' | 'day' | 'month';
    current: number;
    buckets: { index: number; inbound: number; human: number; ai: number }[];
  };
  /** 7 rows (Mon..Sun) × 24 hours of customer messages, last 7 days. */
  heatmap: number[][];
  pipeline: {
    id: string;
    name: string;
    color: string | null;
    kind: string;
    count: number;
    value: number;
    movedToday: number;
  }[];
  inbox: {
    open: number;
    unassigned: number;
    aiActive: number;
    aiPaused: number;
    escalated: number;
    unreadChats: number;
    awaiting: number;
    oldestWaitMinutes: number;
  };
  tasks: { open: number; overdue: number; dueToday: number; doneToday: number };
  followups: { dueToday: number; overdue: number; sentToday: number; respondedToday: number };
  enquiries: { today: number; needsReview: number };
  sources: { source: string; today: number; period: number }[];
  demand: { productId: string; name: string; leads: number; week: number }[];
  broadcasts: {
    live: number;
    paused: number;
    sent: number;
    delivered: number;
    failed: number;
    queued: number;
  } | null;
  ai: {
    calls: number;
    tokens: number;
    cost: number;
    latencyMs: number;
    lastHour: number;
    ops: { op: string; count: number }[];
  } | null;
  escalationReasons: { category: string; count: number }[];
  /** Last 24h of messages, new leads and escalations, newest first — seeds the live stream. */
  recentEvents: {
    id: string;
    kind: 'message' | 'lead' | 'alert';
    sub: string;
    at: string | null;
    who: string | null;
    actor: string | null;
    detail: string;
    conversationId: string | null;
    leadId: string | null;
  }[];
  agents: {
    userId: string;
    name: string;
    role: string;
    messagesToday: number;
    callsToday: number;
    callSeconds: number;
    tasksDone: number;
    tasksOpen: number;
    tasksOverdue: number;
    unreadChats: number;
    openLeads: number;
    lastActiveAt: string | null;
  }[];
  lines: {
    id: string;
    name: string;
    phoneNumber: string | null;
    status: string;
    lastSeenAt: string | null;
    aiMode: string;
  }[];
  activity: {
    id: string;
    type: string;
    description: string;
    at: string | null;
    leadId: string;
    leadName: string;
    actor: string | null;
  }[];
}

class AnalyticsService {
  async getSummary() {
    return api.get<any>('/analytics/summary');
  }

  /** Live Command Center snapshot (today's pulse, pipeline, inbox, team, lines). */
  async getCommandCenter(period: CommandCenterPeriod = 'day') {
    return api.get<CommandCenterSnapshot>('/analytics/command-center', { period });
  }

  async getLeadsOverview() {
    return api.get<any>('/analytics/leads-overview');
  }

  async getSalesOverview() {
    return api.get<any>('/analytics/sales');
  }

  async getProductPerformance() {
    return api.get<any[]>('/analytics/products');
  }

  async getTeamPerformance() {
    return api.get<any[]>('/analytics/team');
  }

  async getRecentConversations() {
    return api.get<any[]>('/analytics/recent-conversations');
  }

  async getLeadsExtractionInsights(opts?: { full?: boolean; [key: string]: any }) {
    const { full, ...rest } = opts || {};
    return api.get<{
      widgets: Array<{
        fieldKey: string;
        label: string;
        source: string;
        type: string;
        filterOp: 'eq' | 'contains';
        aliases?: string[];
        /** Lead Fields role (city, timeline, …) */
        role?: string;
        values: { label: string; count: number; value?: string }[];
        fillRate: number;
        missingCount?: number;
      }>;
      fillRates: Array<{
        fieldKey: string;
        label: string;
        source: string;
        fillRate: number;
      }>;
      total: number;
    }>('/analytics/leads-extraction-insights', {
      ...(full ? { full: '1' } : {}),
      ...rest,
    });
  }

  async getPhotoGalleryInsights(opts?: { full?: boolean }) {
    return api.get<{
      widgets: Array<{
        fieldKey: string;
        label: string;
        source: string;
        type: string;
        filterOp: 'eq' | 'contains';
        aliases?: string[];
        values: { label: string; count: number; value?: string }[];
        fillRate: number;
        missingCount?: number;
      }>;
      fillRates: Array<{
        fieldKey: string;
        label: string;
        source: string;
        fillRate: number;
      }>;
      total: number;
    }>(
      '/analytics/photo-gallery-insights',
      opts?.full ? { full: '1' } : undefined,
    );
  }
}

export const analyticsService = new AnalyticsService();
export default analyticsService;
