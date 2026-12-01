/**
 * Chat brain v3 (P4): the small interfaces other packages plug into without editing this module.
 *
 *  - BrainConfigProvider  → briefing, handbook, examples, model, effort, version id (P9 swaps in
 *                            agent_versions; the default reads the org setting seeded from P2).
 *  - CustomerFileProvider → the short customer file always in the prompt (P5 swaps in its block).
 *  - PolicyGate           → deterministic checks before send (P3 swaps in the policy store gate).
 *  - ApplicablePlaybook   → up to 8 approved playbook items for this turn (P9; default: none).
 *
 * Each has a default in default-providers.ts and a DI token below. A package overrides a default by
 * providing the token in its own module ({ provide: BRAIN_POLICY_GATE, useExisting: TheirGate }).
 */

export const BRAIN_CONFIG_PROVIDER = Symbol('BRAIN_CONFIG_PROVIDER');
export const CUSTOMER_FILE_PROVIDER = Symbol('CUSTOMER_FILE_PROVIDER');
export const BRAIN_POLICY_GATE = Symbol('BRAIN_POLICY_GATE');
export const APPLICABLE_PLAYBOOK = Symbol('APPLICABLE_PLAYBOOK');

export const BRAIN_V3_MODES = ['off', 'shadow', 'live'] as const;
export type BrainV3Mode = (typeof BRAIN_V3_MODES)[number];

export const BRAIN_V3_EFFORTS = ['low', 'medium', 'high'] as const;
export type BrainV3Effort = (typeof BRAIN_V3_EFFORTS)[number];

/** Owner decision 2026-11-24. */
export const BRAIN_V3_DEFAULT_MODEL = 'claude-sonnet-5-5';

/** One handbook topic, fetched with look_up_handbook(topic). */
export interface HandbookTopic {
  topic: string;
  title: string;
  body: string;
}

/** A real chat used as an example (P8 / P9 fill these; empty by default). */
export interface ExampleChat {
  title: string;
  /** Lines like "Customer: …" / "Us: …". */
  text: string;
}

/** Everything the cached prefix and the loop need, as one versioned snapshot. */
export interface BrainConfig {
  /** agent_versions id once P9 exists; until then "<source>:<seededAt>" or "builtin". */
  versionId: string;
  /** Where the briefing came from: "agent_version" (P9), "seed" (settings), for the trace. */
  configSource?: string;
  model: string;
  effort: BrainV3Effort;
  /** Persona + business briefing (one page). */
  briefing: string;
  /** About 300 tokens: the limits code enforces, in words, so the model does not walk into them. */
  hardPolicySummary: string;
  handbook: HandbookTopic[];
  examples: ExampleChat[];
  /** Conversation beyond this many (estimated) tokens: older part summarized. */
  maxConversationTokens: number;
  /** Model rounds per turn (tool calls), corrective retry excluded. */
  maxRounds: number;
  /**
   * F2: the business's own team contacts from its handbook (name + number). With the org's
   * WhatsApp / member / extra numbers they are the only numbers a reply may give out.
   */
  teamContacts?: TeamContact[];
}

export interface TeamContact {
  name: string;
  phone: string;
  /** "domestic sales", "export", … (for the team only). */
  role?: string;
}

export interface BrainConfigProvider {
  /** conversationId picks the agent version's rollout share (P9); omitted = the live version. */
  load(
    organizationId: string,
    opts?: { conversationId?: string | null; mode?: 'live' | 'shadow' },
  ): Promise<BrainConfig>;
}

/** The short file about this customer (P5: buyer state with stated / inferred / confirmed). */
export interface CustomerFile {
  /** Plain text, about 500 tokens at most. */
  text: string;
  /** Where it came from, for the trace ("lead_profile", "customer_file", …). */
  source: string;
  /** P5 memory_facts ids in `text` (counted as used once a live reply that read them is sent). */
  factIds?: string[];
}

export interface CustomerFileInput {
  organizationId: string;
  leadId: string;
  conversationId: string;
}

export interface CustomerFileProvider {
  build(input: CustomerFileInput): Promise<CustomerFile>;
  /** Optional: called after a live reply that read the file was sent. */
  markUsed?(
    organizationId: string,
    leadId: string,
    file: CustomerFile,
  ): Promise<void>;
}

/** What the gate sees: the draft plus everything that can ground it. */
export interface PolicyGateInput {
  organizationId: string;
  conversationId: string;
  /** Messages the AI is about to send, in order. */
  messages: string[];
  /** The customer's burst this turn. */
  customerText: string;
  /** System prompt text (briefing, handbook look-ups, customer file). */
  promptText: string;
  /** Raw tool result strings this turn. */
  toolResults: string[];
  /** The whole conversation as text (earlier replies included). */
  conversationText: string;
  /** For the P3 policy events (optional). */
  leadId?: string | null;
  turnId?: string | null;
  /** Earlier AI / team messages, for the "never resend a sentence" check. */
  previousOutbound: string[];
  agentName: string;
  companyName: string;
  /** Internal notes / call texts that must never be copied to the customer. */
  internalTexts?: string[];
  /**
   * F2: the organization's own numbers (WhatsApp numbers, team members, extra org numbers,
   * handbook contacts marked as team). Any other number in a reply is blocked.
   */
  teamPhones?: string[];
  /** F2: the customer file alone (earlier prices, city), for the chat-price and freight checks. */
  customerFileText?: string;
  /** F2: the draft hands over (send_reply handover or an escalate_to_human call this turn). */
  handover?: boolean;
  /** F2: the draft's private move note (an empty draft must say "no reply: …"). */
  move?: string;
  /**
   * F7: the customer is an export buyer: rates only in this currency (each one a source figure),
   * never a home-currency figure.
   */
  exportBuyer?: { currency: string; unit: string; term: string } | null;
}

export interface PolicyCheck {
  /** Stable name ("ungrounded_money", "price_floor", "identity", "leak", "repeat", …). */
  check: string;
  /** block = must be fixed before send; warn = logged, sent anyway. */
  outcome: 'block' | 'warn';
  reason: string;
  /** What the corrective retry should do instead. */
  fix: string;
  evidence?: string;
  /**
   * F2: how the safe form handles this check when the retry is still blocked: drop the sentences
   * holding `texts` and add the line of `kind` ("drop" = no line). No `safe` = cannot be made safe.
   */
  safe?: {
    kind: 'price' | 'time' | 'stock' | 'contact' | 'drop';
    texts: string[];
  };
}

export interface PolicyGateResult {
  ok: boolean;
  checks: PolicyCheck[];
  /** Which gate ran (for the trace). */
  gate: string;
}

export interface PolicyGate {
  check(input: PolicyGateInput): Promise<PolicyGateResult>;
}

/** One approved playbook item (P9: structured `when`, helped / hurt counters). */
export interface PlaybookItem {
  id: string;
  text: string;
  /** observed / inferred / approved / authorized (architecture doc §7). */
  standing?: string;
  /** P13: this item was kept by the move chooser from a group of alternatives. */
  moveChoice?: {
    choiceId: string;
    groupId: string;
    explored: boolean;
    sticky: boolean;
    bucketKey: string;
  };
}

export interface PlaybookInput {
  organizationId: string;
  leadId: string;
  /** Picks the agent version's rollout share (P9). */
  conversationId?: string | null;
  /** P13 credits / blames the chosen move per turn. */
  turnId?: string | null;
  agentVersionId?: string | null;
  productFamily?: string | null;
  stageName?: string | null;
  customerType?: string | null;
}

export interface ApplicablePlaybook {
  pick(input: PlaybookInput): Promise<PlaybookItem[]>;
  /** Optional: called after a live reply built with these items was sent. */
  markUsed?(organizationId: string, items: PlaybookItem[]): Promise<void>;
}

/** organizations.settings.chatBrainV3: the switch the owner sets on the AI settings page. */
export interface BrainV3FlagSettings {
  mode: BrainV3Mode;
  /** 0–100: share of conversations (by conversation hash) that v3 takes. */
  rolloutPercent: number;
  model: string;
  effort: BrainV3Effort;
}

export const DEFAULT_BRAIN_V3_FLAG: BrainV3FlagSettings = {
  mode: 'off',
  rolloutPercent: 0,
  model: BRAIN_V3_DEFAULT_MODEL,
  effort: 'low',
};
