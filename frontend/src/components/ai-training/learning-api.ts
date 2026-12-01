import { api } from '@/utils/api';

/**
 * Train your AI (chat brain v3 P10) — REST client for backend/src/modules/learning
 * (`@Controller('learning')`). Reading needs a member of the org; teaching is open to people;
 * deciding follows the tier rules on the server (`whoCanApprove` on each change); settings are owner
 * only; rollback / rollout owner or admin.
 */

export const LEARNING_QUERY_KEY = ['learning'] as const;

export type LearningClass = 'fact' | 'style' | 'approach' | 'policy' | 'briefing_edit';
export type PlaybookKind = 'style' | 'qualification' | 'objection_move' | 'followup_timing' | 'example_chat';
export type LearningSource =
  | 'owner_instruction'
  | 'corrected_reply'
  | 'example_chat'
  | 'explained_mistake'
  | 'stated_fact'
  | 'ai_inferred'
  | 'coaching'
  | 'legacy_review'
  | 'seed_import';
export type CandidateStatus = 'pending_approval' | 'deferred' | 'approved' | 'rejected' | 'superseded' | 'conflict';
export type TeachInputKind = 'instruction' | 'corrected_reply' | 'example_chat' | 'explained_mistake' | 'fact';

export const PLAYBOOK_KINDS: PlaybookKind[] = ['style', 'qualification', 'objection_move', 'followup_timing', 'example_chat'];
export const LEARNING_SOURCES: LearningSource[] = [
  'owner_instruction',
  'corrected_reply',
  'example_chat',
  'explained_mistake',
  'stated_fact',
  'ai_inferred',
  'coaching',
  'legacy_review',
  'seed_import',
];
export const WHEN_FIELDS = ['customerType', 'productFamily', 'stage', 'objection', 'channel'] as const;
export type WhenField = (typeof WHEN_FIELDS)[number];
export type PlaybookWhen = Partial<Record<WhenField, string | null>>;

export interface LearningSettings {
  tier2Approvers: 'owner' | 'owner_admin';
  tier1AutoApply: boolean;
  playbookCap: number;
  crossBusinessLearning: false;
}

export interface LearningStatus {
  on: boolean;
  settings: LearningSettings;
  role: string;
  can: {
    teach: boolean;
    editSettings: boolean;
    manageVersions: boolean;
    decideOwnerItems: boolean;
    decideAdminItems: boolean;
  };
}

export interface Understood {
  learningClass: LearningClass;
  kind?: PlaybookKind | null;
  when?: PlaybookWhen;
  doText: string;
  factKey?: string | null;
  claim?: boolean;
  permissionChange?: boolean;
  tierHint?: number | null;
  conflictsWith?: string[];
  supersedesId?: string | null;
  summary: string;
}

export interface TeachInput {
  inputKind: TeachInputKind;
  text: string;
  messageId?: string;
  correctedText?: string;
  conversationId?: string;
  understood?: Understood;
  approveNow?: boolean;
}

export interface PlaybookItem {
  id: string;
  kind: PlaybookKind;
  when: PlaybookWhen;
  doText: string;
  exampleRef: string | null;
  scope: string;
  source: LearningSource;
  authority: number;
  riskTier: number;
  status: string;
  version: number;
  helpedCount: number;
  hurtCount: number;
  lastUsedAt: string | null;
  expiresAt: string | null;
  reviewAt: string | null;
  standing: 'approved' | 'authorized';
}

export interface Preview {
  understood: Understood;
  learningClass: LearningClass;
  riskTier: number;
  authority: number;
  whoCanApprove: 'owner' | 'owner_or_admin';
  rejectedBefore: { id: string; note: string | null } | null;
  alreadyKnown: PlaybookItem | null;
  conflicts: { itemId: string; doText: string; outcome: string }[];
  refused: string | null;
}

export interface Decision {
  decision: string;
  deciderKind: string;
  deciderId: string | null;
  deciderRole: string | null;
  evaluationId: string | null;
  reason: string | null;
  edit: { before?: Record<string, unknown>; after?: Record<string, unknown> } | null;
  at: string;
}

export interface Candidate {
  id: string;
  source: LearningSource;
  inputText: string;
  understood: Understood | null;
  learningClass: LearningClass;
  proposal: {
    kind?: PlaybookKind | null;
    when?: PlaybookWhen;
    doText?: string;
    factKey?: string | null;
    claim?: boolean;
    supersedesId?: string | null;
    exampleRef?: string | null;
    /** F5: an exact briefing / handbook text change. */
    briefingEdit?: { target: 'briefing' | 'handbook'; topic?: string | null; title?: string | null; before: string; after: string };
  } | null;
  riskTier: number;
  status: CandidateStatus;
  proposerKind: string;
  proposerId: string | null;
  proposerRole: string | null;
  previousRejectedId: string | null;
  note: string | null;
  reviewAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  whoCanApprove: 'owner' | 'owner_or_admin';
  evidence: { kind: string; id: string; note: string | null }[];
  decisions: Decision[];
}

export interface Conflict {
  id: string;
  candidateId: string;
  activeItemId: string;
  question: string;
  status: string;
  createdAt: string;
}

export interface Playbook {
  version: { id: string; versionNo: number; rolloutPercent: number } | null;
  cap: number;
  activeCount: number;
  items: PlaybookItem[];
  businessFacts: { key: string; value: string }[];
  handbookTopics: { topic: string; title: string }[];
}

export interface AgentVersion {
  id: string;
  versionNo: number;
  status: 'draft' | 'shadow' | 'live' | 'retired';
  rolloutPercent: number;
  fallbackVersionId: string | null;
  activeItemCount: number;
  exampleCount: number;
  businessFactCount: number;
  handbookTopics: number;
  changeSummary: string | null;
  changeCandidateId: string | null;
  authorKind: string;
  authorId: string | null;
  approverId: string | null;
  evaluationId: string | null;
  evalScore: number | null;
  createdAt: string;
  wentLiveAt: string | null;
  retiredAt: string | null;
}

export interface VersionStats {
  versionId: string;
  versionNo: number;
  status: string;
  from: string | null;
  to: string | null;
  matchedBy: 'version_id' | 'time_window' | 'none';
  aiReplies: number;
  takeovers: number;
  handoffs: number;
  guardHits: number;
  visits: number;
  sales: number;
  enoughData: boolean;
}

export interface StatsResponse {
  minAiReplies: number;
  versions: VersionStats[];
  repeatedQuestions: null;
  byCustomerType: null;
}

export interface ApproveBody {
  edit?: { doText?: string };
  retireItemId?: string;
  rollout?: 'live' | 'shadow' | number;
  reason?: string;
}

/** Chats and messages for the pickers and the evidence drawer (inbox API). */
export interface ChatSummary {
  id: string;
  customerPhone: string;
  customer?: { id: string; name: string; phone: string } | null;
  lead?: { name?: string | null } | null;
  lastMessageAt: string | null;
  lastMessage?: { content: string; senderType: string } | null;
}
export interface ChatMessage {
  id: string;
  senderType: 'user' | 'customer' | 'system' | 'ai';
  content: string;
  isInternal: boolean;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

/** An AI reply: stored as senderType 'ai', or as 'user' sent by the reply AI (same rule as the inbox). */
export function isAiMessage(m: ChatMessage): boolean {
  if (m.senderType === 'ai') return true;
  if (m.senderType !== 'user') return false;
  const meta = m.metadata ?? {};
  return meta.sentBy === 'system_agent' || !!meta.decisionTrace;
}

const unwrap = <T,>(raw: T[] | { items: T[] }): T[] => (Array.isArray(raw) ? raw : raw?.items ?? []);

/** F5: the brain's own text and its versions (`/learning/briefing`). */
export interface BrainText {
  briefing: string;
  handbook: Array<{ topic: string; title: string; body: string }>;
  businessFacts: Array<{ key: string; value: string }>;
  hardPolicySummary: string;
  teamContacts: Array<{ name: string; phone: string; role?: string }>;
}
export interface BrainDiff {
  briefing: { beforeChars: number; afterChars: number; addedLines: number; removedLines: number };
  handbook: { added: string[]; removed: string[]; changed: string[] };
  facts: { added: string[]; removed: string[]; changed: string[] };
  limitsChanged: boolean;
  contactsChanged: boolean;
  briefingChanged: boolean;
}
export interface BrainVersionRow {
  versionId: string;
  versionNo: number;
  status: 'draft' | 'shadow' | 'live' | 'retired';
  rolloutPercent: number;
  changeSummary: string | null;
  authorKind: string;
  authorName: string | null;
  approverName: string | null;
  evaluationId: string | null;
  evalScore: number | null;
  createdAt: string;
  wentLiveAt: string | null;
}
export interface BrainEditorState {
  source: 'version' | 'settings' | 'none';
  live: (BrainText & { versionId: string | null; versionNo: number; rolloutPercent: number }) | null;
  pending: (BrainText & { versionId: string; versionNo: number; status: string; changeSummary: string | null; evaluationId: string | null; diff: BrainDiff | null }) | null;
  history: BrainVersionRow[];
  limits: { briefingWarnTokens: number; briefingMaxTokens: number; topicsMax: number; topicBodyMax: number; factsMax: number; liveBriefingTokens: number };
  canEdit: boolean;
  canGoLive: boolean;
}

export const LearningApi = {
  briefing: () => api.get<BrainEditorState>('learning/briefing'),
  briefingPreview: (text: Partial<BrainText>) =>
    api.post<{ warnings: string[]; diff: BrainDiff; briefingTokens: number }>('learning/briefing/preview', text),
  briefingSave: (body: Partial<BrainText> & { changeSummary: string; mode: 'draft' | 'shadow' | 'live'; rolloutPercent?: number }) =>
    api.post<{ versionId: string; versionNo: number; status: string; warnings: string[]; diff: BrainDiff }>('learning/briefing', body),
  briefingTest: (id: string, body: { limit?: number; budgetUsd: number; estimateOnly?: boolean }) =>
    api.post<{ runId?: string; estimate: { totalUsd: number }; scenarios: number; touching: number }>(`learning/briefing/${id}/test`, body),
  briefingGoLive: (id: string, percent: number) => api.post<unknown>(`learning/briefing/${id}/go-live`, { percent }),
  briefingRollback: (id: string, reason?: string) => api.post<unknown>(`learning/versions/${id}/rollback`, { reason }),
  status: () => api.get<LearningStatus>('learning/status'),
  updateSettings: (patch: Partial<LearningSettings>) => api.patch<LearningSettings>('learning/settings', patch),
  preview: (input: TeachInput) => api.post<Preview>('learning/teach/preview', input),
  teach: (input: TeachInput) => api.post<{ outcome: string; candidate?: Candidate; approveNote?: string; taught?: boolean }>('learning/teach', input),
  candidates: (status?: string[]) =>
    api.get<Candidate[]>('learning/candidates', status?.length ? { status: status.join(','), limit: 100 } : { limit: 100 }),
  approve: (id: string, body: ApproveBody) => api.post<{ outcome: string }>(`learning/candidates/${id}/approve`, body),
  reject: (id: string, reason?: string) => api.post(`learning/candidates/${id}/reject`, reason ? { reason } : {}),
  defer: (id: string, reviewAt: string) => api.post(`learning/candidates/${id}/defer`, { reviewAt }),
  playbook: () => api.get<Playbook>('learning/playbook'),
  retire: (id: string, reason?: string) => api.post(`learning/playbook/${id}/retire`, reason ? { reason } : {}),
  conflicts: () => api.get<Conflict[]>('learning/conflicts'),
  resolveConflict: (id: string, decision: 'keep_existing' | 'use_new' | 'both') =>
    api.post(`learning/conflicts/${id}/resolve`, { decision }),
  versions: () => api.get<AgentVersion[]>('learning/versions'),
  stats: () => api.get<StatsResponse>('learning/versions/stats'),
  rollback: (id: string, reason?: string) => api.post(`learning/versions/${id}/rollback`, reason ? { reason } : {}),
  promote: (id: string, percent: number) => api.post(`learning/versions/${id}/promote`, { percent }),
  setRollout: (percent: number) => api.post('learning/versions/live/rollout', { percent }),

  searchChats: async (search: string) =>
    unwrap(
      await api.get<ChatSummary[] | { items: ChatSummary[] }>('/inbox/conversations', {
        search: search || undefined,
        limit: 15,
        sort: 'last_message',
      }),
    ),
  messages: async (conversationId: string) =>
    unwrap(await api.get<ChatMessage[] | { items: ChatMessage[] }>(`/inbox/conversations/${conversationId}/messages`, { limit: 80 })),
};

/** Readable text of a stored message (outbound JSON `{ message, … }` or plain text). */
export function messageText(content: string): string {
  if (!content) return '';
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === 'object') {
      const v = parsed.message ?? parsed.text ?? parsed.caption ?? parsed.body;
      if (typeof v === 'string') return v;
    }
  } catch {
    /* plain text */
  }
  return content;
}

/** Split "explanation\n\nCorrected reply:\n…" (how teach stores a fixed reply). */
export function splitCorrected(inputText: string): { why: string; corrected: string | null } {
  const marker = '\n\nCorrected reply:\n';
  const i = inputText.indexOf(marker);
  if (i < 0) return { why: inputText, corrected: null };
  return { why: inputText.slice(0, i), corrected: inputText.slice(i + marker.length) };
}

export function chatName(c: ChatSummary): string {
  return c.customer?.name || c.lead?.name || c.customerPhone;
}
