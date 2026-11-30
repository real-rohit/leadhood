import { api } from '../utils/api';

/**
 * Teach product search (chat brain v3, D5): REST client for
 * backend/src/modules/products/discovery-v2/feedback (`@Controller('products/discovery-feedback')`).
 * The server checks every role rule (who may give, whose feedback applies, who decides).
 */
export const SEARCH_FEEDBACK_QUERY_KEY = ['searchFeedback'] as const;

export type FeedbackVerdict = 'right' | 'wrong' | 'not_have' | 'not_request';
export type ProposalKind = 'pair' | 'alias' | 'not_stocked' | 'truth_value' | 'miss' | 'evidence';
export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'undone';
export type ProposalOrigin = 'feedback' | 'signal' | 'teach';
export type FeedbackRole = 'owner' | 'admin' | 'manager' | 'agent';

export interface ShownLot {
  productId: string;
  name: string;
  photo: string | null;
  verdict: string;
}

export interface FeedbackView {
  id: string;
  verdict: FeedbackVerdict;
  correctProductId: string | null;
  correctName: string | null;
  givenRole: string | null;
  mine: boolean;
  applied: boolean;
  at: string;
  undoUntil: string | null;
}

export interface SuggestionItem {
  messageId: string;
  searchId: string;
  askedFor: string;
  answerType: string;
  shown: ShownLot[];
  corrected: boolean;
  feedback: FeedbackView | null;
}

export interface ConversationSuggestions {
  active: boolean;
  canGive: boolean;
  undoSeconds: number;
  items: SuggestionItem[];
}

export interface PickProduct {
  id: string;
  name: string;
  photo: string | null;
  category: string | null;
  price: number | null;
  unit: string | null;
}

export interface FeedbackSettings {
  enabled: boolean;
  whoMayGive: 'everyone' | 'managers' | 'owner_admin';
  autoApplyRoles: FeedbackRole[];
  useCorrections: boolean;
  autoSignals: boolean;
  undoSeconds: number;
  engineV2: boolean;
  active: boolean;
  you: { role: string; canGive: boolean; appliesAtOnce: boolean; canDecide: boolean; canReadQueue: boolean; canChangeSettings: boolean };
}

export interface Proposal {
  id: string;
  kind: ProposalKind;
  status: ProposalStatus;
  origin: ProposalOrigin;
  signal: string | null;
  title: string;
  requestText: string;
  payload: Record<string, any>;
  products: Record<string, string>;
  evidence: {
    context?: { who: 'customer' | 'business'; text: string }[];
    shown?: ShownLot[];
    messages?: { who: string; text: string; at: string }[];
    counts?: { visits: number; proformas: number; sales: number; leads: number };
    note?: string | null;
    againAskedFor?: string;
  };
  effect: Record<string, any>;
  changedSearches: number;
  conversationId: string | null;
  proposedRole: string | null;
  decidedRole: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface ProposalList {
  total: number;
  limit: number;
  offset: number;
  items: Proposal[];
  canDecide: boolean;
}

export interface LearningSummary {
  days: number;
  feedback: Record<FeedbackVerdict, number>;
  proposals: { pending: number; approved: number; rejected: number; pendingByKind: Record<ProposalKind, number> };
  pairs: { activePositive: number; activeNegative: number; pending: number };
  searches: { total: number; changed: number };
  newTestCases: number;
  learned: { id: string; kind: ProposalKind; title: string; decidedRole: string | null; decidedAt: string | null }[];
}

export interface GiveBody {
  searchId: string;
  verdict: FeedbackVerdict;
  correctProductId?: string | null;
  note?: string | null;
}

const BASE = '/products/discovery-feedback';

export const SearchFeedbackApi = {
  settings: () => api.get<FeedbackSettings>(`${BASE}/settings`),
  updateSettings: (patch: Partial<Pick<FeedbackSettings, 'enabled' | 'whoMayGive' | 'autoApplyRoles' | 'useCorrections' | 'autoSignals' | 'undoSeconds'>>) =>
    api.patch<FeedbackSettings>(`${BASE}/settings`, patch),
  conversation: (conversationId: string) => api.get<ConversationSuggestions>(`${BASE}/conversations/${conversationId}`),
  products: (q: string) => api.get<PickProduct[]>(`${BASE}/products`, { q }),
  give: (body: GiveBody) => api.post<{ feedback: FeedbackView; appliedAtOnce: boolean; effects: { kind: string; title: string; status: string }[] }>(`${BASE}/feedback`, body),
  undo: (feedbackId: string) => api.post<{ undone: boolean }>(`${BASE}/feedback/${feedbackId}/undo`),
  proposals: (q: { status?: string; kind?: string; origin?: string; limit?: number; offset?: number }) => api.get<ProposalList>(`${BASE}/proposals`, q),
  decide: (id: string, body: { decision: 'approve' | 'reject'; note?: string; edit?: { correctProductId?: string; alias?: string; name?: string; value?: unknown } }) =>
    api.post<Proposal>(`${BASE}/proposals/${id}/decide`, body),
  decideMany: (ids: string[], decision: 'approve' | 'reject') => api.post<{ done: number }>(`${BASE}/proposals/decide`, { ids, decision }),
  teach: (body: { mode: 'show' | 'means'; request: string; productIds: string[]; note?: string }) =>
    api.post<{ appliedAtOnce: boolean; effects: { kind: string; title: string; status: string }[] }>(`${BASE}/teach`, body),
  summary: (days = 7) => api.get<LearningSummary>(`${BASE}/summary`, { days }),
  runSignals: () => api.post<{ scanned: number; proposed: number; evidence: number }>(`${BASE}/signals/run`),
};
