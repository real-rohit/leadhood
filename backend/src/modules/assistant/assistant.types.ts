/**
 * AI Agent (staff assistant): the shapes the web and phone screens render.
 * docs/ai-agent/CONTRACT.md explains each one. Keep the web copy
 * (frontend/src/services/assistant.service.ts) and the Dart models
 * (mobile/lib/features/assistant/agent_models.dart) in step.
 *
 * Naming (CONTRACT rule 11): a member sees the copilot as "AI" / "AI Agent"; "Agent" alone
 * means the sales rep.
 */
import { type AppLanguage } from '../../shared/i18n/app-languages.js';

/** The member's app language (see shared/i18n/app-languages.ts). */
export type AssistantLanguage = AppLanguage;

/* ---------- Shared enums (one list each; every surface uses these) ---------- */

/** The 7 call outcomes: CallAssist, PostCallSheet, `summary` block, save_call_outcome, propose_call_outcome. */
export const CALL_OUTCOMES = ['talked', 'interested', 'call_back', 'no_answer', 'busy', 'not_interested', 'wrong_number'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** Where a turn / event comes from. Focus is kept per surface (`assistant:focus:<org>:<user>:<surface>`). */
export const ASSISTANT_SURFACES = ['agent', 'inbox', 'lead', 'task', 'call', 'powerhour'] as const;
export type AssistantSurface = (typeof ASSISTANT_SURFACES)[number];

/** Rule-made signals from the last customer messages + lead state (CONTRACT §13; zero AI cost). */
export const SIGNALS = [
  'price_ask',
  'objection',
  'competitor',
  'buying_signal',
  'visit_ask',
  'sample_ask',
  'stock_ask',
  'silent_3d',
  'quote_waiting',
  'promise_open',
] as const;
export type Signal = (typeof SIGNALS)[number];

/** `conversations.ai_status` as the clients see it. */
export type LeadAiStatus = 'active' | 'paused_by_system' | 'paused_by_human';

/** Where a suggestion comes from. `state` tells the client how to render the chip (CONTRACT §4). */
export type SourceChip = {
  type: 'message' | 'task' | 'quote' | 'call' | 'note' | 'rule' | 'directive';
  id?: string;
  at?: string;
  excerpt?: string;
  /** link = opens / scrolls to it; excerpt = popover with the quoted text; unavailable = muted, no pointer. */
  state: 'link' | 'excerpt' | 'unavailable';
};

export type NextActionKind =
  | 'reply'
  | 'call'
  | 'send_products'
  | 'quote'
  | 'follow_up'
  | 'template'
  | 'visit'
  | 'ask_boss'
  | 'stage'
  | 'wait'
  | 'let_bot';

/** One suggested move: always `why` + `sources` + one primary action (rule 6). */
export type NextAction = {
  id: string;
  kind: NextActionKind;
  label: string;
  why: string;
  sources: SourceChip[];
  due?: string | null;
  /** Run a tool (through the normal confirm / draft policy). */
  run?: { tool: string; args: Record<string, unknown> };
  /** Or open a screen. */
  open?: { target: 'chat' | 'lead' | 'task' | 'proforma'; id: string };
};

/* ---------- Cards ---------- */

export type LeadCard = {
  id: string;
  /** Raw name; may be empty. Clients never print it directly — use `displayName`. */
  name: string;
  /** Server-built: name → WhatsApp push name → formatted phone → "New lead". Always non-empty. */
  displayName: string;
  phone?: string | null;
  conversationId?: string | null;
  providerInstanceId?: string | null;
  stage?: string | null;
  stageColor?: string | null;
  city?: string | null;
  country?: string | null;
  lastMessage?: string | null;
  lastMessageAt?: string | null;
  nextFollowupAt?: string | null;
  /** Why this lead now (directive, overdue task, hot reply…). */
  reason?: string | null;
  productInterest?: string | null;
  assignedToName?: string | null;
  /** On an instruction's lead list: someone already worked on it since the instruction. */
  done?: boolean;
  /** Rule-made tag (no AI): hot = replied in the last day / engaged; risk = unanswered or follow-up missed; cold = quiet 14+ days. */
  health?: 'hot' | 'risk' | 'cold';
  healthWhy?: 'replied' | 'engaged' | 'unanswered' | 'followup_missed' | 'quiet';
  /** Reply-engine awareness: reply suggestions only when `aiStatus !== 'active'` and `aiAutoResumeAt` is null. */
  aiStatus?: LeadAiStatus | null;
  /** Soft pause: the bot answers again at this time unless a member replies first. */
  aiAutoResumeAt?: string | null;
  handoffReason?: string | null;
  openQuote?: { id: string; number?: string | null; total?: number | null; currency?: string | null; sentAt?: string | null } | null;
  promiseOpen?: { text: string; dueAt?: string | null } | null;
  signals?: Signal[];
  lastCallAt?: string | null;
  openTasks?: number;
};

export type TaskCard = {
  id: string;
  title: string;
  kind?: string | null;
  leadId?: string | null;
  leadName?: string | null;
  phone?: string | null;
  conversationId?: string | null;
  dueAt?: string | null;
  overdue: boolean;
  priority?: string | null;
};

export type ProductCard = {
  id: string;
  name: string;
  imageUrl?: string | null;
  price?: string | null;
  category?: string | null;
};

export type FormField = {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  options?: string[];
};

export type DirectiveSummary = {
  id: string;
  text: string;
  fromName: string;
  createdAt: string;
  leadCount: number;
  /** The owner's voice note (short-lived link), when they recorded one. */
  voiceUrl?: string | null;
  voiceSeconds?: number | null;
  /** Leads worked on since the instruction was given / all its leads. */
  progress?: { done: number; total: number } | null;
  /** 'question' = a member asked you (Approve / Decline / Reply via POST /assistant/directives/:id/answer). */
  kind?: 'instruction' | 'question';
  /** Instructions v2 (addendum A): shown as a pill; `normal` when missing. */
  priorityLevel?: DirectivePriorityLevel;
  schedule?: DirectiveSchedule;
};

/* ---------- Lead context pack (CONTRACT §13; AssistantPackService, WS-B) ---------- */

export type LeadPackHandoff = {
  at: string;
  reason: string;
  category?: string | null;
  diagnosis?: string | null;
  handedBy: 'bot' | 'owner' | 'routing' | 'manual';
  taskId?: string | null;
  /** task.metadata.agentBrief when the brief job has run. */
  brief?: { customerSaid: string; agentShould: string; suggestedReply?: string | null } | null;
};

export type LeadPackMessage = {
  id: string;
  from: 'customer' | 'us' | 'bot';
  at: string;
  /** Voice notes: '[voice note] ' + transcript, or '[voice note, not transcribed]'. */
  text: string;
  kind: 'text' | 'voice' | 'photo' | 'doc';
};

export type LeadPack = {
  card: LeadCard;
  handoff: LeadPackHandoff | null;
  memory: { summary: string; internal: string; facts: string[] };
  wants: {
    products: string[];
    productInterest?: string | null;
    qtyText?: string | null;
    budgetText?: string | null;
    city?: string | null;
    timeline?: string | null;
  };
  /** ≤5 */
  openTasks: Array<{ id: string; title: string; dueAt?: string | null; overdue: boolean; kind?: 'promise' | 'task' | 'visit'; brief?: string | null }>;
  followups: Array<{ id: string; dueAt: string; subject?: string | null }>;
  /** ≤3 */
  quotes: Array<{
    id: string;
    number?: string | null;
    status: string;
    total?: number | null;
    currency?: string | null;
    sentAt?: string | null;
    pdfUrl?: string | null;
    items?: Array<{ name: string; qty?: number | null; unit?: string | null; rate?: number | null }>;
  }>;
  commitments: Array<{ by: 'us' | 'customer'; text: string; at: string; dueAt?: string | null; source: 'chat' | 'call' | 'note' }>;
  /** ≤3, transcript excerpt ≤600 chars. */
  calls: Array<{
    id: string;
    at: string;
    byName?: string | null;
    seconds?: number | null;
    outcome?: CallOutcome | string | null;
    summary?: string | null;
    transcriptExcerpt?: string | null;
    noteId?: string | null;
  }>;
  /** ≤5 × 200 chars */
  notes: Array<{ at: string; byName?: string | null; text: string }>;
  /** ≤12 × 240 chars */
  lastMessages: LeadPackMessage[];
  pricing: {
    listed: Array<{ productId: string; name: string; unit?: string | null; listPrice?: number | null; currency?: string | null }>;
    rules: Array<{ name: string; text: string }>;
    authority: { maxDiscountPercent?: number | null; autoApprovalDiscountPercent?: number | null; approvalRequiredAmount?: number | null } | null;
    /** Zero-config observed tier (last quoted rates from messages + proformas). */
    observed: ObservedRate[];
  };
  /** Only when ops stock is on and a stock_ask signal fired. */
  stock?: StockItem[];
  signals: Signal[];
  bestWindow?: string | null;
  language: 'hindi' | 'hinglish' | 'english' | 'other';
  colleagues: string[];
  sources: SourceChip[];
  loadedAt: string;
};

export type ObservedRate = {
  productId?: string | null;
  name: string;
  unit?: string | null;
  min: number;
  max: number;
  count: number;
  lastAt: string;
  source: 'proforma' | 'message';
};

export type StockItem = { lot: string; block?: string | null; thickness?: string | null; sqft: number; location?: string | null };

/* ---------- Blocks ---------- */

export type PricingRow = {
  productId: string;
  name: string;
  unit?: string | null;
  listPrice?: number | null;
  floorPrice?: number | null;
  volumeDiscountPct?: number | null;
  allowedDiscountPct?: number | null;
  exportFob?: number | null;
  currency: string;
  rule?: string | null;
  observed?: { min: number; max: number; count: number; lastAt: string; source: 'proforma' | 'message' } | null;
};

export type PricingVerdict = 'ok' | 'needs_approval' | 'below_floor' | 'no_data';

export type QuoteDraft = {
  items: Array<{ productId?: string | null; name: string; qty: number; unit?: string | null; rate: number; amount?: number | null }>;
  subtotal: number;
  gst?: number | null;
  total: number;
  currency: string;
  validUntil?: string | null;
  firmName?: string | null;
  buyerName?: string | null;
  buyerGstin?: string | null;
  hsn?: string | null;
};

export type DraftVariantLabel = 'suggested' | 'shorter' | 'softer' | 'firmer' | 'translated' | 'expanded';

export type DraftVariant = { id: string; label: DraftVariantLabel; text: string; language: AssistantLanguage | 'other' };

export type TimelineItem = {
  id: string;
  at: string;
  kind: 'message' | 'call' | 'note' | 'task' | 'quote' | 'stage' | 'visit' | 'form' | 'other';
  title: string;
  detail?: string | null;
  byName?: string | null;
  source?: SourceChip;
};

export type TemplateOption = {
  id: string;
  name: string;
  language?: string | null;
  preview: string;
  /** Marketing / utility templates are paid: shown on the row. */
  costNote?: string | null;
};

export type SummaryNeedsConfirm = { stageName?: string | null; followUp?: { dueAt: string; subject: string } | null } | null;

export type AssistantBlock =
  | { type: 'directive'; directive: DirectiveSummary }
  | { type: 'leads'; title: string; leads: LeadCard[]; queue?: boolean }
  /** `brief` stays a string for one release (rule 10). */
  | { type: 'lead'; lead: LeadCard; index?: number; total?: number; brief?: string }
  | { type: 'tasks'; title: string; tasks: TaskCard[] }
  /** Pre-call card: brief = rule-made lines (last customer message, products, last call, open follow-up). */
  | { type: 'call'; lead: LeadCard; brief?: string }
  | {
      type: 'products';
      lead: LeadCard;
      query?: string | null;
      products: ProductCard[];
      preselectedIds: string[];
    }
  | {
      type: 'camera';
      purpose: 'form' | 'photo';
      formId?: string | null;
      formName?: string | null;
      hint: string;
    }
  | {
      type: 'form';
      formId: string;
      formName: string;
      fields: FormField[];
      values: Record<string, unknown>;
      missing: string[];
      /** Set once the member submitted it (the card then shows read-only). */
      submittedId?: string | null;
    }
  | {
      type: 'confirm';
      actionId: string;
      summary: string;
      tool: string;
      /** Set once tapped (the card then shows the result, no buttons). */
      resolved?: 'confirmed' | 'cancelled' | 'failed' | null;
    }
  | { type: 'done'; ok: boolean; text: string }
  | { type: 'open'; target: 'chat' | 'lead' | 'task' | 'form' | 'proforma'; id: string; label: string }
  | { type: 'chips'; items: string[] }
  /**
   * Agent-led onboarding: connect WhatsApp inside the chat. qr = live QR / pairing code for an
   * unofficial (Evolution) number made with create_whatsapp_instance; doubletick = the official API
   * form (the key is typed in the card, never in the chat). The card polls the status itself and
   * sends "WhatsApp connected" / "DoubleTick connected" as the member's message when done.
   */
  | { type: 'whatsapp_connect'; mode: 'qr' | 'doubletick'; instanceId?: string; name?: string }
  /** Morning Edition masthead (first block of the day's edition message). */
  | { type: 'edition'; day: string; title: string; subtitle: string }
  | { type: 'plan'; title: string; items: PlanItem[] }
  | { type: 'pulse'; pulse: Pulse }
  | { type: 'recap'; title: string; done: number; pending: number; lines: string[] }
  /** Owner/admin edition: yesterday per member, best first. */
  | { type: 'team'; title: string; rows: TeamRow[] }
  /** Autopilot (CONTRACT §11): work the agent already prepared; the member approves it. */
  | { type: 'autopilot'; planId: string; summary: string; items: AutopilotItem[] }
  /* ----- Companion blocks (CONTRACT §4 / §13; rule-made first, model only on a tap) ----- */
  /** The lead's full pack as a card; sets Focus. */
  | { type: 'dossier'; lead: LeadCard; pack: LeadPack }
  /** A chat handed to the member. briefState 'rule' = reason + last customer message only (copy assistant.handoff.ruleOnly). */
  | {
      type: 'handoff';
      lead: LeadCard;
      reason: string;
      category?: string | null;
      customerSaid: string;
      agentShould: string;
      suggestedReply?: string | null;
      taskId?: string | null;
      briefState: 'rule' | 'brief';
      sources: SourceChip[];
    }
  /** Rule-ranked next move. Nothing due → primary.kind 'wait' ("Nothing urgent — nurture"). */
  | {
      type: 'next';
      lead: LeadCard;
      primary: NextAction;
      alternatives: NextAction[];
      /** Soft-paused chat: "Bot answers at HH:MM unless you reply" comes first. */
      botAnswersAt?: string | null;
      /** ≤2, only leads the viewer may see; structured facts, never another lead's text. */
      similar?: Array<{
        leadId: string;
        displayName: string;
        outcome: 'won' | 'lost';
        stagePath: string[];
        daysToWin: number | null;
        lastOutboundKind: 'call' | 'visit' | 'quote' | 'message' | null;
      }>;
      chips: string[];
      cached?: boolean;
    }
  /** What to say now. Hidden when the last customer message has no text. */
  | {
      type: 'coach';
      lead: LeadCard;
      intent: string;
      say: Array<{ text: string; lang: AssistantLanguage | 'other'; why: string }>;
      avoid?: string[];
      sources: SourceChip[];
      sendable: true;
    }
  | {
      type: 'objection';
      lead?: LeadCard | null;
      said: string;
      playbook?: { id: string; name: string; steps: string[] } | null;
      say: string[];
      battlecard?: { id: string; name: string; points: string[] } | null;
    }
  /** No products → "No products on this lead" + Pick products; verdict no_data → "No rate on record" + Ask boss. */
  | {
      type: 'pricing';
      lead: LeadCard;
      rows: PricingRow[];
      authority: { maxDiscountPercent?: number | null; autoApprovalDiscountPercent?: number | null; approvalRequiredAmount?: number | null } | null;
      /** Any configured tier present (list price / rules / authority). Rendered as a muted hint, never as the verdict. */
      configured: boolean;
      verdict: PricingVerdict;
      authorityNote?: string | null;
      note?: string | null;
    }
  /** Proforma draft with preview; Confirm disabled until `preview` has loaded once. */
  | {
      type: 'quote';
      lead: LeadCard;
      draft: QuoteDraft;
      preview: { html?: string | null; imageUrl?: string | null; pdfUrl?: string | null } | null;
      verdict: 'ok' | 'needs_approval';
      actionId?: string | null;
      resolved?: 'confirmed' | 'cancelled' | 'failed' | 'partial' | null;
      /** Known after step 1 (create_proforma) even when a later step fails. */
      proformaId?: string | null;
      pdfUrl?: string | null;
      failedStep?: 'generate' | 'send' | null;
    }
  /** Call prep; empty sections collapse (zero facts → goal + questions only). nonTrivial drives the dial strip. */
  | {
      type: 'prep';
      lead: LeadCard;
      goal: string;
      facts: string[];
      promise?: { text: string; dueAt?: string | null } | null;
      quote?: { id: string; number?: string | null; total?: number | null; currency?: string | null; sentAt?: string | null } | null;
      objections: string[];
      questions: string[];
      priceBand?: string | null;
      bestWindow?: string | null;
      talkingPoints?: string[];
      nonTrivial: boolean;
      sources: SourceChip[];
    }
  /** Post-call summary: autoApplied already written; needsConfirm = ONE confirm for stage / follow-up. */
  | {
      type: 'summary';
      lead: LeadCard;
      noteId?: string | null;
      durationSec?: number | null;
      summary: string;
      outcome: CallOutcome | null;
      priceQuoted?: string | null;
      discountAsked?: string | null;
      commitments: string[];
      objections: string[];
      nextStep?: string | null;
      autoApplied: { noteId: string | null; commitments: number };
      needsConfirm: SummaryNeedsConfirm;
      /** Private to the member. */
      coachLine?: string | null;
      sources: SourceChip[];
    }
  /** Hidden on a non-template instance (Evolution) or while the 24 h window is open. */
  | { type: 'template'; lead: LeadCard; options: TemplateOption[]; windowClosed: boolean; preselectedId?: string | null; costNote?: string | null }
  /** ≤20 items; 0 → "Nothing yet". */
  | { type: 'timeline'; lead: LeadCard; items: TimelineItem[] }
  /** A reply the member sends (Send | Edit | Ask the boss). hasNumber = a price is inside (highlighted). */
  | {
      type: 'draft';
      lead: LeadCard;
      variants: DraftVariant[];
      why: string;
      attach?: { products?: string[]; priceLine?: string | null; proformaId?: string | null; templateId?: string | null } | null;
      /** The Redis hold (kind 'draft'); null when the draft came from /assist and is sent through the composer. */
      actionId?: string | null;
      /** Set once handled: Send ran the hold, or the member sent an edited text instead. */
      resolved?: 'confirmed' | 'cancelled' | 'failed' | 'edited' | null;
      providerInstanceId?: string | null;
      hasNumber: boolean;
      cacheKey: string;
      sources: SourceChip[];
    }
  /** Ops stock lookup (only when ops stock is on). */
  | { type: 'stock'; items: StockItem[]; query: string }
  /** Persisted thinking steps of a turn. */
  | { type: 'steps'; steps: AssistantStep[]; tookMs: number }
  /** Weekly coaching digest; private to the member (opt-in share). */
  | { type: 'coaching'; period: string; lines: string[]; private: true }
  /* ----- Instructions v2 (addendum A5) ----- */
  | {
      type: 'directiveRestate';
      directiveId: string;
      text: string;
      plan: string[];
      asks: string[];
      answers: string[];
      by: 'model' | 'rule';
      confirmed: boolean;
      editable: boolean;
      /** Held lead move: "N leads move to {name} at {runAt}" with Move now / Cancel. */
      pendingAssign?: { name: string; count: number; runAt: string } | null;
    }
  | {
      type: 'directiveReport';
      directiveId: string;
      title: string;
      lines: string[];
      perMember: Array<{ userId: string; name: string; touched: number; total: number; done: boolean }>;
      done: boolean;
      /** true = the evening digest across instructions. */
      digest: boolean;
    };

export type AssistantBlockType = AssistantBlock['type'];

/** Every block type the server may send today (clients hide / mute unknown ones, rule 10). */
export const ASSISTANT_BLOCK_TYPES: readonly AssistantBlockType[] = [
  'directive',
  'leads',
  'lead',
  'tasks',
  'call',
  'products',
  'camera',
  'form',
  'confirm',
  'done',
  'open',
  'chips',
  'edition',
  'plan',
  'pulse',
  'recap',
  'team',
  'autopilot',
  'dossier',
  'handoff',
  'next',
  'coach',
  'objection',
  'pricing',
  'quote',
  'prep',
  'summary',
  'template',
  'timeline',
  'draft',
  'stock',
  'steps',
  'coaching',
  'directiveRestate',
  'directiveReport',
];

/**
 * Empty / partial-state rules per block (CONTRACT §4 table). `hidden` = the client does not render
 * the block at all; `line` = the i18n key of the one-line empty state (backend `assistant.*`).
 * `emptyStateOf()` in assistant-contract.util.ts applies these to a block.
 */
export const BLOCK_EMPTY_STATE_RULES = {
  coach: 'hidden when the last customer message has no text (photo, untranscribed voice note)',
  template: 'hidden on a non-template instance or while the window is open',
  pricing: 'no rows → "No products on this lead" + Pick products; verdict no_data → "No rate on record" + Ask boss',
  prep: 'empty sections collapse; zero facts → goal + questions only',
  timeline: '0 items → "Nothing yet"',
  summary: 'suppressed under 20 s or without a transcript → outcome chips only',
  handoff: "briefState 'rule' → reason + last customer message + Reply (assistant.handoff.ruleOnly)",
  next: 'nothing due → primary.kind wait ("Nothing urgent — nurture")',
  stock: '0 items → "Not in stock" line',
  draft: 'hasNumber → the number is highlighted in the editor',
  autopilot: 'quote candidates hidden when quoteMode is off; template rows default unticked with a cost note',
} as const satisfies Partial<Record<AssistantBlockType, string>>;

/** One prepared piece of work in an Autopilot plan. */
export type AutopilotKind = 'reply' | 'followup_message' | 'call' | 'reminder' | 'template' | 'send_products' | 'quote' | 'reengage';
export type AutopilotItem = {
  id: string;
  kind: AutopilotKind;
  leadId: string;
  leadName: string;
  conversationId?: string | null;
  title: string;
  /** The drafted WhatsApp text (reply / followup_message / reengage); the member may edit it. Never holds a price number. */
  preview?: string;
  why: string;
  /** Template rows default to false (paid) and carry `costNote`. */
  selected: boolean;
  costNote?: string | null;
  templateId?: string | null;
  productIds?: string[];
  /** Set once run (done) or tried and failed. */
  status?: 'done' | 'failed' | null;
};
export type AutopilotPlan = { planId: string; summary: string; items: AutopilotItem[] };

export type TeamRow = {
  userId: string;
  name: string;
  calls: number;
  tasksDone: number;
  /** Open tasks past due right now. */
  overdue: number;
};

export type PlanItem = {
  /** HH:mm in org time; null = any time today. */
  time?: string | null;
  title: string;
  kind: 'task' | 'followup' | 'visit' | 'directive' | 'reply';
  leadId?: string | null;
  leadName?: string | null;
  taskId?: string | null;
  conversationId?: string | null;
  overdue?: boolean;
};

export type AssistantMessageMeta = {
  /** The AI operation that produced it (e.g. staff_assistant_chat); absent for rule-only replies. */
  op?: string;
  /** false = rule cards only, the model was not called (over cap, timeout, Redis down…). */
  llm: boolean;
  /** Degrade note shown muted under the reply ("AI is busy — showing rule cards"). */
  note?: string | null;
};

export type AssistantMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  blocks: AssistantBlock[];
  createdAt: string;
  imageUrl?: string | null;
  /** 'edition' = the day's Morning Edition written by the server. */
  kind?: 'edition' | null;
  /** Org-local date of the message (YYYY-MM-DD), for day dividers. */
  day?: string;
  /** Thinking steps of the turn (persisted so a reopened thread shows them collapsed). */
  steps?: AssistantStep[];
  meta?: AssistantMessageMeta;
  /** Telemetry id when the message is a proactive suggestion (POST /assistant/events {type:'suggestion'}). */
  suggestionId?: string | null;
};

export type Briefing = {
  userName: string;
  language: AssistantLanguage;
  canDirect: boolean;
  directives: Array<{
    id: string;
    text: string;
    fromName: string;
    createdAt: string;
    leads: LeadCard[];
    seen: boolean;
    voiceUrl?: string | null;
    voiceSeconds?: number | null;
    progress?: { done: number; total: number } | null;
    kind?: 'instruction' | 'question';
    priorityLevel?: DirectivePriorityLevel;
    schedule?: DirectiveSchedule;
  }>;
  counts: { tasksToday: number; overdue: number; directiveLeads: number; unreadChats: number };
  tasks: TaskCard[];
  chips: string[];
  /** Business heartbeat (owner/admin: whole org; others: their own numbers). No LLM. */
  pulse?: Pulse;
  /** After 18:00 org time: done vs pending today and tomorrow's top 3. */
  recap?: { done: number; pending: number; tomorrow: TaskCard[] };
};

/** CONTRACT §8: today vs the 7-day average, rule-made insights, who is behind. */
export type Pulse = {
  headline: string;
  metrics: Array<{ key: string; label: string; today: number; avg7: number }>;
  insights: string[];
  /** Owner/admin only (empty for members). */
  behind: Array<{ userId: string; name: string; overdue: number; hotWaiting: number }>;
  /** When the numbers were counted (an edition keeps its morning copy). */
  asOf?: string;
};

/** GET /assistant/today-line: the Tasks strip ("First: Sharma ji (quote waiting 2 d) · Verma · +1"). */
export type TodayLine = {
  line: string;
  items: Array<{ leadId: string; displayName: string; reason: string; signal?: Signal | null }>;
  directive?: { id: string; text: string } | null;
};

/* ---------- Instructions (directives) v1 + v2 ---------- */

export type DirectiveAudience = {
  all?: boolean;
  userIds?: string[];
  teamIds?: string[];
  roles?: string[];
};

export type DirectivePriorityLevel = 'normal' | 'high' | 'urgent';
/** `priority` int keeps working: normal=0, high=50, urgent=100 (both written). */
export const DIRECTIVE_PRIORITY_INT: Record<DirectivePriorityLevel, number> = { normal: 0, high: 50, urgent: 100 };

export type DirectiveSchedule = 'once' | 'daily' | 'until_done';
/** Stored status values; `expired` is computed from expiresAt, never stored. */
export type DirectiveStatus = 'active' | 'paused' | 'snoozed' | 'done' | 'archived';
export type DirectiveStatusView = DirectiveStatus | 'expired';

/** `audience` stays the reach source of truth; scope says how it was picked. */
export type DirectiveScope = {
  kind: 'members' | 'team' | 'member' | 'leads' | 'segment';
  /** segment = a saved lead filter preset (own + shared), re-resolved once per org day (cap 200). */
  segmentPresetId?: string | null;
  resolvedAt?: string | null;
};

export type DirectiveRestatement = {
  text: string;
  plan: string[];
  asks: string[];
  answers: string[];
  model: string | null;
  at: string;
  by: 'model' | 'rule';
};

export type DirectiveReport = {
  at: string;
  day?: string | null;
  lines: string[];
  perMember: Array<{ userId: string; name: string; touched: number; total: number; calls: number; messages: number; stageMoves: number; done: boolean }>;
};

export type DirectivePendingAssign = { userId: string; leadIds: string[]; runAt: string; name?: string } | null;

export type DirectiveEventKind =
  | 'created'
  | 'restated'
  | 'confirmed'
  | 'edited'
  | 'ask_answered'
  | 'seen'
  | 'progress'
  | 'done'
  | 'snoozed'
  | 'paused'
  | 'resumed'
  | 'expired'
  | 'occurrence'
  | 'report'
  | 'digest'
  | 'note'
  | 'assign_pending'
  | 'assign_run'
  | 'assign_cancelled'
  | 'reassigned';

export type DirectiveEventActor = 'copilot' | 'member' | 'owner' | 'manager' | 'system';

export type DirectiveEvent = {
  id: string;
  directiveId: string;
  userId?: string | null;
  kind: DirectiveEventKind;
  actor: DirectiveEventActor;
  byUserId?: string | null;
  byName?: string | null;
  note: string;
  data: Record<string, unknown>;
  createdAt: string;
};

export type DirectiveInput = {
  text: string;
  audience: DirectiveAudience;
  leadIds?: string[];
  priority?: number;
  expiresAt?: string | null;
  /** Storage key from POST /assistant/directives/voice (the owner's voice note). */
  voiceKey?: string | null;
  voiceSeconds?: number | null;
  /** With exactly one person in the audience: also assign the leads to them (held 5 min, addendum owner decision 12). */
  assignLeads?: boolean;
  /* v2 */
  priorityLevel?: DirectivePriorityLevel;
  scope?: DirectiveScope | null;
  schedule?: DirectiveSchedule;
  /** HH:mm org time, daily only; default startHour:00. */
  scheduleTime?: string | null;
  /** ISO weekdays 1..7; default all. */
  scheduleDays?: number[] | null;
};

export type DirectiveAdmin = DirectiveInput & {
  id: string;
  status: DirectiveStatus;
  createdAt: string;
  createdByName: string;
  createdBy?: string;
  reach: number;
  reads: Array<{ userId: string; name: string; seenAt?: string | null; doneAt?: string | null }>;
  /** Names of the first few leads (cards show 5 and "+n more"). */
  leads?: Array<{ id: string; name: string }>;
  /** Short-lived link to the owner's voice note. */
  voiceUrl?: string | null;
  /** Leads worked on since the instruction / all its leads. */
  progress?: { done: number; total: number } | null;
  /** Leads moved to the one person when created with assignLeads. */
  assigned?: number;
  /* v2 */
  /** Computed for the viewer: expired instructions keep status 'active' in the row. */
  statusView?: DirectiveStatusView;
  /** Only the giver edits; managers of the audience see it read-only. */
  editable?: boolean;
  snoozedUntil?: string | null;
  doneAt?: string | null;
  pausedAt?: string | null;
  lastOccurrenceDay?: string | null;
  restatement?: DirectiveRestatement | null;
  confirmedAt?: string | null;
  pendingAssign?: DirectivePendingAssign;
  report?: DirectiveReport | null;
  /** Per-member progress from the directive tick (addendum A1). */
  perMember?: Array<{ userId: string; name: string; seenAt?: string | null; doneAt?: string | null; touched: number; total: number; calls: number; messages: number; stageMoves: number; done: boolean; lastNote?: string | null }>;
  /** = createdByName; the "From {name}" pill for managers reading an owner-given row. */
  fromName?: string;
  lastReportAt?: string | null;
};

/* ---------- Chat request / events / streaming ---------- */

/** What is on the member's screen when they send a turn (CONTRACT §4 context contract). */
export type ChatContext = {
  leadId?: string;
  conversationId?: string;
  taskId?: string;
  directiveId?: string;
  /** Default 'agent'. Focus is kept per surface. */
  surface?: AssistantSurface;
  /** Composer chip intent: reply | objection | coach | overview | next_step | price | products | call_prep | follow_up | template | timeline | stock */
  intent?: string;
  /** The customer message the member acted on (bubble menu). */
  messageId?: string;
  /** Selected text inside that message. */
  selection?: string;
  /** What the member already typed in the composer. */
  currentDraft?: string;
  /** The inbox's selected WhatsApp number; every send honours it. */
  providerInstanceId?: string;
  /** Idempotency key for the turn (GET /assistant/turns/:clientTurnId replays the result). */
  clientTurnId?: string;
};

export type ChatRequest = {
  text: string;
  image?: { base64: string; mimeType: string };
  context?: ChatContext;
  voice?: boolean;
};

/** One live thinking step (POST /assistant/chat/stream, `event: step`). Same id = same step, updated. */
export type AssistantStep = {
  id: string;
  /** Tool name, or "think" for an LLM round. */
  tool: string;
  /** Human line in the member's language, e.g. "Searching leads…". */
  label: string;
  status: 'running' | 'done' | 'failed';
  /** Short result line, e.g. "2 found". */
  detail?: string;
};

/**
 * SSE frames of POST /assistant/chat/stream and /assistant/assist/stream (CONTRACT §3).
 * `text` deltas come only from a streaming provider and only after the model's final round
 * (buffered per response, dropped when the response ends in tool_use); a whole-message reply
 * arrives as one `message` frame and the client never paces it.
 */
export type AssistantStreamFrame =
  | { event: 'step'; data: AssistantStep }
  | { event: 'status'; data: { text: string } }
  | { event: 'text'; data: { delta: string } }
  | { event: 'blocks'; data: { blocks: AssistantBlock[] } }
  | { event: 'message'; data: { messages: AssistantMessage[] } }
  | { event: 'error'; data: { message: string; code?: string } };

export const ASSISTANT_EVENT_TYPES = [
  'call_ended',
  'products_sent',
  'form_submitted',
  'message_sent',
  /** Returns the rule `prep` block synchronously (dial strip). */
  'call_starting',
  /** First panel load trigger only. */
  'chat_opened',
  'panel_opened',
  /** Telemetry: {suggestionId, result}. */
  'suggestion',
  'quote_sent',
  'lead_assigned',
  'visit_done',
  'powerhour_done',
] as const;
export type AssistantEventType = (typeof ASSISTANT_EVENT_TYPES)[number];

/* ---------- Agent Watch (CONTRACT §7) ---------- */

export const WATCH_KINDS = [
  'directive',
  'task_due',
  'task_overdue',
  'hot_reply',
  'followup_due',
  'ai_down',
  'handoff',
  'customer_wrote',
  'promise_due',
  'quote_waiting',
  'going_cold',
  'call_summary_ready',
  'visit_tomorrow',
  'buying_signal',
  'budget_warning',
  'watch_stalled',
  'edition_missing',
] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];
export type WatchUrgency = 'info' | 'important' | 'urgent' | 'critical';

/** Generic icon per kind; clients map it to their icon set and fall back to `info` ("Attention"). */
export type WatchIconHint = 'alarm' | 'reply' | 'handoff' | 'promise' | 'quote' | 'cold' | 'budget' | 'info';

/** Alerts persist until acted / dismissed; suggestions are silent and auto-dismiss (rule 7). */
export type WatchTier = 'alert' | 'suggestion';

export type WatchItem = {
  /** Stable per thing, e.g. "task_overdue:<taskId>" (dedup + snooze key). */
  key: string;
  kind: WatchKind;
  urgency: WatchUrgency;
  title: string;
  detail?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  directiveId?: string | null;
  /** For the agent's live lines ("Rahul just replied: …"). */
  leadName?: string | null;
  taskTitle?: string | null;
  dueAt?: string | null;
  /** When it started to matter (directive sent, customer replied, task fell due). */
  since?: string | null;
  /**
   * Server-rendered kind label in the member's language and a generic icon hint; the server sets
   * both on every item (`watchKindMeta()`), clients prefer them and fall back to "Attention" + info.
   */
  kindLabel?: string;
  iconHint?: WatchIconHint;
  /** Telemetry id for POST /assistant/events {type:'suggestion'}. */
  suggestionId?: string | null;
};

export type CoachPrecompute = 'off' | 'signals_while_open' | 'every_open_chat';
export type QuoteMode = 'off' | 'draft' | 'draft_and_send';

/** Nudge kinds a member / org can switch per kind (CONTRACT §7 settings). */
export type NudgeKind = 'handoff' | 'promise_due' | 'quote_waiting' | 'going_cold' | 'buying_signal' | 'visit_tomorrow';

/**
 * organizations.settings.assistantWatch — the ONE org settings object for the AI Agent
 * ("AI Agent settings"). Fields after `notifyManagers` are optional in the type so older
 * rows resolve; `resolveWatchSettings()` fills the defaults noted on each field.
 */
export type WatchSettings = {
  enabled: boolean;
  /** Working hours in the org timezone, 0–23 (end exclusive). */
  startHour: number;
  endHour: number;
  /** A customer reply nobody answered for this long is a "hot reply". */
  hotReplyMinutes: number;
  /** Urgent and still open this long → the member's lead / owner / admins hear about it. */
  escalateAfterMinutes: number;
  notifyManagers: boolean;
  /** Org-wide daily AI spend cap of the members' AI Agent, USD (0 = no LLM work). */
  assistantDailyUsd: number;
  /** Daily AI spend cap per member for the AI Agent, USD. */
  memberDailyBudgetUsd: number;

  /** 1–5, default 3: rendered interjections / pushes per member per day (only critical bypasses). */
  dailyInterjections?: number;
  /** default signals_while_open */
  coachPrecompute?: CoachPrecompute;
  /** default true */
  callSummary?: boolean;
  /** default draft_and_send (preview before confirm) */
  quoteMode?: QuoteMode;
  /** default { enabled: true, hour: startHour - 2 } (org time) */
  nightlyPrep?: { enabled: boolean; hour: number };
  /** default false: `remember {leadId}` also writes an "Agent note: " lead note. */
  leadMemoryWrites?: boolean;
  /** Per-kind switches, default all true. */
  nudges?: Partial<Record<NudgeKind, boolean>>;
  /** = hotReplyMinutes unless set. */
  handoffUrgentAfterMin?: number;
  /* addendum C */
  /** default true: agents may edit / delete / pin their own memories and rules. */
  memberMemoryEdit?: boolean;
  /** default true: evening digest + immediate completion report for instructions. */
  directiveReports?: boolean;
  /** default true: model restatement of an instruction; false = rule-only, zero LLM. */
  directiveRestate?: boolean;
  /** default true: segment-scoped instructions re-resolve once per org day. */
  segmentRefresh?: boolean;
  /** default true: owner / manager read the text of a member's memories (never chat excerpts). */
  ownerSeesMemberMemory?: boolean;
  /** ≤10 × 240 chars, ordered, replace semantics: "Rules from {org name}" in every member's prompt tail. */
  copilotRules?: string[];
};

/** organizations.settings.assistantWatchMeta — provenance per field ("Set by {name} · {ago}"). Not a setting. */
export type WatchSettingsMeta = Partial<Record<keyof WatchSettings, { byUserId: string; at: string }>>;

/* ---------- Suggestions telemetry (table assistant_suggestions) ---------- */

export type SuggestionKind = WatchKind | 'draft' | 'coach' | 'next' | 'template' | 'quote' | 'prep' | 'summary' | 'autopilot' | 'today_line';
export type SuggestionResult = 'shown' | 'acted' | 'edited' | 'dismissed' | 'snoozed' | 'fewer' | 'expired';

/* ---------- Power Hour (table assistant_power_hours) ---------- */

export type PowerHourStatus = 'running' | 'done' | 'abandoned';
export type PowerHourSession = {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  plannedMinutes: number;
  status: PowerHourStatus;
  /** Lead ids in order; the client walks them with the cheap endpoints. */
  leadIds: string[];
  calls: number;
  outcomes: Partial<Record<CallOutcome, number>>;
  streak: number;
};

/* ---------- Brain page (addendum B) ---------- */

export type BrainTeamRow = {
  userId: string;
  name: string;
  agentOn: boolean;
  memories: number;
  rules: number;
  schedulesOn: number;
  schedulesTotal: number;
  actions7d: number;
  /** 0–100 of the member's daily budget today. */
  budgetPct: number;
  lastTurnAt?: string | null;
};

export type MemoryKind = 'rule' | 'preference' | 'customer' | 'promise' | 'habit' | 'other';
export type MemorySource = 'member_said' | 'copilot_inferred' | 'owner_added' | 'manager_added' | 'fold';

export type MemoryItem = {
  id: string;
  /** ≤240 chars, scrubbed of phone numbers / e-mails on write. Masked text when `masked`. */
  text: string;
  kind: MemoryKind;
  source: MemorySource;
  /** `excerpt` is present for the member themself only. */
  sourceRef: { messageId?: string | null; leadId?: string | null; leadName?: string | null; directiveId?: string | null; excerpt?: string | null };
  confidence: number;
  pinned: boolean;
  usedCount: number;
  lastUsedAt?: string | null;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
  /** "Why do you remember this" line, server-rendered in the viewer's language. */
  why?: string | null;
  /** Text hidden by ownerSeesMemberMemory=false (delete still allowed). */
  masked?: boolean;
};

export type BrainMemory = {
  summary?: { text: string; updatedAt: string } | null;
  rules: MemoryItem[];
  items: MemoryItem[];
  customers: Array<{ leadId: string; displayName: string; visible: boolean; items: MemoryItem[] }>;
  canEdit: boolean;
  masked: boolean;
};

export type ScheduleGroup = 'daily' | 'nudges' | 'assist' | 'quiet';
export type ScheduleEditableBy = 'owner' | 'manager' | 'member' | 'none';

export type ScheduleRow = {
  /** edition | wrapup | watch | nudge.<kind> | interjections | autopilot | nightlyPrep | powerHour | coachPrecompute | callSummary | memoryFold | quietHours | budget | sounds | motion | voice */
  key: string;
  /** Server i18n ("AI Watch", never "Agent"). */
  label: string;
  group: ScheduleGroup;
  scope: 'org' | 'member' | 'both';
  /** Org switch. */
  on: boolean;
  /** Member override (appConfig.aiAgentSchedules / quiet map). */
  override?: { on: boolean; until?: string | null; setBy?: { name: string; at: string } | null } | null;
  /** org on AND override.on !== false AND not quiet. */
  effective: boolean;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  detail?: string | null;
  setBy?: { name: string; at: string } | null;
  /** Computed for the viewer. */
  editableBy: ScheduleEditableBy;
};

export type HistoryKind =
  | 'message_sent'
  | 'task_done'
  | 'followup_created'
  | 'call_logged'
  | 'lead_updated'
  | 'note_added'
  | 'template_sent'
  | 'proforma'
  | 'products_sent'
  | 'confirm'
  | 'draft'
  | 'autopilot'
  | 'quote'
  | 'directive'
  | 'suggestion'
  | 'memory_added'
  | 'memory_edited'
  | 'memory_deleted'
  | 'memory_restored'
  | 'memory_evicted'
  | 'setting_changed'
  | 'schedule_toggled'
  | 'undo'
  | 'other';

export type HistoryOutcome = 'done' | 'proposed' | 'declined' | 'failed' | 'undone' | 'sent';

export type HistoryItem = {
  /** "<source>:<rowId>" */
  id: string;
  at: string;
  kind: HistoryKind;
  title: string;
  detail?: string | null;
  leadId?: string | null;
  leadName?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  outcome: HistoryOutcome;
  /** 24 h window; `reason` explains an `able:false` (server i18n). */
  undo?: { able: boolean; reason?: string | null; ref: { kind: string; id: string } } | null;
  /** Org-level setting rows show on every member's History under "Org setting". */
  orgLevel?: boolean;
  sources: SourceChip[];
};

export type BrainEventKind =
  | 'memory_added'
  | 'memory_edited'
  | 'memory_deleted'
  | 'memory_restored'
  | 'memory_evicted'
  | 'setting_changed'
  | 'schedule_toggled'
  | 'undo';

/** GET /assistant/brain/:userId/health. Agents see `pct` only (USD fields absent). */
export type MemberHealth = {
  budget: { usedUsd?: number | null; capUsd?: number | null; pct: number; orgPct: number };
  model: { provider: string; model: string; route: 'saved' | 'shim'; effort?: string | null };
  turnsToday: number;
  lastTurnAt?: string | null;
  failures24h: number;
  failures7d: number;
  timeouts24h: number;
  avgMs24h: number;
  memory: { items: number; rules: number; pinned: number; summaryChars: number };
  watch: { lastTickAt?: string | null; openItems: number };
  push: { tokenPresent: boolean };
  agentOn: boolean;
};
