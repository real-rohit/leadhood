/**
 * AI Agent (staff assistant) API. Types are a copy of
 * backend/src/modules/assistant/assistant.types.ts (docs/ai-agent/CONTRACT.md) — keep in step.
 */
import api from '@/utils/api';

export type AssistantLanguage = 'english' | 'hinglish' | 'hindi';

/** Rule-made signals from the last customer messages + lead state (CONTRACT §13). */
export type Signal =
  | 'price_ask'
  | 'objection'
  | 'competitor'
  | 'buying_signal'
  | 'visit_ask'
  | 'sample_ask'
  | 'stock_ask'
  | 'silent_3d'
  | 'quote_waiting'
  | 'promise_open';

export type LeadAiStatus = 'active' | 'paused_by_system' | 'paused_by_human';

/** Where a suggestion comes from; `state` tells the chip how to render (CONTRACT §4). */
export type SourceChip = {
  type: 'message' | 'task' | 'quote' | 'call' | 'note' | 'rule' | 'directive';
  id?: string;
  at?: string;
  excerpt?: string;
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

export type NextAction = {
  id: string;
  kind: NextActionKind;
  label: string;
  why: string;
  sources: SourceChip[];
  due?: string | null;
  run?: { tool: string; args: Record<string, unknown> };
  open?: { target: 'chat' | 'lead' | 'task' | 'proforma'; id: string };
};

export type LeadCard = {
  id: string;
  /** Raw name; may be empty. Never print it — use `displayName`. */
  name: string;
  /** Server-built: name → WhatsApp push name → formatted phone → "New lead". */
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
  /** On an instruction's lead list: someone already worked on it since the instruction (call, stage move, note, message). */
  done?: boolean;
  /** Rule-made tag (no AI): hot = replied in the last day / engaged; risk = unanswered or follow-up missed; cold = quiet 14+ days. */
  health?: 'hot' | 'risk' | 'cold';
  healthWhy?: 'replied' | 'engaged' | 'unanswered' | 'followup_missed' | 'quiet';
  /** Reply suggestions only when `aiStatus !== 'active'` and `aiAutoResumeAt` is null. */
  aiStatus?: LeadAiStatus | null;
  aiAutoResumeAt?: string | null;
  handoffReason?: string | null;
  openQuote?: { id: string; number?: string | null; total?: number | null; currency?: string | null; sentAt?: string | null } | null;
  promiseOpen?: { text: string; dueAt?: string | null } | null;
  signals?: Signal[];
  lastCallAt?: string | null;
  openTasks?: number;
};

/** The one display name for a lead when a card is built on the client (server cards already carry it). */
export function leadDisplayName(lead: { name?: string | null; displayName?: string | null; phone?: string | null }, fallback = 'New lead'): string {
  return (lead.displayName || lead.name || lead.phone || fallback).trim() || fallback;
}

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
  progress?: DirectiveProgress | null;
  /** 'question' = a member asked you (Approve / Decline / Reply). Missing = instruction. */
  kind?: DirectiveKind;
  priorityLevel?: DirectivePriorityLevel;
  schedule?: DirectiveSchedule;
};

export type DirectivePriorityLevel = 'normal' | 'high' | 'urgent';
export type DirectiveSchedule = 'once' | 'daily' | 'until_done';
/** Stored status values; 'expired' is computed from expiresAt. */
export type DirectiveStatus = 'active' | 'paused' | 'snoozed' | 'done' | 'archived';
export type DirectiveStatusView = DirectiveStatus | 'expired';
export type DirectiveScope = { kind: 'members' | 'team' | 'member' | 'leads' | 'segment'; segmentPresetId?: string | null; resolvedAt?: string | null };
export type DirectiveRestatement = { text: string; plan: string[]; asks: string[]; answers: string[]; model: string | null; at: string; by: 'model' | 'rule' };
export type DirectiveReportMember = { userId: string; name: string; touched: number; total: number; calls: number; messages: number; stageMoves: number; done: boolean };
export type DirectiveReport = { at: string; day?: string | null; lines: string[]; perMember: DirectiveReportMember[] };
export type DirectivePendingAssign = { userId: string; leadIds: string[]; runAt: string; name?: string } | null;
export type DirectivePerMember = DirectiveReportMember & { seenAt?: string | null; doneAt?: string | null; lastNote?: string | null };
export type DirectiveListFilter = { status?: DirectiveStatusView | 'all'; memberId?: string; scope?: string; q?: string };
export type DirectiveEventKind =
  | 'created' | 'restated' | 'confirmed' | 'edited' | 'ask_answered' | 'seen' | 'progress' | 'done' | 'snoozed' | 'paused'
  | 'resumed' | 'expired' | 'occurrence' | 'report' | 'digest' | 'note' | 'assign_pending' | 'assign_run' | 'assign_cancelled' | 'reassigned';
export type DirectiveEvent = {
  id: string;
  directiveId: string;
  userId?: string | null;
  kind: DirectiveEventKind;
  actor: 'copilot' | 'member' | 'owner' | 'manager' | 'system';
  byUserId?: string | null;
  byName?: string | null;
  note: string;
  data: Record<string, unknown>;
  createdAt: string;
};

export type DirectiveKind = 'instruction' | 'question';
export type QuestionVerdict = 'approve' | 'decline';
export type QuestionAnswer = { verdict?: QuestionVerdict; text?: string };

/** Instruction progress: leads worked on since it was given / all its leads. */
export type DirectiveProgress = { done: number; total: number };

export type AssistantBlock =
  | { type: 'directive'; directive: DirectiveSummary }
  | { type: 'leads'; title: string; leads: LeadCard[]; queue?: boolean }
  | { type: 'lead'; lead: LeadCard; index?: number; total?: number; brief?: string }
  | { type: 'tasks'; title: string; tasks: TaskCard[] }
  /** Pre-call card: brief = rule-made lines (last customer message, products, last call…). */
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
  | { type: 'open'; target: 'chat' | 'lead' | 'task' | 'form'; id: string; label: string }
  | { type: 'chips'; items: string[] }
  /** Agent-led onboarding: connect WhatsApp in the chat (QR / pairing code, or the DoubleTick form). */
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
  /* ----- Companion blocks (CONTRACT §4 / §13) ----- */
  | { type: 'dossier'; lead: LeadCard; pack: LeadPack }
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
  | {
      type: 'next';
      lead: LeadCard;
      primary: NextAction;
      alternatives: NextAction[];
      botAnswersAt?: string | null;
      similar?: SimilarLead[];
      chips: string[];
      cached?: boolean;
    }
  | { type: 'coach'; lead: LeadCard; intent: string; say: CoachLine[]; avoid?: string[]; sources: SourceChip[]; sendable: true }
  | {
      type: 'objection';
      lead?: LeadCard | null;
      said: string;
      playbook?: { id: string; name: string; steps: string[] } | null;
      say: string[];
      battlecard?: { id: string; name: string; points: string[] } | null;
    }
  | {
      type: 'pricing';
      lead: LeadCard;
      rows: PricingRow[];
      authority: PricingAuthority | null;
      configured: boolean;
      verdict: PricingVerdict;
      authorityNote?: string | null;
      note?: string | null;
    }
  | {
      type: 'quote';
      lead: LeadCard;
      draft: QuoteDraft;
      preview: { html?: string | null; imageUrl?: string | null; pdfUrl?: string | null } | null;
      verdict: 'ok' | 'needs_approval';
      actionId?: string | null;
      resolved?: 'confirmed' | 'cancelled' | 'failed' | 'partial' | null;
      proformaId?: string | null;
      pdfUrl?: string | null;
      failedStep?: 'generate' | 'send' | null;
    }
  | {
      type: 'prep';
      lead: LeadCard;
      goal: string;
      facts: string[];
      promise?: { text: string; dueAt?: string | null } | null;
      quote?: OpenQuote | null;
      objections: string[];
      questions: string[];
      priceBand?: string | null;
      bestWindow?: string | null;
      talkingPoints?: string[];
      nonTrivial: boolean;
      sources: SourceChip[];
    }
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
      coachLine?: string | null;
      sources: SourceChip[];
    }
  | { type: 'template'; lead: LeadCard; options: TemplateOption[]; windowClosed: boolean; preselectedId?: string | null; costNote?: string | null }
  | { type: 'timeline'; lead: LeadCard; items: TimelineItem[] }
  | {
      type: 'draft';
      lead: LeadCard;
      variants: DraftVariant[];
      why: string;
      attach?: { products?: string[]; priceLine?: string | null; proformaId?: string | null; templateId?: string | null } | null;
      actionId?: string | null;
      /** Set once handled: Send ran the hold, or the member sent an edited text instead. */
      resolved?: 'confirmed' | 'cancelled' | 'failed' | 'edited' | null;
      providerInstanceId?: string | null;
      hasNumber: boolean;
      cacheKey: string;
      sources: SourceChip[];
    }
  | { type: 'stock'; items: StockItem[]; query: string }
  | { type: 'steps'; steps: AssistantStep[]; tookMs: number }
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
      pendingAssign?: { name: string; count: number; runAt: string } | null;
    }
  | {
      type: 'directiveReport';
      directiveId: string;
      title: string;
      lines: string[];
      perMember: Array<{ userId: string; name: string; touched: number; total: number; done: boolean }>;
      done: boolean;
      digest: boolean;
    };

/** The 7 call outcomes — one list for CallAssist, the post-call sheet and the summary block. */
export const CALL_OUTCOMES = ['talked', 'interested', 'call_back', 'no_answer', 'busy', 'not_interested', 'wrong_number'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export type AssistantSurface = 'agent' | 'inbox' | 'lead' | 'task' | 'call' | 'powerhour';

export type OpenQuote = { id: string; number?: string | null; total?: number | null; currency?: string | null; sentAt?: string | null };
export type SimilarLead = {
  leadId: string;
  displayName: string;
  outcome: 'won' | 'lost';
  stagePath: string[];
  daysToWin: number | null;
  lastOutboundKind: 'call' | 'visit' | 'quote' | 'message' | null;
};
export type CoachLine = { text: string; lang: AssistantLanguage | 'other'; why: string };
export type PricingAuthority = { maxDiscountPercent?: number | null; autoApprovalDiscountPercent?: number | null; approvalRequiredAmount?: number | null };
export type PricingVerdict = 'ok' | 'needs_approval' | 'below_floor' | 'no_data';
export type ObservedRate = { min: number; max: number; count: number; lastAt: string; source: 'proforma' | 'message' };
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
  observed?: ObservedRate | null;
};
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
export type TemplateOption = { id: string; name: string; language?: string | null; preview: string; costNote?: string | null };
export type SummaryNeedsConfirm = { stageName?: string | null; followUp?: { dueAt: string; subject: string } | null } | null;
export type StockItem = { lot: string; block?: string | null; thickness?: string | null; sqft: number; location?: string | null };

/** The lead context pack (CONTRACT §13) as the `dossier` block carries it. */
export type LeadPack = {
  card: LeadCard;
  handoff: {
    at: string;
    reason: string;
    category?: string | null;
    diagnosis?: string | null;
    handedBy: 'bot' | 'owner' | 'routing' | 'manual';
    taskId?: string | null;
    brief?: { customerSaid: string; agentShould: string; suggestedReply?: string | null } | null;
  } | null;
  memory: { summary: string; internal: string; facts: string[] };
  wants: { products: string[]; productInterest?: string | null; qtyText?: string | null; budgetText?: string | null; city?: string | null; timeline?: string | null };
  openTasks: Array<{ id: string; title: string; dueAt?: string | null; overdue: boolean; kind?: 'promise' | 'task' | 'visit'; brief?: string | null }>;
  followups: Array<{ id: string; dueAt: string; subject?: string | null }>;
  quotes: Array<OpenQuote & { status: string; pdfUrl?: string | null; items?: Array<{ name: string; qty?: number | null; unit?: string | null; rate?: number | null }> }>;
  commitments: Array<{ by: 'us' | 'customer'; text: string; at: string; dueAt?: string | null; source: 'chat' | 'call' | 'note' }>;
  calls: Array<{ id: string; at: string; byName?: string | null; seconds?: number | null; outcome?: string | null; summary?: string | null; transcriptExcerpt?: string | null; noteId?: string | null }>;
  notes: Array<{ at: string; byName?: string | null; text: string }>;
  lastMessages: Array<{ id: string; from: 'customer' | 'us' | 'bot'; at: string; text: string; kind: 'text' | 'voice' | 'photo' | 'doc' }>;
  pricing: {
    listed: Array<{ productId: string; name: string; unit?: string | null; listPrice?: number | null; currency?: string | null }>;
    rules: Array<{ name: string; text: string }>;
    authority: PricingAuthority | null;
    observed: Array<ObservedRate & { productId?: string | null; name: string; unit?: string | null }>;
  };
  stock?: StockItem[];
  signals: Signal[];
  bestWindow?: string | null;
  language: 'hindi' | 'hinglish' | 'english' | 'other';
  colleagues: string[];
  sources: SourceChip[];
  loadedAt: string;
};

/** GET /assistant/today-line (Tasks strip). */
export type TodayLine = {
  line: string;
  items: Array<{ leadId: string; displayName: string; reason: string; signal?: Signal | null }>;
  directive?: { id: string; text: string } | null;
};

export type AutopilotKind = 'reply' | 'followup_message' | 'call' | 'reminder' | 'template' | 'send_products' | 'quote' | 'reengage';
export type AutopilotItem = {
  id: string;
  kind: AutopilotKind;
  leadId: string;
  leadName: string;
  conversationId?: string | null;
  title: string;
  /** Drafted WhatsApp text (reply / followup_message); editable before approving. */
  preview?: string;
  why: string;
  /** Template rows default to false (paid) and carry `costNote`. */
  selected: boolean;
  costNote?: string | null;
  templateId?: string | null;
  productIds?: string[];
  status?: 'done' | 'failed' | null;
};
export type AutopilotPlan = { planId: string; summary: string; items: AutopilotItem[] };
export type AutopilotRunResult = { ok: boolean; error?: string; result?: { lead?: LeadCard } & Record<string, unknown> };

export type TeamRow = {
  userId: string;
  name: string;
  calls: number;
  tasksDone: number;
  /** Open tasks past due right now. */
  overdue: number;
};

/** One row of today's timeline in the Morning Edition (CONTRACT §9). */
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

export type AssistantBlockType = AssistantBlock['type'];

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
  /** Thinking steps of the turn (shown collapsed on a reopened thread). */
  steps?: AssistantStep[];
  /** llm=false → rule cards only; `note` is the muted degrade line. */
  meta?: { op?: string; llm: boolean; note?: string | null };
  suggestionId?: string | null;
};

export type BriefingDirective = {
  id: string;
  text: string;
  fromName: string;
  createdAt: string;
  leads: LeadCard[];
  seen: boolean;
  voiceUrl?: string | null;
  voiceSeconds?: number | null;
  /** Leads worked on since the instruction was given / all its leads. */
  progress?: DirectiveProgress | null;
  kind?: DirectiveKind;
  priorityLevel?: DirectivePriorityLevel;
  schedule?: DirectiveSchedule;
};

export type Briefing = {
  userName: string;
  language: AssistantLanguage;
  canDirect: boolean;
  directives: BriefingDirective[];
  counts: { tasksToday: number; overdue: number; directiveLeads: number; unreadChats: number };
  tasks: TaskCard[];
  chips: string[];
  /** Business pulse: org-wide for owner/admin, the member's own numbers otherwise. */
  pulse?: BriefingPulse;
  /** Evening recap: today's done / pending and what is lined up for tomorrow. */
  recap?: { done: number; pending: number; tomorrow: TaskCard[] };
};

export type PulseMetric = { key: string; label: string; today: number; avg7: number };

export type BriefingPulse = {
  headline: string;
  metrics: PulseMetric[];
  insights: string[];
  /** Owner/admin only: members who need a push. */
  behind: Array<{ userId: string; name: string; overdue: number; hotWaiting: number }>;
  /** When the server counted these (a Morning Edition keeps its morning copy). */
  asOf?: string;
};

/** Same shape as BriefingPulse (backend name `Pulse`). */
export type Pulse = BriefingPulse;

export type DirectiveAudience = {
  all?: boolean;
  userIds?: string[];
  teamIds?: string[];
  roles?: string[];
};

export type DirectiveInput = {
  text: string;
  audience: DirectiveAudience;
  leadIds?: string[];
  priority?: number;
  expiresAt?: string | null;
  /** Storage key from POST /assistant/directives/voice (the owner's voice note); null removes it. */
  voiceKey?: string | null;
  voiceSeconds?: number | null;
  /** With exactly one person in the audience: also assign the leads to them (held 5 min: Move now / Cancel). */
  assignLeads?: boolean;
  /* v2 */
  priorityLevel?: DirectivePriorityLevel;
  scope?: DirectiveScope | null;
  schedule?: DirectiveSchedule;
  /** HH:mm org time (daily only). */
  scheduleTime?: string | null;
  /** ISO weekdays 1..7 (daily only). */
  scheduleDays?: number[] | null;
};

export type DirectiveRead = {
  userId: string;
  name: string;
  seenAt?: string | null;
  doneAt?: string | null;
};

export type DirectiveAdmin = DirectiveInput & {
  id: string;
  status: DirectiveStatus;
  createdAt: string;
  createdByName: string;
  createdBy?: string;
  reach: number;
  reads: DirectiveRead[];
  /** Leads moved to the one person when created with assignLeads. */
  assigned?: number;
  /** Names of the first few leads (cards show 5 and "+n more"). */
  leads?: Array<{ id: string; name: string }>;
  /** Short-lived link to the owner's voice note. */
  voiceUrl?: string | null;
  /** Leads worked on since the instruction / all its leads. */
  progress?: DirectiveProgress | null;
  /* v2 */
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
  perMember?: DirectivePerMember[];
  /** = createdByName; "From {name}" pill when the viewer cannot edit. */
  fromName?: string;
  lastReportAt?: string | null;
};

export type DirectiveDetail = DirectiveAdmin & { events: DirectiveEvent[] };

/** One live thinking step from POST /assistant/chat/stream (same id = same step, updated). */
export type AssistantStep = {
  id: string;
  tool: string;
  label: string;
  status: 'running' | 'done' | 'failed';
  detail?: string;
};

/** What is on screen when a turn is sent (CONTRACT §4 context contract). */
export type ChatContext = {
  leadId?: string;
  conversationId?: string;
  taskId?: string;
  directiveId?: string;
  /** Default 'agent'. Focus is kept per surface. */
  surface?: AssistantSurface;
  intent?: string;
  messageId?: string;
  selection?: string;
  currentDraft?: string;
  providerInstanceId?: string;
  /** Idempotency key (GET /assistant/turns/:clientTurnId replays the result). */
  clientTurnId?: string;
};

export type ChatRequest = {
  text: string;
  image?: { base64: string; mimeType: string };
  context?: ChatContext;
  voice?: boolean;
};

/** SSE frames of /assistant/chat/stream and /assistant/assist/stream. A whole-message reply (no `text` deltas) is never paced. */
export type AssistantStreamFrame =
  | { event: 'step'; data: AssistantStep }
  | { event: 'status'; data: { text: string } }
  | { event: 'text'; data: { delta: string } }
  | { event: 'blocks'; data: { blocks: AssistantBlock[] } }
  | { event: 'message'; data: { messages: AssistantMessage[] } }
  | { event: 'error'; data: { message: string; code?: string } };

export type AssistantStatus = {
  enabled: boolean;
  canDirect: boolean;
  /** At least one member of the org has the AI Agent on. */
  orgEnabled: boolean;
  language: AssistantLanguage;
  userName: string;
  /** Agent-led onboarding is open (owner/admin of a new business): the screen starts the guided setup. */
  onboarding?: boolean;
};

export type AssistantAudience = {
  members: Array<{ id: string; name: string; role: string; aiAgent: boolean }>;
  teams: Array<{ id: string; name: string; memberIds: string[] }>;
  roles: string[];
  /** true = the viewer is a manager and sees only their own team. */
  managerScope?: boolean;
};

export type AssistantEventType =
  | 'call_ended'
  | 'products_sent'
  | 'form_submitted'
  | 'message_sent'
  | 'call_starting'
  | 'chat_opened'
  | 'panel_opened'
  | 'suggestion'
  | 'quote_sent'
  | 'lead_assigned'
  | 'visit_done'
  | 'powerhour_done';

export type SuggestionResult = 'shown' | 'acted' | 'edited' | 'dismissed' | 'snoozed' | 'fewer' | 'expired';

export type AssistantEvent = {
  type: AssistantEventType;
  leadId?: string;
  conversationId?: string;
  taskId?: string;
  /** Which Focus key the event writes (default 'agent'). */
  surface?: AssistantSurface;
  source?: string;
  suggestionId?: string;
  result?: SuggestionResult;
  proformaId?: string;
  detail?: string | Record<string, unknown>;
  outcome?: CallOutcome;
  note?: string;
};

/* ---------- Agent Watch (CONTRACT §7) ---------- */

export type WatchKind =
  | 'directive'
  | 'task_due'
  | 'task_overdue'
  | 'hot_reply'
  | 'followup_due'
  | 'ai_down'
  | 'handoff'
  | 'customer_wrote'
  | 'promise_due'
  | 'quote_waiting'
  | 'going_cold'
  | 'call_summary_ready'
  | 'visit_tomorrow'
  | 'buying_signal'
  | 'budget_warning'
  | 'watch_stalled'
  | 'edition_missing';
export type WatchUrgency = 'info' | 'important' | 'urgent' | 'critical';
/** Generic icon per kind; unknown → 'info' ("Attention"). */
export type WatchIconHint = 'alarm' | 'reply' | 'handoff' | 'promise' | 'quote' | 'cold' | 'budget' | 'info';

export type WatchItem = {
  key: string;
  /** May be a kind this build does not know: use `kindLabel` / `iconHint` and fall back to "Attention" + info. */
  kind: WatchKind | (string & {});
  urgency: WatchUrgency;
  title: string;
  detail?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  directiveId?: string | null;
  leadName?: string | null;
  taskTitle?: string | null;
  dueAt?: string | null;
  since?: string | null;
  /** Server-rendered label in the member's language. */
  kindLabel?: string;
  iconHint?: WatchIconHint;
  suggestionId?: string | null;
};

/** Alerts persist until acted / dismissed and chime; suggestions are silent and auto-dismiss at 8 s (CONTRACT §14). */
export const WATCH_ALERT_KINDS: ReadonlySet<string> = new Set([
  'directive', 'task_due', 'task_overdue', 'hot_reply', 'followup_due', 'ai_down', 'handoff', 'customer_wrote', 'promise_due', 'budget_warning', 'watch_stalled',
]);
export const watchTier = (kind: string): 'alert' | 'suggestion' => (WATCH_ALERT_KINDS.has(kind) ? 'alert' : 'suggestion');

/**
 * Socket `assistant:nudge` payload. `interject:false` = refresh the strip only (a silent item such
 * as a handoff — its push was the escalation card); `reminder` = owner renotify on an existing item.
 */
export type NudgePayload = { items: WatchItem[]; top: WatchItem; interject?: boolean; reminder?: boolean };

export type SuggestionReportRow = {
  kind: string; shown: number; acted: number; edited: number; dismissed: number; snoozed: number; fewer: number; expired: number;
  actedRate: number; medianReactionSec: number | null;
};
export type SuggestionReport = { days: number; rows: SuggestionReportRow[]; lowValueKinds: string[]; perMember?: Array<{ userId: string; shown: number; acted: number }> };

export type CoachPrecompute = 'off' | 'signals_while_open' | 'every_open_chat';
export type QuoteMode = 'off' | 'draft' | 'draft_and_send';
export type NudgeKind = 'handoff' | 'promise_due' | 'quote_waiting' | 'going_cold' | 'buying_signal' | 'visit_tomorrow';

/** organizations.settings.assistantWatch — the one "AI Agent settings" object (defaults in the comments). */
export type WatchSettings = {
  enabled: boolean;
  startHour: number;
  endHour: number;
  hotReplyMinutes: number;
  escalateAfterMinutes: number;
  notifyManagers: boolean;
  /** Org-wide daily AI spend cap of the AI Agent, USD. */
  assistantDailyUsd: number;
  /** Daily AI spend cap per member for the AI Agent, USD. */
  memberDailyBudgetUsd: number;
  /** 1–5, default 3 */
  dailyInterjections?: number;
  /** default signals_while_open */
  coachPrecompute?: CoachPrecompute;
  /** default true */
  callSummary?: boolean;
  /** default draft_and_send */
  quoteMode?: QuoteMode;
  nightlyPrep?: { enabled: boolean; hour: number };
  /** default false */
  leadMemoryWrites?: boolean;
  nudges?: Partial<Record<NudgeKind, boolean>>;
  handoffUrgentAfterMin?: number;
  memberMemoryEdit?: boolean;
  directiveReports?: boolean;
  directiveRestate?: boolean;
  segmentRefresh?: boolean;
  ownerSeesMemberMemory?: boolean;
  /** ≤10 × 240 chars, ordered. */
  copilotRules?: string[];
};

/** GET /assistant/budget: today's AI Agent spend against the daily caps (USD, org time). */
export type BudgetLevel = {
  spentUsd: number;
  capUsd: number | null;
  remainingUsd: number | null;
  exceeded: boolean;
};
export type BudgetStatus = {
  day: string;
  timezone: string;
  org: BudgetLevel;
  member: BudgetLevel;
};

export type WatchSettingsMeta = Partial<Record<keyof WatchSettings, { byUserId: string; at: string }>>;

/* ---------- AI Brain (addendum B) ---------- */

export type BrainTeamRow = {
  userId: string;
  name: string;
  agentOn: boolean;
  memories: number;
  rules: number;
  schedulesOn: number;
  schedulesTotal: number;
  actions7d: number;
  budgetPct: number;
  lastTurnAt?: string | null;
};

export type MemoryKind = 'rule' | 'preference' | 'customer' | 'promise' | 'habit' | 'other';
export type MemorySource = 'member_said' | 'copilot_inferred' | 'owner_added' | 'manager_added' | 'fold';

export type MemoryItem = {
  id: string;
  text: string;
  kind: MemoryKind;
  source: MemorySource;
  sourceRef: { messageId?: string | null; leadId?: string | null; leadName?: string | null; directiveId?: string | null; excerpt?: string | null };
  confidence: number;
  pinned: boolean;
  usedCount: number;
  lastUsedAt?: string | null;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
  why?: string | null;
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
  key: string;
  label: string;
  group: ScheduleGroup;
  scope: 'org' | 'member' | 'both';
  on: boolean;
  override?: { on: boolean; until?: string | null; setBy?: { name: string; at: string } | null } | null;
  effective: boolean;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  detail?: string | null;
  setBy?: { name: string; at: string } | null;
  editableBy: ScheduleEditableBy;
};

export type HistoryKind =
  | 'message_sent' | 'task_done' | 'followup_created' | 'call_logged' | 'lead_updated' | 'note_added' | 'template_sent' | 'proforma'
  | 'products_sent' | 'confirm' | 'draft' | 'autopilot' | 'quote' | 'directive' | 'suggestion' | 'memory_added' | 'memory_edited'
  | 'memory_deleted' | 'memory_restored' | 'memory_evicted' | 'setting_changed' | 'schedule_toggled' | 'undo' | 'other';
export type HistoryOutcome = 'done' | 'proposed' | 'declined' | 'failed' | 'undone' | 'sent';
export type HistoryItem = {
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
  undo?: { able: boolean; reason?: string | null; ref: { kind: string; id: string } } | null;
  orgLevel?: boolean;
  sources: SourceChip[];
};

/** GET /assistant/brain/:userId/health (agents see `pct` only). */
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

export type PowerHourSession = {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  plannedMinutes: number;
  status: 'running' | 'done' | 'abandoned';
  leadIds: string[];
  calls: number;
  outcomes: Partial<Record<CallOutcome, number>>;
  streak: number;
};

type Messages = { messages: AssistantMessage[] };
export type MessagesDay = Messages & { day: string; olderDay: string | null };

/** sessionStorage flag: the agent was already opened as the home screen this session. */
export const AGENT_HOME_SEEN_KEY = 'vq.agent.homeSeen';

/* ---------- Companion API (CONTRACT §13, WS-B) ---------- */

export type ToolOutcome = { result: unknown; blocks: AssistantBlock[] };

export type LeadPanel = { lead: LeadCard; blocks: AssistantBlock[]; chips: string[]; cached: boolean };

export type AssistIntent = 'reply' | 'objection' | 'coach' | 'overview' | 'next_step' | 'price' | 'products' | 'call_prep' | 'follow_up' | 'template' | 'timeline' | 'stock';

export type AssistRequest = {
  leadId: string;
  conversationId?: string;
  taskId?: string;
  intent: AssistIntent;
  messageText?: string;
  currentDraft?: string;
  instruction?: string;
  variant?: string;
  providerInstanceId?: string;
  clientTurnId?: string;
};

export type AssistResponse = {
  cards: AssistantBlock[];
  cost: { llm: boolean; op?: string };
  cacheKey: string;
  expiresAt: string;
  note?: string | null;
  /** reply | objection | coach: the model line arrives on POST /assistant/assist/stream (SSE). */
  llm?: { pending: true; streamUrl: string } | null;
};

/* ---------- Morning Brief setup per member (backend shared/policies/member-brief.ts) ---------- */

export const BRIEF_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type BriefDay = (typeof BRIEF_DAYS)[number];
export const BRIEF_LENGTHS = ['short', 'standard', 'full'] as const;
export type BriefLength = (typeof BRIEF_LENGTHS)[number];
export const BRIEF_CUSTOM_KINDS = ['leads', 'tasks', 'ask', 'text'] as const;
export type BriefCustomKind = (typeof BRIEF_CUSTOM_KINDS)[number];
export const BRIEF_TASK_KINDS = ['lead', 'delegation', 'fms', 'checklist', 'help_slip'] as const;
export const BRIEF_TASK_DUE = ['open', 'today', 'overdue'] as const;
export const BRIEF_MAX_CUSTOM = 5;

/** One row of the brief: a built-in section or an owner section (`custom:<id>`). */
export type BriefSection = {
  id: string;
  on: boolean;
  size?: number;
  custom: boolean;
  title?: string;
  kind?: BriefCustomKind;
  /** The viewer cannot move or switch it. */
  locked: boolean;
  /** Shown only to members who lead people. */
  leaderOnly: boolean;
  /** A list: `size` caps its rows. */
  list: boolean;
};

/** An owner-written section. */
export type BriefCustomSection = {
  id: string;
  title: string;
  kind: BriefCustomKind;
  presetId?: string;
  assigned?: boolean;
  limit?: number;
  taskKind?: (typeof BRIEF_TASK_KINDS)[number];
  category?: string;
  due?: (typeof BRIEF_TASK_DUE)[number];
  prompt?: string;
  text?: string;
};

export type BriefSetup = {
  sections: BriefSection[];
  custom: BriefCustomSection[];
  /** HH:MM in the org time zone. */
  time: string;
  days: BriefDay[];
  length: BriefLength;
  note: string;
  memberCanEdit: boolean;
};

export type BriefView = {
  userId: string;
  name: string;
  role: string;
  /** false = no setup saved (the default brief, every day). */
  saved: boolean;
  /** full = the whole setup; own = order / visibility of built-in sections; view = read only. */
  access: 'full' | 'own' | 'view';
  timezone: string;
  brief: BriefSetup;
  defaults: { time: string; days: BriefDay[]; length: BriefLength };
  catalogue: Array<{ id: string; leaderOnly: boolean; list: boolean }>;
  presets?: Array<{ id: string; name: string }>;
  /** The saved setup as stored (full access only; null = none saved). */
  raw?: Record<string, unknown> | null;
  hash: string;
};

/** PATCH body: only the fields sent change; null = back to the default. */
export type BriefPatch = {
  sections?: Array<{ id: string; on: boolean; size?: number }> | null;
  custom?: Array<Partial<BriefCustomSection>> | null;
  time?: string | null;
  days?: BriefDay[] | null;
  length?: BriefLength | null;
  note?: string | null;
  memberCanEdit?: boolean | null;
  listRemove?: Record<string, string[]>;
  listReplace?: string[];
  copyFromUserId?: string;
  reset?: boolean;
};

export type BriefPreview = { text: string; blocks: AssistantBlock[]; saved: boolean };

export const ASSISTANT_KEYS = {
  brief: (userId: string) => ['assistant', 'brief', userId] as const,
  status: ['assistant', 'status'] as const,
  briefing: ['assistant', 'briefing'] as const,
  messages: ['assistant', 'messages'] as const,
  nudges: ['assistant', 'nudges'] as const,
  directives: ['assistant', 'directives'] as const,
  directive: (id: string) => ['assistant', 'directive', id] as const,
  segments: ['assistant', 'directive-segments'] as const,
  audience: ['assistant', 'audience'] as const,
  watchSettings: ['assistant', 'watch-settings'] as const,
  budget: ['assistant', 'budget'] as const,
};

export const AssistantService = {
  status: () => api.get<AssistantStatus>('/assistant/status'),
  /** Today's AI Agent spend against the member / org daily caps (the hero budget line). */
  budget: () => api.get<BudgetStatus>('/assistant/budget'),
  briefing: () => api.get<Briefing>('/assistant/briefing'),
  messages: (params?: { before?: string; limit?: number }) =>
    api.get<Messages>('/assistant/messages', params),
  /** One calendar day of the thread (org time): 'today' or 'YYYY-MM-DD'; `olderDay` = the day before that has messages. */
  messagesDay: (day: string) =>
    api.get<MessagesDay>('/assistant/messages', { day }),
  /** Rebuild today's Morning Edition (replaces that message in the thread). */
  refreshEdition: () => api.post<{ message: AssistantMessage }>('/assistant/edition/refresh', {}),
  /** A member's Morning Brief setup (`me` = your own). */
  getBrief: (userId: string) => api.get<BriefView>(`/assistant/brief/${userId}`),
  updateBrief: (userId: string, body: BriefPatch) => api.patch<BriefView>(`/assistant/brief/${userId}`, body),
  /** The brief built for that member now; nothing is saved to their thread, no push goes out. */
  previewBrief: (userId: string, brief?: BriefPatch) =>
    api.post<BriefPreview>(`/assistant/brief/${userId}/preview`, brief ? { brief } : {}),
  clearMessages: () => api.delete<{ ok: boolean }>('/assistant/messages'),
  chat: (body: ChatRequest) => api.post<Messages>('/assistant/chat', body),
  confirmAction: (id: string) => api.post<Messages>(`/assistant/actions/${id}/confirm`, {}),
  cancelAction: (id: string, opts: { edited?: boolean } = {}) => api.post<Messages>(`/assistant/actions/${id}/cancel`, opts.edited ? { edited: true } : {}),
  event: (body: AssistantEvent) => api.post<Messages>('/assistant/events', body),
  directiveSeen: (id: string) => api.post<{ ok: boolean }>(`/assistant/directives/${id}/seen`, {}),
  directiveDone: (id: string, note?: string) => api.post<{ ok: boolean }>(`/assistant/directives/${id}/done`, note ? { note } : {}),
  /** A note on an instruction (member it reaches, manager of the reach, or the giver). */
  directiveNote: (id: string, text: string) => api.post<{ ok: boolean }>(`/assistant/directives/${id}/note`, { text }),
  /** The boss answers a member's question (verdict and/or text; at least one). */
  answerQuestion: (id: string, body: QuestionAnswer) =>
    api.post<{ ok: boolean }>(`/assistant/directives/${id}/answer`, body),
  /** A member asks the boss through the agent. */
  askBoss: (body: { text: string; leadIds?: string[] }) =>
    api.post<{ id: string; to: number }>('/assistant/directives/ask', body),

  /** Autopilot: prepare today's work as one plan (nothing is sent). */
  autopilotPlan: () => api.post<AutopilotPlan>('/assistant/autopilot/plan', {}),
  /** Run one approved Autopilot item (text = edited message). */
  autopilotRunItem: (body: { planId: string; itemId: string; text?: string }) =>
    api.post<AutopilotRunResult>('/assistant/autopilot/run-item', body),

  // Owner / admin / manager (Instructions v2)
  listDirectives: (filter?: DirectiveListFilter) =>
    api.get<{ directives: DirectiveAdmin[] }>('/assistant/directives', filter as Record<string, string> | undefined),
  getDirective: (id: string) => api.get<DirectiveDetail>(`/assistant/directives/${id}`),
  createDirective: (body: DirectiveInput) => api.post<DirectiveAdmin>('/assistant/directives', body),
  updateDirective: (id: string, body: Partial<DirectiveInput> & { status?: DirectiveStatus; snoozedUntil?: string | null }) =>
    api.patch<DirectiveAdmin>(`/assistant/directives/${id}`, body),
  confirmDirective: (id: string) => api.post<DirectiveAdmin>(`/assistant/directives/${id}/confirm`, {}),
  restateDirective: (id: string) => api.post<DirectiveAdmin>(`/assistant/directives/${id}/restate`, {}),
  answerDirectiveAsk: (id: string, index: number, text: string) =>
    api.post<DirectiveAdmin>(`/assistant/directives/${id}/answer-ask`, { index, text }),
  runDirectiveAssign: (id: string) => api.post<DirectiveAdmin>(`/assistant/directives/${id}/run-assign`, {}),
  cancelDirectiveAssign: (id: string) => api.post<DirectiveAdmin>(`/assistant/directives/${id}/cancel-assign`, {}),
  reportDirective: (id: string) => api.post<DirectiveAdmin>(`/assistant/directives/${id}/report`, {}),
  duplicateDirective: (id: string) => api.post<DirectiveAdmin>(`/assistant/directives/${id}/duplicate`, {}),
  /** Saved lead filter presets usable as a segment (names only) + count on tap. */
  directiveSegments: () => api.get<Array<{ id: string; name: string }>>('/assistant/directives/segments'),
  directiveSegmentCount: (presetId: string) => api.get<{ count: number }>(`/assistant/directives/segments/${presetId}/count`),
  /** Upload a recorded voice note (raw base64, no data: prefix) → key for create/update. */
  uploadDirectiveVoice: (fileData: string, mimeType: string) =>
    api.post<{ voiceKey: string }>('/assistant/directives/voice', { fileData, mimeType }),
  archiveDirective: (id: string) => api.delete<{ ok: boolean }>(`/assistant/directives/${id}`),
  audience: () => api.get<AssistantAudience>('/assistant/audience'),

  // Agent Watch
  nudges: () => api.get<{ items: WatchItem[] }>('/assistant/nudges'),
  /** "Fewer like this": quiet that kind for 7 days. */
  nudgeFewer: (key: string, body: { kind?: string; suggestionId?: string | null } = {}) =>
    api.post<{ kind: string; until: string }>(`/assistant/nudges/${encodeURIComponent(key)}/fewer`, body),
  /** The member opened / acted on a nudge: it stops pushing. */
  nudgeTouch: (key: string) => api.post<{ ok: boolean }>(`/assistant/nudges/${encodeURIComponent(key)}/touch`, {}),
  /** Telemetry: what happened to a rendered suggestion. */
  suggestionResult: (suggestionId: string, result: SuggestionResult) =>
    api.post<Messages>('/assistant/events', { type: 'suggestion', suggestionId, result }),
  suggestionsReport: (params?: { days?: number; userId?: string }) => api.get<SuggestionReport>('/assistant/suggestions/report', params),
  snoozeNudge: (key: string, minutes: number) =>
    api.post<{ ok: boolean }>(`/assistant/nudges/${encodeURIComponent(key)}/snooze`, { minutes }),
  watchSettings: () => api.get<WatchSettings>('/assistant/watch-settings'),
  updateWatchSettings: (body: Partial<WatchSettings>) =>
    api.patch<WatchSettings>('/assistant/watch-settings', body),
  // Companion (CONTRACT §13, WS-B): rule cards, no turn counter.
  leadPanel: (leadId: string) => api.get<LeadPanel>(`/assistant/lead/${leadId}/panel`),
  leadCard: (leadId: string) => api.get<{ lead: LeadCard }>(`/assistant/lead/${leadId}/card`),
  leadTimeline: (leadId: string, body: { days?: number; limit?: number } = {}) =>
    api.post<ToolOutcome>(`/assistant/lead/${leadId}/timeline`, body),
  assist: (body: AssistRequest) => api.post<AssistResponse>('/assistant/assist', body),
  todayLine: () => api.get<TodayLine>('/assistant/today-line'),
  priceCheck: (body: { leadId: string; items?: Array<{ productId?: string; name?: string; qty?: number; unit?: string }>; askedPrice?: number; discountPercent?: number }) =>
    api.post<ToolOutcome>('/assistant/price-check', body),
  quoteDraft: (body: { leadId: string; items?: Array<{ productId?: string; name?: string; qty?: number; unit?: string; rate?: number }>; discountPercent?: number; validityDays?: number; notes?: string }) =>
    api.post<ToolOutcome>('/assistant/quote-draft', body),
  callPrep: (body: { leadId: string; withTalkingPoints?: boolean }) => api.post<ToolOutcome>('/assistant/call-prep', body),
  templatePick: (body: { leadId: string; purpose?: string }) => api.post<ToolOutcome>('/assistant/template-pick', body),
  scheduleFollowup: (body: { leadId: string; when?: string; subject?: string }) => api.post<ToolOutcome>('/assistant/schedule-followup', body),
  stockLookup: (body: { query: string; leadId?: string }) => api.post<ToolOutcome>('/assistant/stock', body),
  queueStep: (action: 'next' | 'skip' | 'done') => api.post<{ message: AssistantMessage; lead: LeadCard | null }>(`/assistant/queue/${action}`, {}),
  completeTask: (taskId: string, remark?: string) => api.post<{ message: AssistantMessage }>(`/assistant/tasks/${taskId}/complete`, { remark }),
  pendingSummaries: () => api.get<{ blocks: AssistantBlock[] }>('/assistant/pending-summaries'),
  applySummary: (noteId: string, body: { stageName?: string | null; followUp?: { dueAt: string; subject: string } | null }) =>
    api.post<{ ok: boolean; message: string }>(`/assistant/summaries/${noteId}/apply`, body),
  storedTurn: (clientTurnId: string) => api.get<{ found: boolean; result: AssistResponse | null }>(`/assistant/turns/${encodeURIComponent(clientTurnId)}`),

  /* ---------- AI Brain (addendum B) — /assistant/brain/* ---------- */
  brainTeam: () => api.get<{ rows: BrainTeamRow[] }>('/assistant/brain/team'),
  brainMembers: () => api.get<{ members: Array<{ userId: string; name: string; agentOn: boolean }> }>('/assistant/brain/members'),
  brainMap: (userId: string) => api.get<BrainMap>(`/assistant/brain/${userId}/map`),
  brainMemory: (userId: string) => api.get<BrainMemory>(`/assistant/brain/${userId}/memory`),
  addMemory: (userId: string, body: { text: string; kind?: MemoryKind; leadId?: string }) =>
    api.post<MemoryItem>(`/assistant/brain/${userId}/memory`, body),
  updateMemory: (userId: string, id: string, body: { text?: string; kind?: MemoryKind; pinned?: boolean }) =>
    api.patch<MemoryItem>(`/assistant/brain/${userId}/memory/${id}`, body),
  deleteMemory: (userId: string, id: string) => api.delete<{ ok: boolean; restoreUntil: string }>(`/assistant/brain/${userId}/memory/${id}`),
  restoreMemory: (userId: string, id: string) => api.post<MemoryItem>(`/assistant/brain/${userId}/memory/${id}/restore`, {}),
  clearMemory: (userId: string) => api.delete<{ ok: boolean; removed: number }>(`/assistant/brain/${userId}/memory`),
  updateMemorySummary: (userId: string, text: string) =>
    api.patch<{ text: string; updatedAt: string }>(`/assistant/brain/${userId}/memory/summary`, { text }),
  brainSchedules: (userId: string) => api.get<BrainSchedules>(`/assistant/brain/${userId}/schedules`),
  toggleSchedule: (userId: string, key: string, on: boolean, until?: string) =>
    api.patch<BrainSchedules>(`/assistant/brain/${userId}/schedules/${encodeURIComponent(key)}`, { on, ...(until ? { until } : {}) }),
  brainHistory: (userId: string, q: HistoryQuery = {}) =>
    api.get<{ items: HistoryItem[]; nextCursor: string | null }>(`/assistant/brain/${userId}/history`, {
      ...q,
      kinds: q.kinds?.length ? q.kinds.join(',') : undefined,
    }),
  brainHistoryCsv: (userId: string, q: HistoryQuery = {}) =>
    api.get<string>(`/assistant/brain/${userId}/history.csv`, { ...q, kinds: q.kinds?.length ? q.kinds.join(',') : undefined }, { responseType: 'text' }),
  undoHistory: (userId: string, historyId: string) =>
    api.post<{ ok: boolean; item: HistoryItem | null }>(`/assistant/brain/${userId}/history/${encodeURIComponent(historyId)}/undo`, {}),
  brainHealth: (userId: string) => api.get<MemberHealth>(`/assistant/brain/${userId}/health`),
};

export type BrainMap = { memories: number; rules: number; schedulesOn: number; schedulesTotal: number; actions7d: number };
export type BrainSchedules = { rows: ScheduleRow[]; timezone: string; now: string };
export type HistoryQuery = {
  kinds?: HistoryKind[];
  outcome?: HistoryOutcome;
  from?: string;
  to?: string;
  leadId?: string;
  cursor?: string;
  limit?: number;
};

export const BRAIN_KEYS = {
  team: ['assistant', 'brain', 'team'] as const,
  members: ['assistant', 'brain', 'members'] as const,
  map: (userId: string) => ['assistant', 'brain', userId, 'map'] as const,
  memory: (userId: string) => ['assistant', 'brain', userId, 'memory'] as const,
  schedules: (userId: string) => ['assistant', 'brain', userId, 'schedules'] as const,
  history: (userId: string, q: HistoryQuery) => ['assistant', 'brain', userId, 'history', q] as const,
  health: (userId: string) => ['assistant', 'brain', userId, 'health'] as const,
};

