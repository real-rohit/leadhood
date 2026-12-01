import api from '@/utils/api';

/** Same shapes as backend/src/modules/ai/utils/tenants-usage.util.ts. */
export const USAGE_AREAS = ['chat', 'embeddings', 'stt', 'tts', 'image', 'video', 'whatsapp'] as const;
export type UsageArea = (typeof USAGE_AREAS)[number];
export type TenantStatus = 'trial' | 'active' | 'locked';
export type TenantsUsageSort = 'cost' | 'margin' | 'credits' | 'used_pct' | 'name';

export interface SpendView {
  calls: number;
  credits: number;
  revenueCredits: number;
  revenueInr: number;
  costUsd: number;
  costInr: number;
  marginInr: number;
  ownKeyUsd: number;
}

export interface TenantUsageRow {
  organizationId: string;
  name: string;
  slug: string | null;
  plan: string;
  status: TenantStatus;
  billedBy: string;
  exempt: boolean;
  byok: boolean;
  credits: {
    period: string;
    resetsAt: string | null;
    unlimited: boolean;
    quota: number | null;
    used: number;
    remaining: number | null;
    usedPct: number | null;
    nearQuota: boolean;
    exhausted: boolean;
    topupBalance: number;
    topupsThisMonth: { count: number; credits: number; inr: number };
  };
  spend: { today: SpendView; week: SpendView; month: SpendView };
  byArea: Record<UsageArea, SpendView>;
  lossMaking: boolean;
}

export interface TenantsUsageTotals {
  tenants: number;
  nearQuota: number;
  lossMaking: number;
  topupsThisMonth: { count: number; credits: number; inr: number };
  spend: { today: SpendView; week: SpendView; month: SpendView };
  byArea: Record<UsageArea, SpendView>;
}

export interface TenantsUsageTrendPoint {
  day: string;
  calls: number;
  credits: number;
  revenueInr: number;
  costInr: number;
  marginInr: number;
}

export interface TenantsUsageReport {
  generatedAt: string;
  timezone: string;
  periods: { today: string; weekStart: string; monthStart: string; trendStart: string };
  settings: { margin: number; usdInr: number; creditsPerRupee: number; warnPct: number; enabled: boolean };
  rows: TenantUsageRow[];
  totals: TenantsUsageTotals;
  filteredTotals: TenantsUsageTotals;
  trend: TenantsUsageTrendPoint[];
}

export interface TenantUsageDetail {
  tenant: TenantUsageRow;
  periods: TenantsUsageReport['periods'];
  settings: TenantsUsageReport['settings'];
  trend: TenantsUsageTrendPoint[];
  topFeatures: Array<{ operationType: string; service: string | null } & SpendView>;
  byService: Array<{ service: string } & SpendView>;
  topUsers: Array<{ userId: string | null; name: string | null; email: string | null } & SpendView>;
  bigCalls: Array<{
    id: string;
    createdAt: string;
    operationType: string;
    provider: string;
    model: string;
    billedBy: string | null;
    credits: number;
    costUsd: number;
    costInr: number;
    user: string | null;
  }>;
}

export interface TenantsUsageQuery {
  plan?: string;
  filter?: 'all' | 'near_quota' | 'loss_making';
  search?: string;
  sort?: TenantsUsageSort;
}

/** Leadhood workspace → Tenants → AI usage (owner / admin of the Leadhood workspace only). */
export const tenantsUsageService = {
  access: () => api.get<{ allowed: boolean }>('/ai/tenants-usage/access'),
  report: () => api.get<TenantsUsageReport>('/ai/tenants-usage'),
  csv: (q: TenantsUsageQuery) => api.get<{ filename: string; csv: string }>('/ai/tenants-usage/csv', q as Record<string, string>),
  detail: (organizationId: string) => api.get<TenantUsageDetail>(`/ai/tenants-usage/${organizationId}`),
};
