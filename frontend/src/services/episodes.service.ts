import { api } from '@/utils/api';

/**
 * Episodes and background thinking (chat brain v3 P7; backend/src/modules/episodes): the morning
 * next-best-action list, a lead's past conversations, what was prepared while the customer was away,
 * "customers like you", and the settings. Settings live in organizations.settings.episodes; the org
 * module switch is episodesV3.
 */

export type EpisodeSettings = {
  builderEnabled: boolean;
  builderHour: number;
  maxEpisodesPerNight: number;
  quietPrepEnabled: boolean;
  quietMinutes: number;
  prepExpiryHours: number;
  morningListEnabled: boolean;
  morningHour: number;
  minSample: number;
  moduleOn: boolean;
};
export type EpisodeSettingsPatch = Partial<Omit<EpisodeSettings, 'moduleOn'>>;

export const EPISODE_LIMITS = {
  builderHour: [0, 23],
  maxEpisodesPerNight: [1, 2000],
  quietMinutes: [10, 720],
  prepExpiryHours: [2, 168],
  morningHour: [0, 23],
  minSample: [3, 100],
} as const;

export type EpisodeOverview = {
  settings: EpisodeSettings;
  episodes: Record<string, number>;
  last30Days: { episodesBuilt: number; episodeCostUsd: number; quietPreps: number; quietPrepCostUsd: number; lastBuiltAt: string | null };
  lastManualRun: { startedAt: string; finishedAt: string | null; result: BuildResult | null; error: string | null } | null;
};

export type BuildResult = {
  dryRun: boolean;
  conversations: number;
  stretches: number;
  built: number;
  failed: number;
  stoppedBy: 'cap' | 'budget' | 'deadline' | null;
  costUsd: number;
  estimate?: { stretches: number; promptTokens: number; completionTokens: number; costUsd: number; model: string };
};

export type EpisodeOutcome = 'won' | 'lost' | 'visit' | 'no_response' | 'went_quiet';

export type Episode = {
  id: string;
  conversationId: string;
  startedAt: string;
  endedAt: string;
  messageCount: number;
  closeReason: 'outcome' | 'quiet';
  outcome: EpisodeOutcome;
  outcomeReason: string | null;
  outcomeAt: string | null;
  whoHandled: 'ai' | 'human' | 'both' | 'none';
  situation: { customerType?: string | null; productFamily?: string | null; city?: string | null; use?: string | null; budgetBand?: string | null; jobSizeSqft?: number | null };
  objections: string[];
  moves: { actor: 'ai' | 'staff'; move: string }[];
  chose: { productNames?: string[]; from?: 'proforma' | 'chat' | null };
  quality: { score?: number | null; answered?: boolean | null; repeated?: boolean | null; grounded?: boolean | null; note?: string | null };
  summary: string;
};

export type QuietPrep = {
  leadId: string;
  status: 'ready' | 'error' | 'empty' | 'none';
  questions: { question: string; answer: string | null; grounding: { kind: string; ref: string; text: string }[]; needsTeam: boolean }[];
  nextMove: { move?: string; why?: string };
  followUpAt: string | null;
  followUpWhy: string | null;
  computedAt: string | null;
  expiresAt: string | null;
  stale: boolean;
};

export type CustomersLikeYou = {
  enough: boolean;
  minSample: number;
  sample: number;
  matchedOn: string[];
  dropped: string[];
  choices: { label: string; count: number; from: 'proforma' | 'chat' }[];
  knownChoices: number;
  wording: string | null;
};

export type MorningReasonKind = 'callback_due' | 'promise_due' | 'validity_ending' | 'matching_lot' | 'prepared_followup';
export type MorningItem = {
  id: string;
  leadId: string;
  leadName: string;
  phone: string | null;
  stageName: string | null;
  conversationId: string | null;
  assignedUserId: string | null;
  assignedName: string | null;
  reasons: { kind: MorningReasonKind; ref: string; at: string | null; detail: string | null }[];
  priority: number;
  status: 'open' | 'done' | 'dismissed';
  nextMove: string | null;
};
export type MorningList = { date: string; items: MorningItem[]; counts: { open: number; done: number; dismissed: number } };

export const EPISODE_KEYS = {
  settings: ['episodes', 'settings'] as const,
  overview: ['episodes', 'overview'] as const,
  lead: (leadId: string) => ['episodes', 'lead', leadId] as const,
  prep: (leadId: string) => ['episodes', 'prep', leadId] as const,
  likeYou: (leadId: string) => ['episodes', 'like-you', leadId] as const,
  morning: (date: string, status: string) => ['episodes', 'morning', date, status] as const,
};

export const EpisodesService = {
  settings: () => api.get<EpisodeSettings>('/episodes/settings'),
  updateSettings: (patch: EpisodeSettingsPatch) => api.patch<EpisodeSettings>('/episodes/settings', patch),
  overview: () => api.get<EpisodeOverview>('/episodes/overview'),
  estimate: (body: { since?: string; until?: string; maxEpisodes?: number }) => api.post<BuildResult>('/episodes/build/estimate', body),
  build: (body: { since?: string; until?: string; maxEpisodes?: number }) => api.post<{ started: boolean; maxEpisodes: number }>('/episodes/build', body),
  forLead: (leadId: string) => api.get<{ leadId: string; items: Episode[] }>(`/episodes/leads/${leadId}`),
  prep: (leadId: string) => api.get<QuietPrep>(`/episodes/leads/${leadId}/quiet-prep`),
  refreshPrep: (leadId: string) => api.post<QuietPrep>(`/episodes/leads/${leadId}/quiet-prep/refresh`, {}),
  likeYou: (leadId: string) => api.get<CustomersLikeYou>(`/episodes/leads/${leadId}/customers-like-you`),
  morning: (date: string | undefined, status: 'open' | 'all') =>
    api.get<MorningList>(`/episodes/morning?status=${status}${date ? `&date=${encodeURIComponent(date)}` : ''}`),
  rebuildMorning: () => api.post<{ date: string; leads: number }>('/episodes/morning/rebuild', {}),
  mark: (id: string, status: 'open' | 'done' | 'dismissed') => api.patch<{ id: string; status: string }>(`/episodes/morning/${id}`, { status }),
};
