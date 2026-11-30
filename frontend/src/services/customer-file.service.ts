import api from '@/utils/api';

/** Chat brain v3 P5: the customer file of one lead (backend modules/memory/customer-file). */
export type FactTopic = 'identity' | 'project' | 'taste' | 'shown' | 'objection' | 'promise' | 'relationship' | 'state' | 'other';
export type Standing = 'stated' | 'inferred' | 'confirmed';
export type BuyerMindField =
  | 'need'
  | 'taste'
  | 'budgetSignal'
  | 'decisionMaker'
  | 'timeline'
  | 'liveObjections'
  | 'hiddenConcern'
  | 'temperature'
  | 'trust'
  | 'nextSmallYes';

export const FACT_TOPICS: FactTopic[] = ['promise', 'objection', 'identity', 'project', 'taste', 'shown', 'state', 'relationship', 'other'];
export const BUYER_MIND_FIELDS: BuyerMindField[] = [
  'temperature',
  'nextSmallYes',
  'liveObjections',
  'need',
  'timeline',
  'budgetSignal',
  'decisionMaker',
  'taste',
  'trust',
  'hiddenConcern',
];

export type CustomerFileFact = {
  id: string;
  text: string;
  topic: FactTopic;
  factClass: 'verified' | 'stated' | 'inferred' | 'statistical';
  provenance: string;
  trusted: boolean;
  slotKey: string | null;
  usedCount: number;
  lastUsedAt: string | null;
  reviewAt: string | null;
  updatedAt: string;
  sourceLabel: string;
  standingLabel: string;
};

export type DealItem = {
  id: string;
  kind: string;
  at: string;
  productName?: string | null;
  amount?: number | null;
  unit?: string | null;
  currency?: string | null;
  validUntil?: string | null;
  dueAt?: string | null;
  status: 'open' | 'done' | 'expired';
  note?: string | null;
};

export type CustomerFileView = {
  leadId: string;
  enabled: boolean;
  sections: { topic: FactTopic; facts: CustomerFileFact[] }[];
  buyerMind: {
    state: { fields: Partial<Record<BuyerMindField, { value: string; standing: Standing; updatedAt: string }>>; rejected: Record<string, string[]> };
    version: number;
    computedAt: string | null;
    model: string | null;
  };
  deal: { items: DealItem[]; summary: string };
  promptPreview: { text: string; tokens: number; factIds: string[] };
};

export const CUSTOMER_FILE_KEY = (leadId: string) => ['customer-file', leadId] as const;

export const CustomerFileService = {
  get: (leadId: string) => api.get<CustomerFileView>(`/memory/customer-file/${leadId}`),
  correctFact: (leadId: string, factId: string, body: { action: 'edit' | 'confirm' | 'wrong'; text?: string; topic?: FactTopic }) =>
    api.patch(`/memory/customer-file/${leadId}/facts/${factId}`, body),
  addFact: (leadId: string, body: { text: string; topic?: FactTopic }) => api.post(`/memory/customer-file/${leadId}/facts`, body),
  correctBuyerMind: (leadId: string, body: { field: BuyerMindField; verdict: 'confirm' | 'wrong'; value?: string }) =>
    api.patch(`/memory/customer-file/${leadId}/buyer-mind`, body),
  refreshBuyerMind: (leadId: string) => api.post(`/memory/customer-file/${leadId}/buyer-mind/refresh`),
};
