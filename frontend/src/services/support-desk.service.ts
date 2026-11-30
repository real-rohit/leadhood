import api from '@/utils/api';

/** Support desk (Leadhood workspace only): support groups, escalations to FixBot, owner approvals. */

export const SUPPORT_STATUSES = [
  'open',
  'researching',
  'awaiting_approval',
  'approved',
  'fixing',
  'fixed',
  'blocked',
  'rejected',
  'cancelled',
] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export type SupportPriority = 'critical' | 'high' | 'medium' | 'low';

export const FIXBOT_JOB_STATUSES = ['running', 'fixed', 'blocked', 'nothing', 'failed', 'stopped', 'done'] as const;
export type FixbotJobStatus = (typeof FIXBOT_JOB_STATUSES)[number];

export interface FixbotJob {
  id: string;
  root: string | null;
  kind: 'fix' | 'research' | 'answer';
  status: FixbotJobStatus;
  topic: string | null;
  result: string | null;
  escalationId: string | null;
  escalationTitle: string | null;
  messageCount: number | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface FixbotControl {
  paused: boolean;
  stopJobIds: string[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface SupportOverview {
  counts: Partial<Record<SupportStatus, number>>;
  week: { fixed: number; new: number };
  supportGroups: number;
  configured: { approvalGroup: boolean; fixGroup: boolean };
  supportPaused: boolean;
  fixbot: {
    online: boolean;
    lastSeenAt: string | null;
    running: Array<{ id: string; topic?: string; startedAt?: string; kind?: string }>;
    control: FixbotControl;
  };
  recentJobs: FixbotJob[];
}

export interface SupportEscalation {
  id: string;
  tenantOrgId: string | null;
  tenantName: string | null;
  supportGroupId: string | null;
  supportGroupName: string | null;
  reporterName: string | null;
  reporterPhone: string | null;
  title: string;
  summary: string | null;
  botFindings: string | null;
  userImpact: string | null;
  suggestedPriority: SupportPriority | null;
  priority: SupportPriority;
  status: SupportStatus;
  analysis: Record<string, unknown> | null;
  decidedByName: string | null;
  decidedVia: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  fixJobId: string | null;
  fixResult: string | null;
  fixedAt: string | null;
  openQuestions: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupportNote {
  id: string;
  kind: 'question' | 'answer' | 'event';
  via: 'web' | 'whatsapp' | 'mcp' | 'bot';
  authorName: string | null;
  body: string;
  answered: boolean;
  createdAt: string;
}

export interface SupportEscalationDetail {
  escalation: SupportEscalation;
  notes: SupportNote[];
  jobs: FixbotJob[];
}

export interface SupportGroupRow {
  id: string;
  subject: string | null;
  actionType: string;
  supportOrgId: string | null;
  supportOrgName: string | null;
  openEscalations: number;
  lastMessageAt: string | null;
  lastAnswerAt: string | null;
}

export interface SupportSettings {
  approvalGroupId: string | null;
  fixGroupId: string | null;
  approverUserIds: string[];
  /** WhatsApp numbers (digits with country code) that may also approve in the approval group. */
  approverPhones: string[];
  approvalDmPhones: string[];
  supportPaused: boolean;
  /** Support groups that also get bot review cards (the workspace AI's replies to customers). */
  botReviewGroupIds: string[];
  /** F3: bot review options per supported workspace (missing = defaults). */
  botReviewWorkspaces?: Record<string, BotReviewOptions>;
}

/** numbered = reply 1 / 2 / 3 (works everywhere); poll = WhatsApp poll; buttons = experimental. */
export type BotReviewActionFormat = 'numbered' | 'poll' | 'buttons';

export type BotReviewReason = 'complaint' | 'gate_blocked' | 'safe_form' | 'fallback' | 'handover' | 'new_chat' | 'photos' | 'rate';

export interface BotReviewOptions {
  actionFormat: BotReviewActionFormat;
  dailySummary: boolean;
  /** Indian hour, 0 – 23. */
  dailySummaryHour: number;
  /** Picture of the chat on every card. */
  screenshot: boolean;
  /** Most messages on the picture, 6 – 30. */
  screenshotMessages: number;
  /** "What the AI knew" box on the picture. */
  knowBox: boolean;
  /** Which reasons send a card. */
  reasons: BotReviewReason[];
  /** Cards per hour per group, 1 – 60. */
  perHour: number;
  /** Who may approve lessons from the group (both empty = owners / admins). */
  approverUserIds: string[];
  approverPhones: string[];
}

export const DEFAULT_BOT_REVIEW_OPTIONS: BotReviewOptions = {
  actionFormat: 'numbered',
  dailySummary: true,
  dailySummaryHour: 9,
  screenshot: true,
  screenshotMessages: 20,
  knowBox: true,
  reasons: ['complaint', 'gate_blocked', 'safe_form', 'fallback', 'handover', 'new_chat', 'photos', 'rate'],
  perHour: 10,
  approverUserIds: [],
  approverPhones: [],
};

export interface BotReviewTestCardResult {
  sent: boolean;
  engine: 'v3' | 'old' | null;
  ids: number;
  customer?: string;
  error?: string;
}

export interface SupportSettingsResponse {
  settings: SupportSettings;
  members: Array<{ id: string; name: string; role: string }>;
}

export const SUPPORT_DESK_KEYS = {
  access: ['support-desk', 'access'] as const,
  overview: ['support-desk', 'overview'] as const,
  escalations: ['support-desk', 'escalations'] as const,
  escalation: (id: string) => ['support-desk', 'escalation', id] as const,
  groups: ['support-desk', 'groups'] as const,
  settings: ['support-desk', 'settings'] as const,
  jobs: ['support-desk', 'jobs'] as const,
};

export const supportDeskService = {
  access: () => api.get<{ allowed: boolean; canSendTestCard?: boolean }>('/support-desk/access'),
  overview: () => api.get<SupportOverview>('/support-desk/overview'),
  escalations: (params: { status?: SupportStatus; tenantOrgId?: string; search?: string; limit?: number } = {}) => {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
    return api.get<{ escalations: SupportEscalation[] }>('/support-desk/escalations', clean);
  },
  /** Requests list as CSV, same filters as escalations(). */
  exportEscalations: (params: { status?: SupportStatus; tenantOrgId?: string; search?: string } = {}) => {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
    return api.get<{ csv: string; filename: string; count: number }>('/support-desk/escalations/export', clean);
  },
  escalation: (id: string) => api.get<SupportEscalationDetail>(`/support-desk/escalations/${id}`),
  decide: (id: string, decision: 'approve' | 'reject' | 'done', note?: string) =>
    api.post<SupportEscalationDetail>(`/support-desk/escalations/${id}/decision`, { decision, ...(note ? { note } : {}) }),
  ask: (id: string, question: string) =>
    api.post<SupportEscalationDetail>(`/support-desk/escalations/${id}/questions`, { question }),
  groups: () => api.get<{ platformOrgId: string; groups: SupportGroupRow[] }>('/support-desk/groups'),
  settings: () => api.get<SupportSettingsResponse>('/support-desk/settings'),
  updateSettings: (body: Partial<SupportSettings>) => api.patch<SupportSettingsResponse>('/support-desk/settings', body),
  /** F3: one supported workspace's bot review options (only the sent fields change). */
  updateBotReviewWorkspace: (body: { tenantOrgId: string } & Partial<BotReviewOptions>) =>
    api.patch<SupportSettingsResponse>('/support-desk/bot-review/workspace', body),
  /** F3: post one test card into a review group (Leadhood owner / super admin). */
  sendBotReviewTestCard: (groupId: string) => api.post<BotReviewTestCardResult>('/support-desk/bot-review/test-card', { groupId }),
  jobs: (params: { limit?: number; status?: FixbotJobStatus } = {}) => {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
    return api.get<{ jobs: FixbotJob[] }>('/support-desk/fixbot/jobs', clean);
  },
  control: (body: { paused?: boolean; stopJobId?: string }) =>
    api.patch<{ control: FixbotControl }>('/support-desk/fixbot/control', body),
};
