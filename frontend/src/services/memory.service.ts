import { api } from '@/utils/api';

/**
 * Agent memory v2 (backend/src/modules/memory: memory.controller.ts, contracts.ts).
 * Gated by the agentMemoryV2 org module; `settings()` answers `enabled: false` (or 403) when off.
 */

export const MEMORY_MODES = ['off', 'shadow', 'live'] as const;
export type MemoryMode = (typeof MEMORY_MODES)[number];
export const MEMORY_SURFACES = ['assistant', 'employee', 'reply', 'onboarding'] as const;
export type MemorySurface = (typeof MEMORY_SURFACES)[number];
export const MEMORY_SCOPE_KINDS = ['org', 'member', 'employee', 'lead', 'vendor'] as const;
export type MemoryScopeKind = (typeof MEMORY_SCOPE_KINDS)[number];
export type MemoryType = 'semantic' | 'episodic' | 'procedural';
export type MemoryProvenance = 'owner' | 'staff' | 'customer' | 'vendor' | 'self' | 'system';

export type MemoryScope = { kind: MemoryScopeKind; id: string };

export type MemoryState = {
  enabled: boolean;
  mode: MemoryMode;
  surfaces: Record<MemorySurface, boolean>;
  retentionDays: number;
  reflect: boolean;
  /** Chat brain v3 P5: customer file + buyer-mind job (default off). */
  customerFile: boolean;
};

export type MemorySettingsPatch = Partial<{
  mode: MemoryMode;
  surfaces: Partial<Record<MemorySurface, boolean>>;
  retentionDays: number;
  reflect: boolean;
  customerFile: boolean;
}>;

export type MemoryFact = {
  id: string;
  organizationId: string;
  scope: MemoryScope;
  memType: MemoryType;
  slotKey: string | null;
  text: string;
  importance: number;
  confidence: number;
  provenance: MemoryProvenance;
  trusted: boolean;
  pinned: boolean;
  validFrom: string;
  validTo: string | null;
  supersededBy: string | null;
  usedCount: number;
  lastUsedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Present on search results (recall). */
  ref?: string;
  score?: number;
};

export type MemoryBlock = { id?: string; scope: MemoryScope; label: string; text: string };

export type MemorySearchResult = {
  scope: MemoryScope;
  counts: { live: number; archived: number; past: number };
  facts: MemoryFact[];
  blocks: MemoryBlock[];
};

export type MemoryTimeline = {
  scope: MemoryScope;
  facts: MemoryFact[];
  versions: { version: number; text: string; change: string; at: string; by: string | null }[];
};

export type MemoryBackfillResult = { assistant: number; employees: number; skipped: number } & Record<string, unknown>;

const qs = (p: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};

export const MEMORY_KEYS = {
  settings: ['memory', 'settings'] as const,
  facts: (kind: string, id: string, q: string) => ['memory', 'facts', kind, id, q] as const,
  timeline: (id: string) => ['memory', 'timeline', id] as const,
};

export const MemoryService = {
  settings: () => api.get<MemoryState>('/memory/settings'),
  updateSettings: (patch: MemorySettingsPatch) => api.patch<MemoryState>('/memory/settings', patch),
  search: (p: { scopeKind: MemoryScopeKind; scopeId?: string; q?: string; asOf?: string; limit?: number }) =>
    api.get<MemorySearchResult>(`/memory/facts${qs(p)}`),
  add: (body: { scopeKind: MemoryScopeKind; scopeId?: string; text: string; memType?: MemoryType; slotKey?: string; pinned?: boolean }) =>
    api.post<MemoryFact>('/memory/facts', body),
  edit: (id: string, patch: { text?: string; pinned?: boolean }) => api.patch<MemoryFact>(`/memory/facts/${id}`, patch),
  remove: (id: string) => api.delete<MemoryFact>(`/memory/facts/${id}`),
  restore: (id: string) => api.post<MemoryFact>(`/memory/facts/${id}/restore`),
  timeline: (id: string) => api.get<MemoryTimeline>(`/memory/facts/${id}/timeline`),
  forget: (body: { scopeKind: MemoryScopeKind; scopeId?: string; text: string }) => api.post<{ removed: number }>('/memory/forget', body),
  backfill: () => api.post<MemoryBackfillResult>('/memory/backfill'),
};
