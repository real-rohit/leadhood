import type {
  CandidateStatus,
  LearningActorKind,
  LearningClass,
  LearningSource,
  PlaybookKind,
  PlaybookStatus,
} from '../../core/database/schema/learning.js';

export type {
  CandidateStatus,
  LearningActorKind,
  LearningClass,
  LearningSource,
  PlaybookKind,
  PlaybookStatus,
};

/** Org module switch (org-modules.registry.ts). Off: nothing in this module writes; old rule flow as before. */
export const LEARNING_MODULE_KEY = 'learningV3';

/** Who is acting. `kind: 'ai'` for every AI caller (WebMCP, AI Agent, AI employee, dashboard AI). */
export interface LearningActor {
  organizationId: string;
  userId: string | null;
  role: string;
  kind: LearningActorKind;
}

// ───────────────────────────── Settings ─────────────────────────────

/**
 * organizations.settings.learning. Defaults are the safe answers to the owner's open questions
 * (tracker questions 2, 3, 5, 6) until the owner decides.
 */
export interface LearningSettings {
  /** Who may approve tier 2 (selling approach) changes. Default: the owner only. */
  tier2Approvers: 'owner' | 'owner_admin';
  /** Tier 1 (wording) changes go live at 10% by themselves after a passed test. Default off. */
  tier1AutoApply: boolean;
  /** Most active playbook items per business. Past it, one must be retired to add one. */
  playbookCap: number;
  /** Learning from one business helping another. Not built: always false. */
  crossBusinessLearning: false;
}

export const PLAYBOOK_CAP_MIN = 5;
export const PLAYBOOK_CAP_MAX = 200;
export const PLAYBOOK_CAP_DEFAULT = 40;

export const LEARNING_DEFAULTS: LearningSettings = {
  tier2Approvers: 'owner',
  tier1AutoApply: false,
  playbookCap: PLAYBOOK_CAP_DEFAULT,
  crossBusinessLearning: false,
};

export function resolveLearningSettings(raw: unknown): LearningSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const cap = Number(o.playbookCap);
  return {
    tier2Approvers:
      o.tier2Approvers === 'owner_admin' ? 'owner_admin' : 'owner',
    tier1AutoApply: o.tier1AutoApply === true,
    playbookCap: Number.isFinite(cap)
      ? Math.min(PLAYBOOK_CAP_MAX, Math.max(PLAYBOOK_CAP_MIN, Math.round(cap)))
      : PLAYBOOK_CAP_DEFAULT,
    crossBusinessLearning: false,
  };
}

// ───────────────────────────── Teaching ─────────────────────────────

/** The five structured trigger fields. Missing / null = any. */
export interface PlaybookWhen {
  customerType?: string | null;
  productFamily?: string | null;
  stage?: string | null;
  objection?: string | null;
  channel?: string | null;
}

export const WHEN_FIELDS = [
  'customerType',
  'productFamily',
  'stage',
  'objection',
  'channel',
] as const satisfies readonly (keyof PlaybookWhen)[];

/** What the one-call classifier understood (§3.1), shown to the person before saving. */
export interface Understood {
  learningClass: LearningClass;
  /** Playbook kind for style / approach. */
  kind?: PlaybookKind | null;
  when?: PlaybookWhen;
  /** The behavior in one or two sentences (style / approach), or the fact / limit in plain words. */
  doText: string;
  /** For a fact: a short key such as "delivery.freight_basis". */
  factKey?: string | null;
  /** A legal or product claim (needs approval plus evidence). */
  claim?: boolean;
  /** Tries to change permissions, tools or data access: learning never does that. */
  permissionChange?: boolean;
  /** The classifier's own tier guess; code takes the higher of this and its own. */
  tierHint?: number | null;
  /** Active item ids the new one disagrees with (judged by the model among same-trigger neighbours). */
  conflictsWith?: string[];
  /** Explicitly replaces this active item. */
  supersedesId?: string | null;
  /** One plain sentence: "I will treat this as a limit on discounts." */
  summary: string;
}

export type TeachInputKind =
  | 'instruction'
  | 'corrected_reply'
  | 'example_chat'
  | 'explained_mistake'
  | 'fact';

export const TEACH_INPUT_KINDS: readonly TeachInputKind[] = [
  'instruction',
  'corrected_reply',
  'example_chat',
  'explained_mistake',
  'fact',
];

export const SOURCE_FOR_INPUT: Record<TeachInputKind, LearningSource> = {
  instruction: 'owner_instruction',
  corrected_reply: 'corrected_reply',
  example_chat: 'example_chat',
  explained_mistake: 'explained_mistake',
  fact: 'stated_fact',
};

export interface EvidenceRef {
  kind:
    | 'ledger_event'
    | 'conversation'
    | 'message'
    | 'episode'
    | 'ai_mistake'
    | 'legacy_review'
    | 'coaching_session'
    | 'evaluation'
    | 'brain_v3_turn'
    | 'bot_review_verdict';
  id: string;
  note?: string | null;
}

export interface TeachInput {
  inputKind: TeachInputKind;
  /** The instruction, explanation or fact as the person wrote it. */
  text: string;
  /** corrected_reply: the AI's reply (message id) and the corrected text. */
  messageId?: string | null;
  correctedText?: string | null;
  /** example_chat / corrected_reply / explained_mistake: the chat. */
  conversationId?: string | null;
  evidence?: EvidenceRef[];
  /** Skip the classifier: the caller (e.g. an outside AI over MCP) already read it. */
  understood?: Understood | null;
  /** Approve in the same call when the person may approve it (their own teaching). */
  approveNow?: boolean;
}

// ───────────────────────────── Views ─────────────────────────────

export interface PlaybookItemView {
  id: string;
  kind: PlaybookKind;
  when: PlaybookWhen;
  doText: string;
  exampleRef: string | null;
  scope: string;
  scopeRef: string | null;
  source: LearningSource;
  authority: number;
  riskTier: number;
  status: PlaybookStatus;
  version: number;
  supersedesId: string | null;
  helpedCount: number;
  hurtCount: number;
  lastUsedAt: string | null;
  expiresAt: string | null;
  reviewAt: string | null;
  /** How this item stands, for the prompt label (§7): approved or authorized. */
  standing: 'approved' | 'authorized';
}

// ───────────────────────────── Interfaces P4 reads ─────────────────────────────

/** The active configuration of the reply brain (P4 reads it through BrainConfigProvider). */
export interface BrainConfig {
  versionId: string;
  versionNo: number;
  status: 'live' | 'shadow';
  /** Which pointer served this conversation: the live version, its rollout fallback, or the shadow. */
  servedAs: 'live' | 'fallback' | 'shadow';
  briefing: string;
  handbook: Array<{ topic: string; title: string; body: string }>;
  businessFacts: Array<{ key: string; value: string }>;
  examples: PlaybookItemView[];
  activeItemIds: string[];
  policyVersionIds: string[];
  model: string;
  effort: string;
  rolloutPercent: number;
}

export interface BrainConfigProvider {
  /**
   * The version for this conversation: the live one, or its fallback for conversations outside the
   * rollout share (by conversation hash). mode 'shadow' returns the shadow version (null when none).
   * Null when the org has no version at all (P4 then uses its own default).
   */
  getConfig(
    organizationId: string,
    opts?: { conversationId?: string | null; mode?: 'live' | 'shadow' },
  ): Promise<BrainConfig | null>;
}

/** A structured situation in a customer turn. */
export interface PlaybookSituation {
  customerType?: string | null;
  productFamily?: string | null;
  stage?: string | null;
  objection?: string | null;
  channel?: string | null;
}

export interface ApplicablePlaybook {
  /**
   * Items of the served version whose structured `when` matches the situation (exact, case-insensitive;
   * an empty field on the item matches anything), narrowest and highest authority first.
   */
  forSituation(
    organizationId: string,
    situation: PlaybookSituation,
    opts?: {
      conversationId?: string | null;
      versionId?: string | null;
      kinds?: PlaybookKind[];
      limit?: number;
    },
  ): Promise<PlaybookItemView[]>;
}

/** Nest injection tokens (the services are also exported as classes). */
export const BRAIN_CONFIG_PROVIDER = Symbol('BRAIN_CONFIG_PROVIDER');
export const APPLICABLE_PLAYBOOK = Symbol('APPLICABLE_PLAYBOOK');

/** Default model for a version made without one (owner decision 2026-11-24). */
export const DEFAULT_BRAIN_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_BRAIN_EFFORT = 'medium';
