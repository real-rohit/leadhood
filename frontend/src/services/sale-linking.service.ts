import api from '@/utils/api';
import type { SaleListItem } from '@/services/sales.service';

/** Link every sale (package S2). REST: backend/src/modules/sales/linking/sale-linking.controller.ts (`/sales-linking`). */

export type SaleLinkBand = 'high' | 'medium' | 'low' | 'none';

export type SaleLinkReasonCode =
  | 'phone'
  | 'phone_shared'
  | 'phone_differs'
  | 'name_exact'
  | 'name_close'
  | 'name_partial'
  | 'city'
  | 'city_differs'
  | 'salesperson'
  | 'product_chat'
  | 'recent_chat'
  | 'recent_visit'
  | 'won_customer'
  | 'ai_tiebreak';

export interface SaleLinkReason {
  code: SaleLinkReasonCode;
  params?: Record<string, string | number>;
  text: string;
  weight: number;
}

export interface SaleLinkCandidate {
  leadId: string;
  name: string | null;
  phone: string | null;
  city: string | null;
  stage: string | null;
  stageKind: string | null;
  assignedUserId: string | null;
  confidence: number;
  reasons: SaleLinkReason[];
}

export interface SaleLinkProposal {
  id: string;
  subjectType: 'sale' | 'form_entry';
  subjectId: string;
  saleId: string | null;
  formId: string | null;
  status: 'open' | 'linked' | 'dismissed' | 'not_sale' | 'superseded';
  origin: 'live' | 'backfill' | 'group';
  method: 'phone' | 'name' | 'none';
  band: SaleLinkBand;
  confidence: number | null;
  bestLeadId: string | null;
  candidates: SaleLinkCandidate[];
  groupAsk: Record<string, unknown> | null;
  decision: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnlinkedSale extends SaleListItem {
  proposal: SaleLinkProposal | null;
}

export interface UnlinkedList {
  items: UnlinkedSale[];
  total: number;
  limit: number;
  offset: number;
}

export interface ProposalListItem extends SaleLinkProposal {
  formName: string | null;
  customerName: string | null;
  saleDate: string | null;
  entry: Record<string, unknown> | null;
}

export interface ProposalList {
  items: ProposalListItem[];
  bands: Partial<Record<SaleLinkBand, number>>;
  limit: number;
  offset: number;
}

export interface BackfillSummary {
  dryRun: boolean;
  formEntries: number;
  unlinkedSales: number;
  bands: Record<SaleLinkBand, number>;
  methods: Record<string, number>;
  entryAlreadyLinked: number;
  sharedPhones: number;
  written: number;
  forms: Array<{ formId: string; name: string; entries: number; bands: Record<SaleLinkBand, number> }>;
}

export interface ApproveResult {
  approved: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export interface MergePreview {
  survivor: { id: string; name: string | null; phone: string | null };
  merged: { id: string; name: string | null; phone: string | null };
  counts: Record<string, number>;
  total: number;
}

export interface MergeResult {
  mergeId: string;
  survivorLeadId: string;
  mergedLeadId: string;
  moved: Record<string, number>;
  movedTotal: number;
  kept: Record<string, number>;
}

export interface LeadMergeRow {
  id: string;
  survivorLeadId: string;
  survivorName: string | null;
  mergedLeadId: string;
  mergedName: string | null;
  status: 'done' | 'undone';
  reason: string | null;
  movedTotal: number;
  mergedBy: string | null;
  createdAt: string;
  undoneAt: string | null;
}

export interface SaleLinkingSettings {
  moduleOn: boolean;
  autoLinkAt: number;
  suggestAt: number;
  autoLinkMargin: number;
  aiTieBreak: boolean;
  askInGroup: boolean;
  senderIsSalesperson: boolean;
}

export const SALE_LINK_KEYS = {
  all: ['sale-linking'] as const,
  settings: ['sale-linking', 'settings'] as const,
  count: ['sale-linking', 'count'] as const,
  unlinked: (f: Record<string, unknown>) => ['sale-linking', 'unlinked', f] as const,
  proposals: (f: Record<string, unknown>) => ['sale-linking', 'proposals', f] as const,
  merges: ['sale-linking', 'merges'] as const,
};

const clean = (f: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, string | number>;

export const SaleLinkingService = {
  settings: () => api.get<SaleLinkingSettings>('/sales-linking/settings'),
  updateSettings: (patch: Partial<SaleLinkingSettings>) => api.patch<SaleLinkingSettings>('/sales-linking/settings', patch),
  count: () => api.get<{ moduleOn: boolean; unlinked: number; proposals: number }>('/sales-linking/count'),
  unlinked: (f: { q?: string; band?: string; limit?: number; offset?: number }) =>
    api.get<UnlinkedList>('/sales-linking/unlinked', clean(f)),
  rematch: (saleId: string, useAi = false) => api.post<SaleLinkProposal>(`/sales-linking/sales/${saleId}/match`, { useAi }),
  link: (saleId: string, leadId: string) => api.post(`/sales-linking/sales/${saleId}/link`, { leadId }),
  createLead: (saleId: string, input: { name?: string; phone?: string; city?: string }) =>
    api.post<{ leadId: string }>(`/sales-linking/sales/${saleId}/create-lead`, input),
  notSale: (saleId: string, reason?: string) => api.post(`/sales-linking/sales/${saleId}/not-sale`, reason ? { reason } : {}),
  proposals: (f: { origin?: string; band?: string; status?: string; limit?: number; offset?: number }) =>
    api.get<ProposalList>('/sales-linking/proposals', clean(f)),
  approve: (input: { ids?: string[]; band?: 'high' | 'medium' | 'low'; origin?: string; leadOverrides?: Record<string, string> }) =>
    api.post<ApproveResult>('/sales-linking/proposals/approve', input),
  reject: (id: string) => api.post(`/sales-linking/proposals/${id}/reject`, {}),
  backfill: (dryRun: boolean) => api.post<BackfillSummary>('/sales-linking/backfill', { dryRun }),
  mergePreview: (survivorLeadId: string, mergedLeadId: string) =>
    api.post<MergePreview>('/sales-linking/merge/preview', { survivorLeadId, mergedLeadId }),
  merge: (survivorLeadId: string, mergedLeadId: string, reason?: string) =>
    api.post<MergeResult>('/sales-linking/merge', { survivorLeadId, mergedLeadId, ...(reason ? { reason } : {}) }),
  merges: (leadId?: string) => api.get<{ items: LeadMergeRow[] }>('/sales-linking/merges', leadId ? { leadId } : {}),
  undoMerge: (id: string) => api.post(`/sales-linking/merges/${id}/undo`, {}),
};
