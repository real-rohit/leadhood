import { api } from '@/utils/api';

/**
 * Sales limits for the new chat brain (chat brain v3 P3; backend/src/modules/policy: policy.controller.ts).
 * Code works out every offer from these and blocks a reply below them.
 */

export type PolicyKind =
  | 'price_floor'
  | 'discount_limit'
  | 'concession_schedule'
  | 'promises_not_allowed'
  | 'data_not_shared'
  | 'handover_conditions';

export type PolicyValues = {
  price_floor: { minPrice: number | null; maxPercentBelowList: number | null; unit: string | null };
  discount_limit: { maxPercent: number };
  concession_schedule: { steps: number[]; fullLimitNeedsTrade: boolean };
  promises_not_allowed: { items: string[] };
  data_not_shared: { items: string[] };
  handover_conditions: { pushesPastLimit: number; belowFloorAsk: boolean };
};

export type PolicySource = { from: 'policy' | 'legacy' | 'default'; policyId?: string; version?: number };

export type PolicyListItem = {
  id: string;
  kind: PolicyKind;
  productId: string | null;
  productFamily: string | null;
  customerType: string | null;
  isActive: boolean;
  version: number | null;
  value: unknown;
  authorId: string | null;
  authorKind: 'web' | 'mcp' | 'import' | 'system' | null;
  changedAt: string | null;
  productName?: string | null;
  categoryName?: string | null;
};

export type PolicyScope = { productId?: string | null; productFamily?: string | null; customerType?: string | null };

export type LimitLevel = 'product' | 'category' | 'customer_type' | 'business' | 'legacy' | 'default';

/** "Which limit applies?" (GET /policy/explain): the gate's own resolver. */
export type LimitExplanation = {
  product: { id: string; name: string; listPrice: number | null; categoryName: string | null; categorySlug: string | null } | null;
  scope: { productId: string | null; productFamily: string | null; customerType: string | null };
  discountLimitPercent: number;
  lowestPriceByLimit: number | null;
  from: LimitLevel;
  floor: PolicyValues['price_floor'];
  steps: PolicyValues['concession_schedule'];
};

export type PolicyOverview = {
  policies: PolicyListItem[];
  effective: { values: PolicyValues; sources: Record<PolicyKind, PolicySource> };
  promptSummary: string;
};

export type NegotiationPolicyInput = {
  discountLimitPercent?: number;
  floorMinPrice?: number | null;
  floorMaxPercentBelowList?: number | null;
  floorUnit?: string | null;
  steps?: number[];
  fullLimitNeedsTrade?: boolean;
  pushesPastLimit?: number;
  belowFloorAsk?: boolean;
  note?: string | null;
};

export type PreviewAction = 'hold' | 'offer' | 'accept' | 'hand_over';
export type PreviewReason =
  | 'no_list_price'
  | 'first_ask'
  | 'no_discount_allowed'
  | 'no_more_room'
  | 'trade_needed'
  | 'step'
  | 'accept_ask'
  | 'accept_standing'
  | 'past_limit_hold'
  | 'past_limit_step'
  | 'past_limit_handover'
  | 'below_floor';

export type NegotiationPreview = {
  listPrice: number;
  lowestAllowed: number;
  steps: Array<{
    askNumber: number;
    askPercent: number;
    askPrice: number;
    action: PreviewAction;
    price: number;
    percentOff: number;
    needsTrade: boolean;
    reason: PreviewReason;
  }>;
};

export const POLICY_KEYS = {
  overview: ['policy', 'overview'] as const,
  preview: (body: unknown) => ['policy', 'preview', body] as const,
  explain: (q: unknown) => ['policy', 'explain', q] as const,
};

export const PolicyService = {
  overview: () => api.get<PolicyOverview>('/policy'),
  saveScoped: (body: NegotiationPolicyInput & { scope: PolicyScope }) =>
    api.put<PolicyOverview & { saved: Record<string, unknown> }>('/policy/negotiation', body),
  deactivate: (id: string) => api.post<{ policyId: string; isActive: false }>(`/policy/${id}/deactivate`, {}),
  explain: (q: { productId?: string; productFamily?: string; customerType?: string }) =>
    api.get<LimitExplanation>('/policy/explain', q),
  saveNegotiation: (body: NegotiationPolicyInput) => api.put<PolicyOverview & { saved: Record<string, unknown> }>('/policy/negotiation', body),
  importLegacy: () => api.post<{ created: string[]; skipped: string[] }>('/policy/import-legacy', {}),
  preview: (body: NegotiationPolicyInput & { listPrice: number; asksPercent?: number[] }) =>
    api.post<NegotiationPreview>('/policy/preview', body),
};
