import { api } from '@/utils/api';

/**
 * Chat brain v3 (P4; backend/src/modules/ai/brain-v3: brain-v3.controller.ts, contracts.ts).
 * Settings live in organizations.settings.chatBrainV3.
 */

export type BrainV3Mode = 'off' | 'shadow' | 'live';
export type BrainV3Effort = 'low' | 'medium' | 'high';
export const BRAIN_V3_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5'] as const;

export type BrainV3Settings = {
  mode: BrainV3Mode;
  rolloutPercent: number;
  model: string;
  effort: BrainV3Effort;
  moduleOn: boolean;
  /** F4: rate on request without a hand-over (settings.chatBrainV3Rates). */
  rates: { enabled: boolean; showRanges: boolean; groupId: string | null };
  /** F7: the old AI answers a turn the new AI could not answer (default on). */
  oldAiFallback: boolean;
  config: { versionId: string; briefingChars: number; handbookTopics: number; examples: number; seeded: boolean };
  last7Days: { turns: number; byStatus: Record<string, number>; avgCostUsd: number | null; avgLatencyMs: number | null };
};

export type BrainV3SettingsPatch = Partial<Pick<BrainV3Settings, 'mode' | 'rolloutPercent' | 'model' | 'effort'>> & {
  rateRequests?: boolean;
  showRateRanges?: boolean;
  /** '' = no group. */
  rateRequestGroupId?: string;
  oldAiFallback?: boolean;
};

export const BRAIN_V3_KEYS = { settings: ['brain-v3', 'settings'] as const };

export const BrainV3Service = {
  settings: () => api.get<BrainV3Settings>('/ai/brain-v3/settings'),
  updateSettings: (patch: BrainV3SettingsPatch) => api.patch<BrainV3Settings>('/ai/brain-v3/settings', patch),
};

/** F5 "New AI" setup (backend brain-v3/setup/brain-v3-setup.controller.ts). */
export type SetupTopic = { topic: string; title: string; body: string };
export type SetupFact = { key: string; value: string; sources: string[]; needsOwnerCheck: boolean };
export type SetupDraft = {
  versionId: string;
  versionNo: number;
  createdAt: string;
  briefing: string;
  handbook: SetupTopic[];
  facts: SetupFact[];
  rejectedFacts: Array<{ key: string; value: string; reason: string }>;
  limits: Array<{ key: string; rule: string; sources: string[] }>;
  teamContacts: Array<{ name: string; phone: string; role: string; needsOwnerCheck: boolean }>;
  ruleMap: Array<{ ref: string; title: string; destinations: string[]; meaning: string }>;
  warnings: string[];
  sourceCount: number;
  costUsd: number;
  model: string;
  diff: {
    briefing: { beforeChars: number; afterChars: number; addedLines: number; removedLines: number };
    handbook: { added: string[]; removed: string[]; changed: string[] };
    facts: { added: string[]; removed: string[]; changed: string[] };
  };
};
export type SetupPlatform = { autoDraft: boolean; autoGoLive: boolean; autoGoLiveMode: 'shadow' | 'live'; autoGoLivePercent: number };
export type SetupStatus = {
  purpose: 'sales' | 'support' | null;
  running: boolean;
  estimateUsd: number | null;
  live: { versionId: string; versionNo: number } | null;
  seeded: boolean;
  mode: BrainV3Mode;
  rolloutPercent: number;
  draft: SetupDraft | null;
  lastApproved: { at: string; by: string | null; versionId: string | null } | null;
  platform: SetupPlatform;
  canChangePlatform: boolean;
};

export const BRAIN_V3_SETUP_KEY = ['brain-v3', 'setup'] as const;

export const BrainV3SetupService = {
  status: () => api.get<SetupStatus>('/ai/brain-v3/setup'),
  draft: () => api.post<SetupStatus>('/ai/brain-v3/setup/draft', {}),
  edit: (patch: { briefing?: string; handbook?: SetupTopic[] }) => api.patch<SetupStatus>('/ai/brain-v3/setup/draft', patch),
  goLive: (body: { mode: 'shadow' | 'live'; rolloutPercent: number; replace?: boolean }) =>
    api.post<{ approved: { versionId: string } | null; settings: BrainV3Settings }>('/ai/brain-v3/setup/go-live', body),
  updatePlatform: (patch: Partial<SetupPlatform>) => api.patch<SetupPlatform>('/ai/brain-v3/setup/platform', patch),
};
