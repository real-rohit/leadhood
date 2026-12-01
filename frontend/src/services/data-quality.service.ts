import api from '@/utils/api';

/** Data health (package S4). REST contract: backend/src/modules/data-quality/README.md. Owner / admin. */

export type DqCheck =
  | 'duplicate_phone'
  | 'likely_duplicate_name_city'
  | 'no_phone'
  | 'city_not_normalised'
  | 'source_not_normalised'
  | 'sale_unlinked'
  | 'sale_no_value'
  | 'stage_without_activity'
  | 'name_not_a_name'
  | 'form_entry_deleted_lead';
export type DqFix = 'merge' | 'normalise' | 'link' | 'open' | 'log_activity' | 'relink';
export type DqKind = 'city' | 'customer_type' | 'lead_source';

export interface DqSummary {
  totalLeads: number;
  checks: Array<{ check: DqCheck; rows: number; leads: number; fix: DqFix }>;
  mergeAvailable: boolean;
  mergeReasonCode: string | null;
}

export interface DqLeadCard {
  id: string;
  name: string;
  phone: string | null;
  source: string | null;
  createdAt: string;
  updatedAt: string;
  stageId: string | null;
  stageName: string | null;
  stageKind: string | null;
  ownerName: string | null;
  city: string | null;
  rawValue?: string | null;
  loggedStageId?: string | null;
}

export interface DqRows {
  check: DqCheck;
  fix: DqFix;
  rows: any[];
  mergeAvailable: boolean;
  mergeReasonCode: string | null;
}

export interface DqItem {
  id: string;
  key: string;
  label: string;
  aliases: string[];
  region: string | null;
  country: string | null;
  isOther: boolean;
  status: 'active' | 'proposed' | 'retired';
  origin: string;
  leadCount?: number;
}

export interface DqResolveResult {
  runId: string | null;
  dryRun: boolean;
  costUsd: number;
  counts: { leads: number; withText: number; said: number; inferred: number; derived: number; model: number; newItemsProposed: number; unresolved: number; kept: number; modelCalls: number };
}

export interface DqProposal {
  id: string;
  kind: 'sale' | 'payment' | 'dispatch' | 'visit' | 'complaint';
  status: string;
  leadId: string | null;
  leadName: string | null;
  customerName: string | null;
  sourceType: 'lead_note' | 'call_summary' | 'group_message' | 'photo' | 'voice_note';
  summary: string;
  evidence: string | null;
  payload: { amount?: number; currency?: string; product?: string; quantity?: number; unit?: string; customerPhone?: string; at?: string };
  confidence: number | null;
  createdAt: string;
}

export interface DqSettings {
  structuringJob: boolean;
  structuringLookbackDays: number;
  structuringMaxItems: number;
  structuringSources: { leadNotes: boolean; callSummaries: boolean; groupMessages: boolean; voiceNotes: boolean; photos: boolean };
  resolverUseModel: boolean;
  resolverNightly: boolean;
}

export const DQ_KEYS = {
  summary: ['data-quality', 'summary'] as const,
  rows: (check: string, offset: number) => ['data-quality', 'rows', check, offset] as const,
  list: (kind: string) => ['data-quality', 'list', kind] as const,
  proposals: (status: string) => ['data-quality', 'proposals', status] as const,
  settings: ['data-quality', 'settings'] as const,
};

export const DataQualityService = {
  summary: () => api.get<DqSummary>('/data-quality/summary'),
  rows: (check: DqCheck, offset = 0, limit = 50) => api.get<DqRows>(`/data-quality/checks/${check}`, { offset, limit }),
  logActivity: (leadId: string) => api.post<{ leadId: string; written: boolean }>(`/data-quality/fix/log-activity/${leadId}`),
  relink: (submissionId: string, leadId?: string) => api.post(`/data-quality/fix/relink-entry/${submissionId}`, leadId ? { leadId } : {}),
  merge: (keepLeadId: string, mergeLeadIds: string[]) => api.post('/data-quality/fix/merge', { keepLeadId, mergeLeadIds }),
  list: (kind: DqKind) => api.get<DqItem[]>(`/data-quality/lists/${kind}`),
  saveItem: (kind: DqKind, item: { key?: string; label: string; aliases?: string[]; region?: string | null; country?: string | null }) =>
    api.post<DqItem>(`/data-quality/lists/${kind}/items`, item),
  setItemStatus: (kind: DqKind, key: string, status: 'active' | 'retired') => api.patch(`/data-quality/lists/${kind}/items/${key}`, { status }),
  propose: (kind: DqKind, apply: boolean) =>
    api.post<{ groups: number; alreadyOnList: number; proposed: Array<{ key: string; label: string; variants: string[]; leads: number }>; applied: boolean }>(
      `/data-quality/lists/${kind}/propose`,
      { apply },
    ),
  resolve: (kind: DqKind, apply: boolean, leadIds?: string[]) => api.post<DqResolveResult>(`/data-quality/lists/${kind}/resolve`, { apply, ...(leadIds ? { leadIds } : {}) }),
  proposals: (status = 'pending') => api.get<{ rows: DqProposal[]; pending: number }>('/data-quality/proposals', { status }),
  runStructuring: (apply: boolean, callModel = false) =>
    api.post<{ runId: string | null; dryRun: boolean; counts: Record<string, number>; byKind: Record<string, number>; costUsd: number }>('/data-quality/proposals/run', { apply, callModel }),
  confirm: (id: string, edits: { leadId?: string; amount?: number; saleId?: string; note?: string } = {}) => api.post(`/data-quality/proposals/${id}/confirm`, edits),
  reject: (id: string) => api.post(`/data-quality/proposals/${id}/reject`),
  settings: () => api.get<DqSettings>('/data-quality/settings'),
  updateSettings: (patch: Partial<Omit<DqSettings, 'structuringSources'>> & { structuringSources?: Partial<DqSettings['structuringSources']> }) =>
    api.patch<DqSettings>('/data-quality/settings', patch),
};
