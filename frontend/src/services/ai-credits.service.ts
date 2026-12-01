import api from '@/utils/api';

/** What a workspace sees of its AI credits (credits only, never money). */
export interface AiCreditsView {
  enabled: boolean;
  unlimited: boolean;
  ownKey?: boolean;
  plan?: string;
  period?: string;
  resetsAt?: string | null;
  allowance?: number;
  used?: number;
  topupLeft?: number;
  left?: number;
  usedPct?: number;
  warnPct?: number;
  warning?: boolean;
  exhausted?: boolean;
  upsell?: 'none' | 'upgrade' | 'topup';
  /** Credits per US dollar of AI cost (0 = unknown): screens turn USD costs and caps into credits. */
  creditsPerUsd?: number;
}

export interface AiCreditsDetails extends AiCreditsView {
  usageByArea: Array<{ service: string | null; operation: string; calls: number; credits: number }>;
  actionCosts: Array<{ action: string; credits: number }>;
  topup: {
    allowed: boolean;
    plan: string;
    /** INR (prices with GST) or USD (no GST added). Missing = INR. */
    currency?: 'INR' | 'USD';
    validityDays: number;
    /** priceWithGst is the amount charged in that currency. */
    packs: Array<{ id: string; credits: number; price: number; priceWithGst: number }>;
  };
  topups: Array<{ id: string; credits: number; creditsLeft: number; status: string; shortUrl: string | null; paidAt: string | null; expiresAt: string | null; createdAt: string }>;
}

/** Header widget (owner / admin): spend today / this week / this month in India time + the quota. */
export interface AiSpendSummary {
  /** metered: credits count; internal: Leadhood's own workspaces (no limit); not_enforced: credits off; own_key: own AI key. */
  mode: 'metered' | 'internal' | 'not_enforced' | 'own_key';
  enabled: boolean;
  exempt: boolean;
  billedBy: string;
  plan: string | null;
  today: number;
  week: number;
  month: number;
  /** null = no limit. */
  quotaTotal: number | null;
  quotaUsed: number;
  remaining: number | null;
  usedPct: number;
  warnPct: number;
  warning: boolean;
  exhausted: boolean;
  topupBalance: number;
  canBuyTopup: boolean;
  cta: 'topup' | 'upgrade' | 'none';
  creditPeriod: string | null;
  resetsAt: string | null;
  periods: { timezone: string; dayStart: string; weekStart: string; monthStart: string };
  generatedAt: string;
}

export const aiCreditsService = {
  status: () => api.get<AiCreditsView>('/ai/credits'),
  summary: () => api.get<AiSpendSummary>('/ai/credits/summary'),
  details: () => api.get<AiCreditsDetails>('/ai/credits/details'),
  buy: (packId: string) =>
    api.post<{ topupId: string; paymentLink: string | null; credits: number; amountWithGst: number }>('/ai/credits/topups', { packId }),
  refresh: (topupId: string) => api.post<{ status: string; credits: number }>(`/ai/credits/topups/${topupId}/refresh`, {}),
};
