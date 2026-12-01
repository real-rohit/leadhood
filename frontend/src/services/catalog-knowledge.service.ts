import { api } from '../utils/api';

/**
 * Catalog knowledge (chat brain v3, D2): names the business does not stock, what customers call
 * things, fit rules — REST client for backend/src/modules/products/catalog-knowledge
 * (`@Controller('catalog-knowledge')`). Reading needs read_products; editing manage_products;
 * approving / rejecting owner or admin (`canApprove` in the list response).
 */
export const CATALOG_KNOWLEDGE_QUERY_KEY = ['catalogKnowledge'] as const;

export type CkStatus = 'draft' | 'approved' | 'rejected';
export type CkKind = 'entry' | 'alias' | 'fit_rule';
export type CkAnswerMode = 'do_not_have' | 'do_not_have_offer_substitute' | 'can_source';
export type CkTargetKind = 'product' | 'variety' | 'category' | 'not_stocked';
export type CkForm = 'spelling' | 'hinglish' | 'sound_alike' | 'trade_name' | 'other';
export type CkVerdict = 'suits' | 'suits_with_care' | 'not_suited';
export type CkSource = 'seed' | 'learned' | 'person';

interface Standing {
  id: string;
  status: CkStatus;
  source: CkSource;
  approvedAt: string | null;
  updatedAt: string;
}

export interface CkEntry extends Standing {
  name: string;
  nameKey: string;
  whatItIs: string | null;
  answerMode: CkAnswerMode;
  substituteProductIds: string[];
  substituteDescription: string | null;
  difference: string | null;
  evidence: { asks?: number; customers?: number; queries?: string[] };
}

export interface CkAlias extends Standing {
  alias: string;
  targetKind: CkTargetKind;
  targetProductId: string | null;
  targetVarietyKey: string | null;
  targetVarietyName: string | null;
  targetCategoryId: string | null;
  targetEntryId: string | null;
  form: CkForm;
  note: string | null;
}

export interface CkFitRule extends Standing {
  productKind: string;
  categoryId: string | null;
  useCase: string;
  verdict: CkVerdict;
  thicknessNote: string | null;
  notes: string | null;
}

export interface CkList {
  entries: CkEntry[];
  aliases: CkAlias[];
  fitRules: CkFitRule[];
  productNames: Record<string, string>;
  entryNames: Record<string, string>;
  canApprove: boolean;
}

export interface CkSummary {
  drafts: number;
  approved: { entries: number; aliases: number; fitRules: number };
  draftsByKind: { entries: number; aliases: number; fitRules: number };
  knownNameKeys: Record<string, CkStatus>;
}

export interface CkLookup {
  phrase: string;
  kind: 'not_stocked' | 'alias' | 'none';
  notStocked: Array<{
    entryId: string;
    name: string;
    matchedText: string;
    level: 'exact' | 'normalised' | 'sound';
    standing: CkStatus;
    parts: { statement: string; substitute: { sentence: string } | null; sourcing: { sentence: string } | null; rules: string[] };
  }>;
  aliases: Array<{
    aliasId: string;
    alias: string;
    matchedText: string;
    level: 'exact' | 'normalised' | 'sound';
    standing: CkStatus;
    means: { label: string; products: Array<{ id: string; name: string }> };
  }>;
  preview: string | null;
  includesDrafts: boolean;
}

export interface CkProduct {
  id: string;
  name: string;
  varietyKey: string | null;
}

export const CatalogKnowledgeService = {
  list: () => api.get<CkList>('/catalog-knowledge'),
  summary: () => api.get<CkSummary>('/catalog-knowledge/summary'),
  products: (q: string) => api.get<CkProduct[]>('/catalog-knowledge/products', { q }),
  test: (phrase: string, includeDrafts: boolean) =>
    api.post<CkLookup>('/catalog-knowledge/test', { phrase, includeDrafts }),
  saveEntry: (id: string | null, body: Partial<CkEntry>) =>
    id ? api.patch<CkEntry>(`/catalog-knowledge/entries/${id}`, body) : api.post<CkEntry>('/catalog-knowledge/entries', body),
  saveAlias: (id: string | null, body: Partial<CkAlias>) =>
    id ? api.patch<CkAlias>(`/catalog-knowledge/aliases/${id}`, body) : api.post<CkAlias>('/catalog-knowledge/aliases', body),
  saveFitRule: (id: string | null, body: Partial<CkFitRule>) =>
    id ? api.patch<CkFitRule>(`/catalog-knowledge/fit-rules/${id}`, body) : api.post<CkFitRule>('/catalog-knowledge/fit-rules', body),
  review: (kind: CkKind, id: string, decision: 'approve' | 'reject' | 'draft') =>
    api.post('/catalog-knowledge/review', { kind, id, decision }),
  remove: (kind: CkKind, id: string) => api.delete(`/catalog-knowledge/${kind}/${id}`),
  draftFromMisses: () =>
    api.post<{ created: Array<{ id: string; name: string }>; alreadyKnown: number; belowThreshold: number }>(
      '/catalog-knowledge/draft-from-misses',
      {},
    ),
};
