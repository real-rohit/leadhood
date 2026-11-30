/**
 * Agent memory v2 + agent-led onboarding: the shared contract (docs/agent-memory/PLAN.md, WS0).
 * Every workstream imports its types, scope rules, AI operation names and flags from here, so the
 * store, the write path, the read path, the adapters and the UI agree on one vocabulary.
 *
 * Pure: no Nest, no DB. Safe to import from anywhere (including the frontend checks via tsx).
 */

// ── Flags (org modules, organizations.settings.enabledModules) ──

/** Unified memory store per org. On by default (owner 2026-11-11, org-modules.registry.ts); live reads wait for the backfill. */
export const AGENT_MEMORY_V2_FLAG = 'agentMemoryV2' as const;
/** Conversational onboarding on top of the checklist. Off by default. */
export const AGENT_LED_ONBOARDING_FLAG = 'agentLedOnboarding' as const;

/**
 * How far memory v2 is switched on for an org (settings.memory.mode). Needs the flag on.
 * - off: nothing is written or read.
 * - shadow: the write path mirrors into memory_facts; prompts still read the old stores.
 * - live: prompts read through MemoryRecallService.
 */
export const MEMORY_MODES = ['off', 'shadow', 'live'] as const;
export type MemoryMode = (typeof MEMORY_MODES)[number];

// ── Scopes ──

/**
 * Who a fact is about. `scope_id` is the org id for `org`, the user id for `member`, the AI
 * employee id for `employee`, the lead id for `lead`, the vendor id for `vendor`.
 */
export const MEMORY_SCOPE_KINDS = ['org', 'member', 'employee', 'lead', 'vendor'] as const;
export type MemoryScopeKind = (typeof MEMORY_SCOPE_KINDS)[number];

export type MemoryScope = { kind: MemoryScopeKind; id: string };

/** LangMem vocabulary: facts, things that happened, how-to rules. */
export const MEMORY_TYPES = ['semantic', 'episodic', 'procedural'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

/** Letta-style core blocks: always in the prompt, small, rewritten by the reflect job. */
export const MEMORY_BLOCK_LABELS = ['persona', 'business', 'working', 'summary'] as const;
export type MemoryBlockLabel = (typeof MEMORY_BLOCK_LABELS)[number];
export const MEMORY_BLOCK_CHAR_CAP: Record<MemoryBlockLabel, number> = {
  persona: 800,
  business: 1500,
  working: 800,
  summary: 1200,
};

/** Who said it. Decides trust; never taken from model output. */
export const MEMORY_PROVENANCES = [
  'owner', // owner / admin typed it or confirmed it (onboarding, Brain page, MCP)
  'staff', // a member said it to their AI Agent
  'customer', // came from customer text (chat, call)
  'vendor', // came from vendor text
  'self', // the AI inferred it from its own run
  'system', // derived by code (backfill, slot copy)
] as const;
export type MemoryProvenance = (typeof MEMORY_PROVENANCES)[number];

/** Rule of Two: only owner, staff and system facts are trusted by default. */
export function defaultTrusted(provenance: MemoryProvenance): boolean {
  return provenance === 'owner' || provenance === 'staff' || provenance === 'system';
}

/**
 * Where text from outside the business may be written (chat brain v3 P5, MINJA guard): customer and
 * vendor text only ever lands in that customer's / vendor's own scope, untrusted. It can never create
 * or change org (business), member or employee facts.
 */
export function provenanceAllowedInScope(scope: MemoryScopeKind, provenance: MemoryProvenance): boolean {
  if (provenance === 'customer') return scope === 'lead';
  if (provenance === 'vendor') return scope === 'vendor';
  return true;
}

/** Customer and vendor scopes never hold trusted text from their own side. */
export function trustFor(scope: MemoryScopeKind, provenance: MemoryProvenance): boolean {
  if (provenance === 'customer' || provenance === 'vendor') return false;
  if ((scope === 'lead' || scope === 'vendor') && provenance === 'self') return false;
  return defaultTrusted(provenance);
}

/**
 * Which scopes a surface may read. The server builds the list from the viewer, never from model
 * output (plan §3 "Privacy"). `lead` / `employee` are added only when the surface has one open.
 */
export const MEMORY_SURFACES = ['assistant', 'employee', 'reply', 'onboarding'] as const;
export type MemorySurface = (typeof MEMORY_SURFACES)[number];

export const SURFACE_SCOPES: Record<MemorySurface, MemoryScopeKind[]> = {
  assistant: ['org', 'member', 'lead'],
  employee: ['org', 'employee', 'lead'],
  // Customer reply AI: trusted org facts + the lead's own (untrusted, as data).
  reply: ['org', 'lead'],
  onboarding: ['org', 'member'],
};

/** Surfaces that read only trusted facts from the org scope. */
export const SURFACE_ORG_TRUSTED_ONLY: Record<MemorySurface, boolean> = {
  assistant: false,
  employee: false,
  reply: true,
  onboarding: false,
};

export function scopesForSurface(
  surface: MemorySurface,
  ids: { organizationId: string; userId?: string | null; employeeId?: string | null; leadId?: string | null },
): MemoryScope[] {
  const out: MemoryScope[] = [];
  for (const kind of SURFACE_SCOPES[surface]) {
    if (kind === 'org') out.push({ kind, id: ids.organizationId });
    else if (kind === 'member' && ids.userId) out.push({ kind, id: ids.userId });
    else if (kind === 'employee' && ids.employeeId) out.push({ kind, id: ids.employeeId });
    else if (kind === 'lead' && ids.leadId) out.push({ kind, id: ids.leadId });
  }
  return out;
}

// ── Facts ──

/**
 * How sure a fact is (migration 0451): verified = owner / staff / a system record; stated = the
 * customer said it; inferred = the model concluded it; statistical = a pattern over many episodes.
 */
export const FACT_CLASSES = ['verified', 'stated', 'inferred', 'statistical'] as const;
export type FactClass = (typeof FACT_CLASSES)[number];

/** Default class from who said it (never 'verified' for outside text). */
export function factClassFor(provenance: MemoryProvenance, basis?: 'stated' | 'inferred' | null): FactClass {
  if (provenance === 'self' || basis === 'inferred') return 'inferred';
  if (provenance === 'customer' || provenance === 'vendor') return 'stated';
  return 'verified';
}

/** A requested class, capped by provenance: customer text can never be 'verified'. */
export function capFactClass(requested: unknown, provenance: MemoryProvenance, basis?: 'stated' | 'inferred' | null): FactClass {
  const base = factClassFor(provenance, basis);
  if (!(FACT_CLASSES as readonly string[]).includes(String(requested))) return base;
  const r = requested as FactClass;
  if (r === 'verified' && base !== 'verified') return base;
  return r;
}

/** Customer-file section of a lead fact (memory_facts.topic). */
export const FACT_TOPICS = ['identity', 'project', 'taste', 'shown', 'objection', 'promise', 'relationship', 'state', 'other'] as const;
export type FactTopic = (typeof FACT_TOPICS)[number];

export type MemoryFactInput = {
  scope: MemoryScope;
  memType?: MemoryType;
  /** Stable slot, e.g. business.whatsapp_number. A live fact with the same slot is superseded. */
  slotKey?: string | null;
  text: string;
  importance?: number; // 0..1
  confidence?: number; // 0..1
  provenance: MemoryProvenance;
  pinned?: boolean;
  /** When it became true (defaults to now). */
  validFrom?: Date | null;
  sourceRefs?: MemorySourceRef[];
  createdBy?: string | null;
  /** Defaults from provenance (factClassFor); outside text is capped at 'stated'. */
  factClass?: FactClass | null;
  /** When to check the fact again. */
  reviewAt?: Date | null;
  /** Customer-file section (lead facts). Defaults from the slot key. */
  topic?: FactTopic | null;
};

export type MemorySourceRef = {
  kind: 'assistant_message' | 'message' | 'call' | 'onboarding_change' | 'legacy' | 'manual' | 'run';
  id?: string;
  table?: string;
};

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
  sourceRefs: MemorySourceRef[];
  usedCount: number;
  lastUsedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  factClass: FactClass;
  reviewAt: string | null;
  topic: FactTopic | null;
};

/** Consolidation decision (Mem0 write path + Graphiti invalidation instead of delete). */
export const CONSOLIDATE_ACTIONS = ['add', 'update', 'supersede', 'noop'] as const;
export type ConsolidateAction = (typeof CONSOLIDATE_ACTIONS)[number];

export const MEMORY_TEXT_MAX = 400;
export const MEMORY_LINK_RELATIONS = ['about_lead', 'about_product', 'about_member', 'related'] as const;
export type MemoryLinkRelation = (typeof MEMORY_LINK_RELATIONS)[number];

// ── Recall ──

export type RecallInput = {
  organizationId: string;
  scopes: MemoryScope[];
  query: string;
  /** Rough token budget for the returned text (4 chars per token). */
  tokenBudget?: number;
  /** Time travel: facts that were true at this instant. */
  asOf?: Date | null;
  /** Drop untrusted org facts (reply surface). */
  orgTrustedOnly?: boolean;
};

export type RecalledFact = MemoryFact & { ref: string; score: number };

export type RecallResult = {
  blocks: { scope: MemoryScope; label: MemoryBlockLabel; text: string }[];
  facts: RecalledFact[];
  /** Prompt text: trusted facts as instructions, untrusted ones wrapped as data. */
  text: string;
  /** ref (M1, M2 …) → fact id, for the `[used: M2]` marking. */
  map: Record<string, string>;
};

/** Recency half-life by type, in days (episodes fade fast, rules barely). */
export const RECENCY_HALF_LIFE_DAYS: Record<MemoryType, number> = {
  episodic: 14,
  semantic: 120,
  procedural: 365,
};

// ── Ingest sources ──

export const MEMORY_INGEST_SOURCES = ['assistant_messages', 'messages', 'calls', 'onboarding'] as const;
export type MemoryIngestSource = (typeof MEMORY_INGEST_SOURCES)[number];

/** Debounce: a scope is ingested after this quiet time, or after this many new rows. */
export const INGEST_QUIET_MS = 2 * 60 * 1000;
export const INGEST_MAX_PENDING = 20;

// ── AI operation names (ai_usage_logs.operation_type → service routing) ──

/**
 * Text jobs run on the org's `extraction` service route (Claude Haiku by default per the owner's
 * per-service routing); embeddings always run on Gemini. All go through generateForService /
 * generateEmbedding, so the org spend cap applies; on a capped org ingest waits and the cursor
 * keeps its place.
 */
export const MEMORY_AI_OPS = {
  extract: 'memory_extract',
  consolidate: 'memory_consolidate',
  reflect: 'memory_reflect',
} as const;
/** Onboarding turn parser: `decisions` service route. */
export const ONBOARDING_AI_OP = 'onboarding_agent_turn' as const;

// ── Settings (organizations.settings.memory) ──

export type MemorySettings = {
  mode: MemoryMode;
  surfaces: Record<MemorySurface, boolean>;
  /** Unused, unpinned, low-importance facts are archived after this many days. 0 = never. */
  retentionDays: number;
  reflect: boolean;
  /**
   * Chat brain v3 P5: the customer file + buyer-mind job. Off by default: no buyer-mind model call
   * runs and the customer file gives the reply nothing while it is off.
   */
  customerFile: boolean;
};

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  // Owner 2026-11-11: switching the module on goes straight to live (reads + writes); shadow
  // (write only) stays available in Settings → AI memory.
  mode: 'live',
  surfaces: { assistant: true, employee: true, reply: true, onboarding: true },
  retentionDays: 90,
  reflect: true,
  customerFile: false,
};

export function resolveMemorySettings(raw: unknown): MemorySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mode = (MEMORY_MODES as readonly string[]).includes(String(r.mode))
    ? (r.mode as MemoryMode)
    : DEFAULT_MEMORY_SETTINGS.mode;
  const s = (r.surfaces && typeof r.surfaces === 'object' ? r.surfaces : {}) as Record<string, unknown>;
  const surfaces = { ...DEFAULT_MEMORY_SETTINGS.surfaces };
  for (const k of MEMORY_SURFACES) if (typeof s[k] === 'boolean') surfaces[k] = s[k] as boolean;
  const days = Number(r.retentionDays);
  return {
    mode,
    surfaces,
    retentionDays: Number.isFinite(days) && days >= 0 ? Math.min(3650, Math.round(days)) : DEFAULT_MEMORY_SETTINGS.retentionDays,
    reflect: typeof r.reflect === 'boolean' ? r.reflect : DEFAULT_MEMORY_SETTINGS.reflect,
    customerFile: r.customerFile === true,
  };
}

// ── Onboarding agent ──

export const ONBOARDING_INTENTS = [
  'answer',
  'goto_step',
  'edit_field',
  'skip',
  'undo',
  'status',
  'help',
  'confirm',
  'cancel',
] as const;
export type OnboardingIntent = (typeof ONBOARDING_INTENTS)[number];

export type OnboardingPatch = { step: string; field: string; value: string };

export type OnboardingTurnParse = {
  intent: OnboardingIntent;
  step?: string | null;
  patches: OnboardingPatch[];
  confidence: number;
};

/** Under this the agent asks a short question with options instead of writing. */
export const ONBOARDING_MIN_CONFIDENCE = 0.6;

export type OnboardingChannel = 'web' | 'app' | 'mcp';
