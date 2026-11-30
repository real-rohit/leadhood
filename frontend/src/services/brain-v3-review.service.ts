import { api } from '../utils/api';

/**
 * Chat brain v3 blind review (P6): REST client for backend `ai/brain-v3/review`. Owner, admin or
 * manager reads pairs and votes; the AI sandbox draft is owner / admin (it spends AI credit).
 */

export const BRAIN_V3_REVIEW_KEY = ['brainV3Review'] as const;

export const PAIR_PATTERNS = [
  'skipped_question',
  'form_question',
  'repeat_reply',
  'language_flip',
  'price_negotiation',
  'not_stocked',
  'photo',
  'staff_takeover',
  'handoff',
  'other',
] as const;
export type PairPattern = (typeof PAIR_PATTERNS)[number];

export type PairChoice = 'left' | 'right' | 'both_fine' | 'both_bad';
export type PairWinner = 'old' | 'v3' | 'both_fine' | 'both_bad';

export interface ReviewPair {
  id: string;
  source: 'shadow' | 'replay' | 'playground';
  patterns: string[];
  turnAt: string | null;
  customerText: string;
  context: Array<{ role: 'customer' | 'ai' | 'staff' | string; text: string }>;
  left: string;
  right: string;
  vote: { choice: PairChoice; winner: PairWinner; note: string | null } | null;
  reveal: {
    leftIs: 'old' | 'v3';
    oldBy: string;
    v3Status: string | null;
    v3Summary: Record<string, any>;
  } | null;
}

export interface ReviewPairsPage {
  total: number;
  votedByYou: number;
  hasMore: boolean;
  pairs: ReviewPair[];
}

export interface TallyRow {
  pattern: string;
  pairs: number;
  votes: number;
  v3: number;
  old: number;
  bothFine: number;
  bothBad: number;
  v3Edge: number | null;
}

export interface SandboxDraft {
  status: string;
  messages: string[];
  summary: Record<string, any>;
  costUsd: number | null;
  latencyMs: number | null;
  versionId: string | null;
  error: string | null;
}

export const BrainV3ReviewService = {
  pairs: (params: { filter?: 'todo' | 'voted' | 'all'; pattern?: string | null; limit?: number; offset?: number }) =>
    api.get<ReviewPairsPage>('/ai/brain-v3/review/pairs', {
      filter: params.filter ?? 'todo',
      ...(params.pattern ? { pattern: params.pattern } : {}),
      limit: params.limit ?? 10,
      offset: params.offset ?? 0,
    }),
  vote: (pairId: string, choice: PairChoice, note?: string) =>
    api.post<{ pairId: string; choice: PairChoice; winner: PairWinner }>(`/ai/brain-v3/review/pairs/${pairId}/vote`, {
      choice,
      ...(note?.trim() ? { note: note.trim() } : {}),
    }),
  tally: () => api.get<{ rows: TallyRow[]; voters: number }>('/ai/brain-v3/review/tally'),
  sandboxDraft: (conversationId: string) =>
    api.post<SandboxDraft>('/ai/brain-v3/review/sandbox-draft', { conversationId }),
};
