import { api } from '@/utils/api';

/**
 * Follow-ups from the customer file, hand-over summaries, lost reasons and win-back (chat brain v3 P14;
 * backend/src/modules/followups/context-v3). Settings live in organizations.settings.followupsV3, off by default.
 */

export type FollowupsV3Settings = {
  enabled: boolean;
  contextDrafts: boolean;
  truthfulTemplates: boolean;
  bestTime: boolean;
  promisedTimes: boolean;
  handoverContext: boolean;
  holdingLine: boolean;
  hotLeadAlert: boolean;
  lostReasons: boolean;
  winBack: boolean;
  winBackDailyCap: number;
  winBackMinPriceDropPercent: number;
  winBackCooldownDays: number;
};
export type FollowupsV3SettingsPatch = Partial<FollowupsV3Settings>;

export const FOLLOWUPS_V3_LIMITS = {
  winBackDailyCap: [1, 200],
  winBackMinPriceDropPercent: [1, 50],
  winBackCooldownDays: [14, 365],
} as const;

export const LOST_REASON_CODES = [
  'price_too_high',
  'bought_elsewhere',
  'not_stocked',
  'shade_or_design',
  'freight_or_distance',
  'not_now',
  'no_response',
  'budget_or_project_cancelled',
  'quality_or_trust',
  'just_browsing',
  'other',
] as const;
export type LostReasonCode = (typeof LOST_REASON_CODES)[number];

export type FollowupsV3Stats = {
  enabled: boolean;
  last30Days: Record<string, { count: number; costUsd: number; failedChecks: number }>;
};

export type LostReasonItem = {
  leadId: string;
  leadName: string | null;
  reason: LostReasonCode;
  label: string;
  detail: string | null;
  source: 'ai' | 'staff' | 'backfill';
  confidence: 'high' | 'medium' | 'low' | null;
  confirmed: boolean;
  lostAt: string;
};

export type WinbackStatus = 'proposed' | 'approved' | 'queued' | 'sent' | 'skipped' | 'rejected' | 'expired';
export type WinbackProposal = {
  id: string;
  leadId: string;
  leadName: string | null;
  lostReason: LostReasonCode;
  changeKind: 'price_drop' | 'now_in_stock' | 'new_arrival' | 'freight_changed';
  reasonText: string;
  evidence: Record<string, unknown>;
  message: string;
  status: WinbackStatus;
  skipReason: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export type MarketChange = { id: string; city: string; note: string; createdAt: string };

export const FOLLOWUPS_V3_KEYS = {
  settings: ['followups-v3', 'settings'] as const,
  stats: ['followups-v3', 'stats'] as const,
  winback: (status: string) => ['followups-v3', 'winback', status] as const,
  lost: (unconfirmed: boolean) => ['followups-v3', 'lost', unconfirmed] as const,
  market: ['followups-v3', 'market'] as const,
};

export const FollowupsV3Service = {
  getSettings: () => api.get<FollowupsV3Settings>('/followups-v3/settings'),
  updateSettings: (patch: FollowupsV3SettingsPatch) => api.patch<FollowupsV3Settings>('/followups-v3/settings', patch),
  stats: () => api.get<FollowupsV3Stats>('/followups-v3/stats'),
  listWinback: (status?: string) =>
    api.get<{ enabled: boolean; dailyCap: number; queuedToday: number; items: WinbackProposal[] }>(
      `/followups-v3/winback${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),
  decideWinback: (ids: string[], action: 'approve' | 'reject', messages?: Record<string, string>) =>
    api.post<{ approved: number; queued: number; rejected: number; waitingForCap: number }>('/followups-v3/winback/decide', {
      ids,
      action,
      ...(messages && Object.keys(messages).length ? { messages } : {}),
    }),
  scanWinback: (dryRun: boolean) =>
    api.post<{ proposed: number; candidates: { leadId: string; reason: string; change: string; text: string }[]; reason: string | null }>(
      '/followups-v3/winback/scan',
      { dryRun },
    ),
  lostReasons: (unconfirmed: boolean) =>
    api.get<{ reasons: { code: LostReasonCode; label: string }[]; counts: Record<string, number>; items: LostReasonItem[] }>(
      `/followups-v3/lost-reasons${unconfirmed ? '?unconfirmed=true' : ''}`,
    ),
  setLostReason: (leadId: string, reason: LostReasonCode, detail?: string) =>
    api.put(`/followups-v3/leads/${leadId}/lost-reason`, { reason, ...(detail ? { detail } : {}) }),
  marketChanges: () => api.get<MarketChange[]>('/followups-v3/winback/market-changes'),
  addMarketChange: (city: string, note: string) => api.post<MarketChange>('/followups-v3/winback/market-changes', { city, note }),
};
