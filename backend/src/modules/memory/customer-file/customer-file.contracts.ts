/**
 * Chat brain v3, package P5: the customer file, the buyer-mind state and deal memory
 * (docs/ai/top-seller-agent-deep-dive-2026-11.md §2.1-2.9; continuous-learning-memory-architecture §2.3, §2.5).
 *
 * Pure types and constants: no Nest, no DB. P4 (brain v3) imports `CustomerFileProvider` from here and
 * gets the implementation (`CustomerFileService`) from MemoryModule.
 */
import type { FactClass, FactTopic, MemoryProvenance } from '../contracts.js';

// ───────────────────────── Provider used by the v3 reply path ─────────────────────────

export type CustomerFileForPrompt = {
  /** Prompt text, already inside <customer_file> … </customer_file>, within the token budget. Empty when off. */
  text: string;
  /** memory_facts ids that made it into `text` (pass them back to markUsed after a reply used the file). */
  factIds: string[];
  /** Deal items that made it into `text` (ids from DealItem.id). */
  dealItemIds: string[];
  /** Rough size of `text` (4 characters per token). */
  tokens: number;
  /** Buyer-mind version the text was built from (0 = never computed). */
  buyerMindVersion: number;
  /** Why the text is empty: customer file switched off, lead not found, nothing known yet. */
  empty?: 'off' | 'no_lead' | 'nothing_known';
};

/**
 * What brain v3 (P4) needs from memory. `getForPrompt` never calls a model and never throws into the
 * turn (it returns an empty file instead). `markUsed` is called once the reply that used the file was
 * actually sent; it bumps used_count / last_used_at on those facts.
 */
export interface CustomerFileProvider {
  getForPrompt(
    organizationId: string,
    leadId: string,
    tokenBudget?: number,
  ): Promise<CustomerFileForPrompt>;
  markUsed(
    organizationId: string,
    leadId: string,
    factIds: string[],
  ): Promise<number>;
}

/** Working-memory budget from the architecture doc §2.5 ("Customer file: about 500 tokens"). */
export const CUSTOMER_FILE_DEFAULT_TOKENS = 500;
export const CUSTOMER_FILE_MAX_TOKENS = 2000;
export const CUSTOMER_FILE_MIN_TOKENS = 80;

// ───────────────────────── Buyer-mind state ─────────────────────────

/**
 * stated = the customer said it; inferred = the model's guess (guides what to ask, never what to
 * claim); confirmed = a staff member or the owner checked it.
 */
export const STANDINGS = ['stated', 'inferred', 'confirmed'] as const;
export type Standing = (typeof STANDINGS)[number];

export const BUYER_MIND_FIELDS = [
  'need',
  'taste',
  'budgetSignal',
  'decisionMaker',
  'timeline',
  'liveObjections',
  'hiddenConcern',
  'temperature',
  'trust',
  'nextSmallYes',
] as const;
export type BuyerMindField = (typeof BUYER_MIND_FIELDS)[number];

/** Fields that are always a guess, whatever the model says (never 'stated'). */
export const ALWAYS_INFERRED: readonly BuyerMindField[] = [
  'hiddenConcern',
  'temperature',
  'trust',
  'nextSmallYes',
];

/** Closed value sets (anything else is dropped). */
export const TEMPERATURES = ['cold', 'warm', 'hot'] as const;
export const TRUST_LEVELS = ['low', 'medium', 'high'] as const;

export type BuyerMindValue = {
  value: string;
  standing: Standing;
  /** Message ids (messages table) the value rests on, at most 3. */
  evidence?: string[];
  updatedAt: string;
  /** Who confirmed / corrected it (user id) when standing = confirmed. */
  by?: string | null;
};

export type BuyerMindState = {
  fields: Partial<Record<BuyerMindField, BuyerMindValue>>;
  /** Values staff marked wrong: the job never proposes them again for that field. */
  rejected: Partial<Record<BuyerMindField, string[]>>;
};

export const EMPTY_BUYER_MIND: BuyerMindState = { fields: {}, rejected: {} };

/** Chat must be quiet this long before the job reads it (sleep-time compute). */
export const BUYER_MIND_QUIET_MS = 15 * 60 * 1000;
/** Do not look further back than this for quiet chats. */
export const BUYER_MIND_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
/** Leads per scheduler tick (prod DB has 2 CPUs). */
export const BUYER_MIND_PER_TICK = 5;
/** Messages read per run (newest last). */
export const BUYER_MIND_MESSAGES = 40;
/** ai_usage_logs.operation_type; the model is the org's route for it (Claude Haiku by default). */
export const BUYER_MIND_AI_OP = 'memory_buyer_mind' as const;
export const BUYER_MIND_MODEL_HINT = 'claude-haiku-5-5' as const;

// ───────────────────────── Deal memory ─────────────────────────

/**
 * Every commercial thing said to this customer. Read before every reply; the policy gate (P3) checks
 * a draft against `strict` so the AI never contradicts its own last price or forgets a promise.
 */
export const DEAL_KINDS = [
  'price_quote',
  'discount',
  'offer',
  'lot_shown',
  'validity',
  'promise',
  'proforma',
  // What the customer asked for (P3 counter_offer events). Never counted as our price.
  'customer_ask',
] as const;
export type DealKind = (typeof DEAL_KINDS)[number];

export type DealItem = {
  /** Stable id: "<source table>:<row id>". */
  id: string;
  kind: DealKind;
  at: string;
  productId?: string | null;
  productName?: string | null;
  /** Price per unit (price_quote / offer) or total (proforma). */
  amount?: number | null;
  unit?: string | null;
  currency?: string | null;
  discountPercent?: number | null;
  validUntil?: string | null;
  /** promise: when it is due. */
  dueAt?: string | null;
  /** promise: done / still open / expired (validity passed). */
  status: 'open' | 'done' | 'expired';
  /** Short plain note (what was promised, which lot). Never long text. */
  note?: string | null;
  /** "<table>:<id>" of the canonical record. */
  sourceRef: string;
  actor?: 'ai' | 'staff' | 'owner' | 'system' | null;
};

export type DealMemory = {
  items: DealItem[];
  /** Compact text for the prompt (newest price per product, open promises, live validity). */
  summary: string;
  /** For the policy gate: last quoted price per product key, open promises, offers still valid. */
  strict: {
    lastPrices: {
      productKey: string;
      productName: string | null;
      amount: number;
      unit: string | null;
      currency: string | null;
      at: string;
      validUntil: string | null;
    }[];
    openPromises: { id: string; note: string | null; dueAt: string | null }[];
    maxDiscountGiven: number | null;
  };
};

/** P3 (policy gate) writes these ledger types without dealKind; deal memory maps them. */
export const POLICY_DEAL_EVENT_TYPES = ['offer', 'counter_offer'] as const;

/**
 * Ledger payload contract for deal events (written by P3's offer code or any later writer). Any ledger
 * event type is read as a deal item when its payload carries `dealKind`; the payload holds ids and
 * small scalars only (P1 rule).
 */
export type DealLedgerPayload = {
  dealKind: DealKind;
  productId?: string;
  productName?: string;
  price?: number;
  unit?: string;
  currency?: string;
  discountPercent?: number;
  validUntil?: string;
  dueAt?: string;
  note?: string;
  status?: 'open' | 'done';
};

// ───────────────────────── The customer file (UI + MCP view) ─────────────────────────

export type CustomerFileFact = {
  id: string;
  text: string;
  topic: FactTopic;
  factClass: FactClass;
  provenance: MemoryProvenance;
  trusted: boolean;
  slotKey: string | null;
  usedCount: number;
  lastUsedAt: string | null;
  reviewAt: string | null;
  validFrom: string;
  updatedAt: string;
  /** Plain words for the UI: "Customer said", "AI guess", "Checked by team", … (English; UI translates). */
  sourceLabel: string;
  standingLabel: string;
};

export type CustomerFileView = {
  leadId: string;
  enabled: boolean;
  sections: { topic: FactTopic; facts: CustomerFileFact[] }[];
  buyerMind: {
    state: BuyerMindState;
    version: number;
    computedAt: string | null;
    model: string | null;
  };
  deal: DealMemory;
  /** The exact text the reply AI reads (same as getForPrompt with the default budget). */
  promptPreview: CustomerFileForPrompt;
};

/** Section order in the file and in the budget cut (earlier = kept first). */
export const TOPIC_ORDER: readonly FactTopic[] = [
  'promise',
  'objection',
  'identity',
  'project',
  'taste',
  'shown',
  'state',
  'relationship',
  'other',
];

/** Section titles inside the prompt (English: the model reads them). */
export const TOPIC_PROMPT_TITLE: Record<FactTopic, string> = {
  identity: 'Who they are',
  project: 'Project',
  taste: 'Taste',
  shown: 'Shown and liked',
  objection: 'Open objections',
  promise: 'Promises we made',
  relationship: 'Personal (use lightly)',
  state: 'Last state',
  other: 'Other notes',
};
