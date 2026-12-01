import { api } from '../utils/api';
import type { WatchSettings } from './assistant.service';

/** Who last changed each AI Agent org setting (GET /assistant/watch-settings/meta). */
export type WatchSettingsSetBy = Partial<Record<keyof WatchSettings, { byUserId: string; byName: string | null; at: string }>>;

export type AgentHealthStatus = 'ok' | 'warn' | 'down';
export type AgentHealthReason =
  | 'ai_credits'
  | 'ai_key'
  | 'watch_stalled'
  | 'failures'
  | 'timeouts'
  | 'budget_high'
  | 'budget_used'
  | 'no_members';

export type AgentUsageRow = { op: string; calls: number; failures: number; timeouts: number; avgMs: number; costUsd: number };

/** GET /assistant/health — the org card (backend assistant-health.util.ts AgentHealthReport). */
export type AgentHealthReport = {
  generatedAt: string;
  status: AgentHealthStatus;
  reasons: AgentHealthReason[];
  members: { agentOn: number; total: number };
  model: { provider: string; model: string; route: 'saved' | 'shim'; effort?: string | null };
  budget: { usedUsd: number; capUsd: number; pct: number; memberCapUsd: number };
  turnsToday: number;
  llm24h: { calls: number; failures: number; llmTimeouts24h: number; avgMs: number; costUsd: number };
  byOp24h: AgentUsageRow[];
  watch: { enabled: boolean; lastTickAt: string | null; stalled: boolean | null };
  openChats: number;
  aiDown: { kind: 'credits' | 'key'; since: string } | null;
};

export const AGENT_SETTINGS_KEYS = {
  meta: ['assistant', 'watch-settings', 'meta'] as const,
  health: ['assistant', 'health'] as const,
};

export const AgentSettingsService = {
  meta: () => api.get<WatchSettingsSetBy>('/assistant/watch-settings/meta'),
  health: (fresh = false) => api.get<AgentHealthReport>('/assistant/health', fresh ? { fresh: 1 } : undefined),
};
