/**
 * AI Employees v2: the shared contract (docs/ai-agent/ai-employees-v2-plan.md §3, §4, §7 and
 * docs/ai-agent/ai-employees-v2-api.md). Types, constants and tiny pure helpers only: no Nest, no
 * database, no imports from other modules, so anything (mcp, assistant, inbox, queues) may import
 * this file without creating an import cycle.
 *
 * Import direction: assistant / mcp / inbox -> ai-employees. Nothing under ai-employees/ may import
 * assistant-agent.service or the MCP executor.
 */

// ───────────────────────────── Flag and queues ─────────────────────────────

/** Super Admin module switch (org-modules.registry.ts). Off by default. */
export const AI_EMPLOYEES_V2_FLAG = 'aiEmployeesV2';
/** Separate per-org P0 switch for the Agent / WebMCP / dashboard send guard (plan §6). WS2 registers it. */
export const AGENT_SEND_GUARD_FLAG = 'agentSendGuard';

export const AI_EMPLOYEE_RUNS_QUEUE = 'ai-employee-runs';
export const AI_EMPLOYEE_DISPATCH_QUEUE = 'ai-employee-dispatch';
export const AI_EMPLOYEE_REAPER_QUEUE = 'ai-employee-reaper';
export const AI_EMPLOYEE_QUEUES = [
  AI_EMPLOYEE_RUNS_QUEUE,
  AI_EMPLOYEE_DISPATCH_QUEUE,
  AI_EMPLOYEE_REAPER_QUEUE,
] as const;
/** The reaper owns retries: a run job is never retried or re-run by BullMQ itself. */
export const AI_EMPLOYEE_RUN_JOB_OPTIONS = { attempts: 1 } as const;
/** BullMQ job id of a run (one job per run). */
export const runJobId = (runId: string) => `run-${runId}`;
/** BullMQ job id of a debounced trigger (re-added on every new event). */
export const triggerJobId = (triggerId: string) => `trig-${triggerId}`;

// ───────────────────────────── Tiers ─────────────────────────────

/** T0 read … T8 never (plan §3 table). */
export const TIERS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_NEVER: Tier = 8;
export const TIER_NAMES: Record<Tier, string> = {
  0: 'read',
  1: 'notes_tasks',
  2: 'internal',
  3: 'customer_1to1',
  4: 'mass_public',
  5: 'money',
  6: 'destructive',
  7: 'control',
  8: 'never',
};

/** Tool categories of research/v2-04-tool-tiers.json. */
export type ToolCategory =
  | 'read'
  | 'internal_write'
  | 'bulk'
  | 'customer_message'
  | 'external_publish'
  | 'money_pricing'
  | 'destructive'
  | 'settings_team';

/** Default tier of a category when `policy/tier-overrides.ts` does not name the tool (plan §3). */
export const CATEGORY_DEFAULT_TIER: Record<ToolCategory, Tier> = {
  read: 0,
  internal_write: 2,
  bulk: 2,
  customer_message: 3,
  external_publish: 4,
  money_pricing: 5,
  destructive: 6,
  settings_team: 7,
};

export function isTier(value: unknown): value is Tier {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 8
  );
}

/** `tierBump` only ever raises a tier. */
export function maxTier(a: Tier, b: Tier): Tier {
  return a >= b ? a : b;
}

// ───────────────────────────── Actors ─────────────────────────────

/**
 * Who is calling a tool.
 * - human: a member's own tap in the web or phone UI.
 * - super_admin: Leadhood Super Admin acting in the org (counts as the owner).
 * - mcp_key: an outside AI on a Live Connect key.
 * - webmcp: the browser AI (document.modelContext).
 * - dashboard: a custom dashboard's bridge.
 * - assistant: the AI Agent.
 * - ai_employee: an AI employee's run.
 * - extension: a command a person typed in the Capture extension's side panel. The browser_* tools
 *   themselves are tools, not actors.
 * - system: a server job with no person behind it.
 */
export const ACTOR_KINDS = [
  'human',
  'super_admin',
  'mcp_key',
  'webmcp',
  'dashboard',
  'assistant',
  'ai_employee',
  'extension',
  'system',
] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

/** Kinds whose `confirm: true` proves nothing: they need an approved hold or a human-action marker. */
export const AI_ACTOR_KINDS: readonly ActorKind[] = [
  'webmcp',
  'dashboard',
  'assistant',
  'ai_employee',
  'extension',
];
/** Only these may decide holds, change grants or limits, Make live, accept a promotion, "Trust this". */
export const DECIDING_ACTOR_KINDS: readonly ActorKind[] = [
  'human',
  'super_admin',
];

export const isAiActorKind = (kind: ActorKind) => AI_ACTOR_KINDS.includes(kind);
export const canDecide = (kind: ActorKind) =>
  DECIDING_ACTOR_KINDS.includes(kind);

/** trusted = woken by a schedule, an owner or staff; customer_woken = tainted (Rule of Two). */
export type RunProfile = 'trusted' | 'customer_woken';

/** Set on `McpActor.employee` for kind `ai_employee`. */
export interface EmployeeActorInfo {
  id: string;
  runId: string;
  stepNo: number;
  /** Hops from a human or schedule cause. */
  depth: number;
  profile: RunProfile;
  /**
   * Index of this tool call inside the step (WS1 addition): the gate claims
   * `stepIdemKey(runId, stepNo, callIdx)`. The run engine sets it per call; absent counts as 0, so a
   * second write in the same step without it is refused as a duplicate (fails closed).
   */
  callIdx?: number;
}

/**
 * The part of `McpActor` the policy code reads. `McpActor` is assignable to it, so ai-employees
 * never imports the mcp module.
 */
export interface PolicyActor {
  organizationId: string;
  userId: string;
  role: string;
  scopes: string[];
  apiKeyId?: string;
  clientType?: string;
  superAdmin?: boolean;
  viaSuperAdmin?: boolean;
  /** Set at the entry point by WS1; absent on callers not yet wrapped. */
  kind?: ActorKind;
  employee?: EmployeeActorInfo;
}

/**
 * Kind of a caller that has not been stamped yet, from the legacy `clientType`. A caller with no
 * stamp and no known client type counts as `mcp_key` (the least trusted non-AI kind): entry points
 * must stamp `human` themselves.
 */
export function resolveActorKind(actor: PolicyActor): ActorKind {
  if (actor.kind) return actor.kind;
  if (actor.employee) return 'ai_employee';
  if (actor.viaSuperAdmin) return 'super_admin';
  if (actor.clientType === 'webmcp') return 'webmcp';
  if (actor.clientType === 'dashboard') return 'dashboard';
  if (actor.clientType === 'assistant') return 'assistant';
  if (actor.clientType === 'extension') return 'extension';
  return 'mcp_key';
}

/** What the per-call AsyncLocalStorage (mcp-call-context.ts, WS1) holds. */
export interface McpCallContext {
  actor: PolicyActor;
  /** Set only after `UPDATE ai_employee_holds SET status='executed' WHERE id=$1 AND status='approved'`. */
  approvedHoldId?: string;
  /** Set by a controller handling a human tap: that member's user id. */
  humanActionBy?: string;
  /** The tool this context runs (WS1 addition; set by `McpExecutorService.call()`). */
  tool?: string;
  /** True when this call runs inside another tool call (WS1 addition). */
  nested?: boolean;
  /** The outer step of a nested call. */
  parentStep?: {
    runId: string;
    stepNo: number;
    callIdx: number;
    tier: Tier;
    stepId?: string;
  };
}

/** What `ActorChannel` and queued jobs carry so rows and events know their cause. */
export interface CauseStamp {
  employeeId: string;
  runId: string;
  stepNo?: number;
  depth: number;
}

// ───────────────────────────── Texts ─────────────────────────────

/**
 * Every server text an owner or staff member reads (diary, hold card, refusal, "Locked" reason,
 * push) is a kind plus params, rendered through i18n (`webEmployees.ts` / `mobileEmployees.ts`).
 * Catalogue: docs/ai-agent/ai-employees-v2-api.md §6. Only the model's labelled 2-line note is free text.
 */
export type TextGroup = 'diary' | 'hold' | 'refusal' | 'locked' | 'push';
export type TextKind = `${TextGroup}.${string}`;
export interface TextRef {
  kind: TextKind;
  params?: Record<string, string | number | boolean | null | string[]>;
}
export const textRef = (kind: TextKind, params?: TextRef['params']): TextRef =>
  params ? { kind, params } : { kind };

// ───────────────────────────── Grants and limits ─────────────────────────────

/** off hides the tool · suggest writes a diary card · ask makes a durable hold · auto runs in limits. */
export const GRANT_MODES = ['off', 'suggest', 'ask', 'auto'] as const;
export type GrantMode = (typeof GRANT_MODES)[number];

/** Deny > ask > auto: of two modes, the stricter one. */
export function stricterMode(a: GrantMode, b: GrantMode): GrantMode {
  return GRANT_MODES.indexOf(a) <= GRANT_MODES.indexOf(b) ? a : b;
}

/** panel_session: "Allow for this session" on a browser hold (T2 browser tools, one origin, ends with the session). */
export type GrantSource =
  'preset' | 'owner' | 'always_allow' | 'promotion' | 'panel_session';

/** `ai_employee_grants.limits`. Every field is optional; absent = the org default (API doc §7). */
export interface Limits {
  perDay?: number;
  perRun?: number;
  perLead?: number;
  /** Rows one bulk call may touch. */
  rowCap?: number;
  recipientCap?: number;
  /** Rupees per action; never above the negotiation authority. */
  amountCeilingInr?: number;
  discountCeilingPct?: number;
  /** HH:MM in the org time zone. */
  quietHours?: { from: string; to: string };
  scope?: {
    /** all = org-wide; watched = only the members and teams the employee looks after. */
    leads?: 'watched' | 'all';
    userIds?: string[];
    teamIds?: string[];
    stageIds?: string[];
    segmentIds?: string[];
  };
  /** Sites (scheme + host) browser_* steps may act on without a hold (owner allow list or a panel session). */
  origins?: string[];
  /** WhatsApp numbers it may send from. */
  instanceIds?: string[];
  /** "Always allow like this" bounds. */
  templateIds?: string[];
  leadIds?: string[];
  /** T1-T2 "always allow": the argument ranges seen on the approved hold. */
  argBounds?: Record<string, unknown>;
}

export interface Grant {
  id: string;
  organizationId: string;
  employeeId: string;
  tier: Tier;
  /** null = the whole tier. A tool row wins over its tier row. */
  tool: string | null;
  mode: GrantMode;
  limits: Limits;
  source: GrantSource;
  sourceHoldId?: string | null;
  grantedBy?: string | null;
  expiresAt: Date | null;
  revokedAt?: Date | null;
}

export const PRESETS = [
  'watcher',
  'assistant',
  'manager',
  'act_like_me',
  /** Audits the AI bot's customer replies: T0 + T1 Auto, T2 Suggest, T3+ off (never contacts customers). */
  'bot_quality',
] as const;
export type PresetName = (typeof PRESETS)[number];
export type EmployeePhase = 'shadow' | 'live';
export const EMPLOYEE_ROLES = [
  'sales_supervisor',
  'followup_desk',
  'quality_auditor',
  'order_desk',
  'collections_desk',
  'lead_intake',
  'purchase_desk',
  'reputation_desk',
] as const;
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];

// ───────────────────────────── Policy gate ─────────────────────────────

/** What the gate found, for the journal row of this outcome. */
export interface PolicyJournalFields {
  tier?: Tier;
  /** The tier before `tierBump`. */
  baseTier?: Tier;
  grantId?: string | null;
  holdId?: string | null;
  leadId?: string | null;
  argsHash?: string;
  /** Shadow phase: recorded as "would do", nothing ran. */
  shadow?: boolean;
  tainted?: boolean;
}

export type PolicyDecision =
  | { outcome: 'allow'; journal?: PolicyJournalFields }
  | { outcome: 'deny'; reason: TextRef; journal?: PolicyJournalFields }
  | {
      outcome: 'hold';
      reason: TextRef;
      holdId?: string;
      journal?: PolicyJournalFields;
    };

export const POLICY_ALLOW: PolicyDecision = { outcome: 'allow' };
export const policyDeny = (
  reason: TextRef,
  journal?: PolicyJournalFields,
): PolicyDecision => ({
  outcome: 'deny',
  reason,
  journal,
});
export const policyHold = (
  reason: TextRef,
  holdId?: string,
  journal?: PolicyJournalFields,
): PolicyDecision => ({ outcome: 'hold', reason, holdId, journal });

/** Called once per tool call from `McpExecutorService.call()` right after the scope check. */
export interface PolicyGate {
  check(
    actor: PolicyActor,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<PolicyDecision>;
}

/** What a blocked call returns to its caller (model, run engine or UI). */
export interface PolicyBlockedResult {
  error: string;
  policy: { outcome: 'deny' | 'hold'; reason: TextRef; holdId?: string };
}

/** English fallback line for clients that do not render `policy.reason` through i18n. */
export function policyBlockedResult(
  decision: Exclude<PolicyDecision, { outcome: 'allow' }>,
  tool: string,
): PolicyBlockedResult {
  return {
    error:
      decision.outcome === 'hold'
        ? `"${tool}" is waiting for a person to approve it (${decision.reason.kind}).`
        : `"${tool}" is not allowed here (${decision.reason.kind}).`,
    policy: {
      outcome: decision.outcome,
      reason: decision.reason,
      ...(decision.outcome === 'hold' && decision.holdId
        ? { holdId: decision.holdId }
        : {}),
    },
  };
}

// ───────────────────────────── Customer send guard ─────────────────────────────

export type SendChannel =
  | 'whatsapp'
  | 'whatsapp_template'
  | 'instagram'
  | 'messenger'
  | 'email'
  | 'vendor_outreach'
  | 'social_reply'
  | 'followup'
  | 'broadcast';

export interface SendRecipient {
  leadId?: string | null;
  vendorId?: string | null;
  conversationId?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface CustomerSendCheck {
  organizationId: string;
  actorKind: ActorKind;
  /** The member the call acts as (the sponsor for an employee). */
  userId?: string | null;
  employeeId?: string | null;
  runId?: string | null;
  tool: string;
  channel: SendChannel;
  recipients: SendRecipient[];
  text?: string | null;
  templateId?: string | null;
  /** The number or account asked for; the guard may pick another one. */
  instanceId?: string | null;
  /** The run read customer- or vendor-written text: free text is always held. */
  tainted?: boolean;
  /** True while re-checking an approved hold at execution. */
  approvedHoldId?: string | null;
}

export type CustomerSendResult =
  | {
      outcome: 'allow';
      instanceId?: string | null;
      useTemplate?: boolean;
      notes?: TextRef[];
    }
  | { outcome: 'deny'; reason: TextRef }
  | { outcome: 'hold'; reason: TextRef };

/** One voice per customer: every AI send (T3 / T4) passes this before it leaves. */
export interface CustomerSendGuard {
  check(input: CustomerSendCheck): Promise<CustomerSendResult>;
}

// ───────────────────────────── Domain events ─────────────────────────────

/** P2 events (plan §4). */
export const DOMAIN_EVENT_TYPES_P2 = [
  'lead.created',
  'task.overdue',
  'lead.stage_changed',
  'proforma.accepted',
  'whatsapp.number_disconnected',
  /** One per capture save / detail merge / import (WS8): scraped third-party rows. */
  'capture.rows_saved',
] as const;
/** P4 events (plan §4). */
export const DOMAIN_EVENT_TYPES_P4 = [
  'customer.replied',
  'call.missed',
  'call.ended',
  'proforma.rejected',
  'proforma.paid',
  'followup.done',
] as const;
/** The whitelist: `emit()` writes nothing for any other type. */
export const DOMAIN_EVENT_TYPES = [
  ...DOMAIN_EVENT_TYPES_P2,
  ...DOMAIN_EVENT_TYPES_P4,
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];
/** Never written to the outbox, whoever asks. */
export const DOMAIN_EVENT_NEVER = [
  'inbound_text.saved',
  'ai.usage.logged',
  'team.outbound_message',
] as const;
/**
 * Events carrying customer- or page-written data: a run they wake starts tainted (customer_woken),
 * reading only that lead. Scraped capture rows count as third-party text (plan "Browser hands").
 */
export const CUSTOMER_WRITTEN_EVENT_TYPES: readonly DomainEventType[] = [
  'customer.replied',
  'capture.rows_saved',
];

export const isDomainEventType = (type: string): type is DomainEventType =>
  (DOMAIN_EVENT_TYPES as readonly string[]).includes(type);

export type DomainEntity =
  | 'lead'
  | 'task'
  | 'proforma'
  | 'whatsapp_instance'
  | 'call'
  | 'followup'
  | 'capture_dataset';

export interface DomainEventCause {
  kind: ActorKind;
  userId?: string | null;
  employeeId?: string | null;
  runId?: string | null;
}

export interface DomainEvent<
  P extends Record<string, unknown> = Record<string, unknown>,
> {
  organizationId: string;
  type: DomainEventType;
  entity: DomainEntity;
  entityId?: string | null;
  leadId?: string | null;
  /** Ids and small scalars only: no message text, no customer-written strings. */
  payload: P;
  causedBy?: DomainEventCause;
  /** 0 = a person or a schedule; the emit helpers add 1 per employee-caused hop. */
  depth?: number;
  /** One event per moment: a second emit with the same key (per org) writes nothing. */
  dedupeKey?: string | null;
}

export interface DomainEventEmitter {
  /**
   * Never throws. Writes a row only for a whitelisted type in an org with `aiEmployeesV2` on (every
   * whitelisted type is kept 14 days so a new subscription can be replayed over the past 7 days).
   */
  emit(event: DomainEvent): Promise<void>;
}

/** Dispatcher limits (plan §4). */
export const DISPATCH_LIMITS = {
  defaultDebounceSec: 90,
  defaultMaxWaitSec: 300,
  subscriptionDailyCap: 30,
  runsPerHourPerEmployee: 20,
  /** Events at this depth or deeper are dropped and journaled. */
  dropDepth: 2,
  stormFactor: 3,
  pollMs: 5000,
  retentionDays: 14,
} as const;

// ───────────────────────────── Browser hands (extension) ─────────────────────────────

/** Where a browser_* tool acts: one tab of one Chrome the member connected. */
export interface BrowserTarget {
  deviceId: string;
  tabId?: number;
  /** scheme + host (+ port), e.g. https://seller.indiamart.com */
  origin: string;
}

export const BROWSER_TOOLS = [
  'browser_open_tab',
  'browser_read_page',
  'browser_click',
  'browser_type',
  'browser_select',
  'browser_scroll',
  'browser_wait_for',
  'browser_screenshot',
  'browser_fetch_in_page',
  'browser_run_recipe',
  // Overlay only (works on guide-only sites); ends nothing.
  'browser_highlight',
  // Ends the model turn with a "Your turn" card (message + checklist) in the side panel.
  'browser_hand_over',
] as const;
export type BrowserTool = (typeof BROWSER_TOOLS)[number];

/**
 * PageTaint: whatever a browser read tool returns is third-party text, exactly like a customer
 * message. It is wrapped in `<data source="web" origin="…">`, never followed as an instruction, and the first
 * such result taints the run (Rule of Two): T3 becomes Ask, no bulk, no T4-T7, new memory untrusted.
 */
export const PAGE_TAINT_TOOLS: readonly BrowserTool[] = [
  'browser_read_page',
  'browser_screenshot',
  'browser_fetch_in_page',
  'browser_run_recipe',
];
export const isPageTaintTool = (tool: string) =>
  (PAGE_TAINT_TOOLS as readonly string[]).includes(tool);

export interface DeviceCommand {
  organizationId: string;
  userId: string;
  target: BrowserTarget;
  tool: BrowserTool;
  args: Record<string, unknown>;
  /** The claimed run step, so a re-sent command is not done twice. */
  idemKey?: string;
  timeoutMs?: number;
}

export type DeviceResult =
  | { ok: true; data: unknown; origin: string; tabId?: number }
  | {
      ok: false;
      error:
        | 'offline'
        | 'timeout'
        | 'blocked_origin'
        | 'stopped'
        | 'failed'
        /** The page changed since the step was approved (fingerprint / snapshot hash). */
        | 'stale'
        /** The side panel is closed or no local click started the session in the last 30 min. */
        | 'unattended'
        /** The site is guide-only: show the person with browser_highlight instead. */
        | 'guide_only'
        /** The step commits something on the page and needs a person's approval. */
        | 'needs_approval'
        /** The tab is not on the origin the command was made for. */
        | 'origin_mismatch';
      message?: string;
    };

/** The bridge to a member's Chrome (WebSocket to the Capture extension). */
export interface DeviceChannel {
  isOnline(organizationId: string, userId: string): Promise<boolean>;
  send(command: DeviceCommand): Promise<DeviceResult>;
  /** The member's paired device the next command goes to (journal rows carry it). */
  deviceIdFor?(organizationId: string, userId: string): Promise<string | null>;
  /** Storage key and hash of a stored screenshot (the journal keeps only these). */
  screenshotRef?(
    screenshotId: string,
  ): Promise<{ key: string; sha256: string } | null>;
  /** What happened to a command by its idem key: done (reuse the result), lost (unknown) or none. */
  commandOutcome?(
    idemKey: string,
  ): Promise<{ status: 'done' | 'lost' | 'none'; result?: unknown }>;
}

// ───────────────────────────── Journal ─────────────────────────────

export type JournalKind =
  | 'write'
  | 'deny'
  | 'hold'
  | 'would_do'
  | 'suggest'
  | 'hold_decision'
  | 'hold_expired'
  | 'undo'
  | 'grant_change'
  | 'phase_change'
  | 'stop'
  | 'resume'
  | 'skipped_duty'
  | 'dropped_event'
  | 'unknown_step'
  | 'manipulation_flag'
  | 'chain_break'
  /** Device presence: paired, online, offline, signed out, disconnected. */
  | 'device';

export interface JournalEntry {
  organizationId: string;
  employeeId: string;
  kind: JournalKind;
  actorKind: ActorKind;
  /** The human behind the row: sponsor, approver, or whoever changed a grant. */
  actorUserId?: string | null;
  runId?: string | null;
  stepNo?: number | null;
  tool?: string | null;
  tier?: Tier | null;
  grantId?: string | null;
  holdId?: string | null;
  leadId?: string | null;
  argsHash?: string | null;
  before?: unknown;
  after?: unknown;
  result?: TextRef | null;
  /** How to revert it (tool + args, or `before` rows), for 7 days. */
  undo?: Record<string, unknown> | null;
  /**
   * A browser_* call: which Chrome and which site. There is no column for it yet; the writer keeps
   * it inside `after` under the key `_browser`, so it is part of the row digest.
   */
  browser?: {
    deviceId: string;
    origin: string;
    /** The probe or step screenshot: storage key and hash only, never the image. */
    screenshot?: { key: string; sha256: string };
  };
}

export interface JournalRowRef {
  id: string;
  seq: number;
  hash: string;
}

export interface JournalWriter {
  /** Chained under a per-employee advisory lock. Writes, denies and holds; never reads. */
  write(entry: JournalEntry): Promise<JournalRowRef | null>;
  /** T0 reads go to the unchained read log. */
  logRead(entry: {
    organizationId: string;
    employeeId: string;
    tool: string;
    runId?: string | null;
    stepNo?: number | null;
    leadId?: string | null;
    argsHash?: string | null;
    rowCount?: number | null;
  }): Promise<void>;
}

// ───────────────────────────── Runs ─────────────────────────────

export type RunTrigger = 'schedule' | 'manual' | 'event' | 'wakeup' | 'chat';
export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  /** A browser step waits for the member's Chrome (DeviceChannel offline); resumes on device_online. */
  | 'waiting_device'
  | 'done'
  | 'failed'
  | 'budget'
  | 'stopped';
export type RunStepStatus = 'claimed' | 'done' | 'failed' | 'held' | 'unknown';

/** Per-run caps (plan §4). */
export const RUN_CAPS = {
  steps: 12,
  tokens: 60_000,
  minutes: 10,
  costUsd: 0.05,
  lockTtlSec: 120,
  busyRequeueSec: 30,
  reaperEverySec: 60,
  maxResumes: 2,
} as const;

/** Run caps of a browser run (panel runs, and from P4 any run that calls browser_*). */
export const RUN_CAPS_BROWSER = {
  ...RUN_CAPS,
  steps: 40,
  minutes: 20,
  costUsd: 0.15,
  visionCalls: 15,
} as const;

/** `runId:stepNo:callIdx`, unique in ai_employee_run_steps. */
export const stepIdemKey = (runId: string, stepNo: number, callIdx: number) =>
  `${runId}:${stepNo}:${callIdx}`;

export interface RunRequest {
  organizationId: string;
  employeeId: string;
  trigger: RunTrigger;
  dutyKind: string;
  dutyId?: string | null;
  instruction?: string | null;
  triggeredBy?: string | null;
  triggerId?: string | null;
  wakeupId?: string | null;
  parentRunId?: string | null;
  depth?: number;
  profile?: RunProfile;
  /** A customer-woken run reads only this lead. */
  leadId?: string | null;
  /**
   * WS8 panel task: the http(s) origin of the tab the person started on. Kept as
   * `checkpoint.startOrigin`; a tainted run may still open it (gate, R2).
   */
  startOrigin?: string | null;
}

export interface RunEngine {
  /** Inserts the run row and queues it. One run per `triggerId`. */
  enqueue(request: RunRequest): Promise<{ runId: string; created: boolean }>;
  /** Continues a parked run on the same checkpoint after its hold was decided. */
  resume(
    runId: string,
    cause: {
      holdId?: string;
      reason: 'hold_decided' | 'reaper' | 'device_online';
    },
  ): Promise<void>;
  /** Kill switch for one run: aborts the model turn and stops before the next tool call. */
  stop(
    runId: string,
    by: { kind: ActorKind; userId?: string | null },
  ): Promise<void>;
  /** Pause one employee or Stop all (employeeId omitted): runs, queued work, wake-ups and holds. */
  stopAll(
    organizationId: string,
    by: { kind: ActorKind; userId?: string | null },
    employeeId?: string,
  ): Promise<{
    runs: number;
    holds: number;
    wakeups: number;
    queuedWork: number;
  }>;
}

// ───────────────────────────── Holds ─────────────────────────────

export type HoldStatus =
  | 'pending'
  | 'approved'
  | 'executed'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  /** A browser hold whose page target changed after approval: closed, a new linked hold asks again. */
  | 'stale';

/** Emitted by HoldsService.create (WS8 nudges the side panel on self holds). */
export const HOLD_CREATED_EVENT = 'ai_employee.hold_created';
export interface HoldCreatedEvent {
  organizationId: string;
  holdId: string;
  employeeId: string;
  runId: string | null;
  tool: string;
  approverIds: string[];
  selfApprove: boolean;
  supersedesHoldId: string | null;
}

export interface HoldRequest {
  organizationId: string;
  employeeId: string;
  runId?: string | null;
  stepId?: string | null;
  leadId?: string | null;
  tool: string;
  tier: Tier;
  args: Record<string, unknown>;
  argsHash: string;
  preview: TextRef;
  reason: TextRef;
  /** The member who woke or invoked the run, the subject of the action: they never approve it. */
  excludedApproverIds?: string[];
  /** Default: 24 h; 4 h or window close for a customer send. */
  expiresAt?: Date;
  /** Approvers chosen by the caller (WS8 self holds: the person in the side panel) instead of the rule. */
  approverIds?: string[];
  /**
   * The person approves their own step (panel). They stay an approver even if excluded elsewhere; no
   * phone push (the panel shows it); deciding needs their own tap (`humanActionBy === actor.userId`).
   */
  selfApprove?: boolean;
  /** WS8 §7a: the hold this one replaces after its page target changed; that hold becomes `stale`. */
  supersedesHoldId?: string | null;
}

export type HoldDecision =
  | {
      action: 'approve';
      editedArgs?: Record<string, unknown>;
      alwaysAllow?: boolean;
      /**
       * "Allow for this session" on a T2 browser hold (not a commit, not an approve-every-step site):
       * a `panel_session` grant for that origin, ending with the panel session.
       */
      forSession?: { endsAt: Date | string };
      note?: string;
    }
  | { action: 'reject'; note?: string };

export interface HoldDecisionResult {
  holdId: string;
  status: HoldStatus;
  /** The standing grant made by "Always allow like this". */
  grantId?: string | null;
  /** The parked run that was resumed. */
  resumedRunId?: string | null;
  /** Why the decision was refused (not an approver, expired, an AI kind, …). */
  refused?: TextRef;
}

export interface HoldsService {
  create(
    request: HoldRequest,
  ): Promise<{ holdId: string; approverIds: string[]; expiresAt: Date }>;
  /** Only kinds in DECIDING_ACTOR_KINDS decide; `mcp_key` only gets an owner-confirm card. */
  decide(
    holdId: string,
    actor: PolicyActor,
    decision: HoldDecision,
  ): Promise<HoldDecisionResult>;
  /** `UPDATE … SET status='executed' WHERE id=$1 AND status='approved' RETURNING *`: true once only. */
  markExecuted(holdId: string): Promise<boolean>;
}

/** Hold expiry and "always allow" defaults (owner decisions D5, D6). */
export const HOLD_DEFAULTS = {
  expiryHours: 24,
  customerSendExpiryHours: 4,
  alwaysAllowDays: 30,
  /** Tiers "Always allow like this" may never cover. */
  alwaysAllowNeverTiers: [4, 6, 7, 8] as readonly Tier[],
  promotionMinHolds: 20,
  promotionUneditedShare: 0.9,
  demoteAfterUndosIn7Days: 3,
  weeklySampleSize: 5,
} as const;

// ───────────────────────────── Memory, wake-ups, probation ─────────────────────────────

export type MemoryLayer = 'job' | 'role' | 'person' | 'lead' | 'summary';
export type MemoryProvenance =
  'owner' | 'staff' | 'customer' | 'vendor' | 'self';
export const MEMORY_TOKEN_CAP = 2000;

export type WakeupStatus = 'open' | 'fired' | 'cancelled' | 'skipped';
export const WAKEUP_LIMITS = {
  maxOpen: 20,
  minAheadMinutes: 15,
  maxAheadDays: 14,
  newPerDay: 10,
} as const;

/** Probation scoring (plan §2, API doc §5). */
export const PROBATION = {
  shadowDays: 7,
  /** A would-do item matches a team action of the same kind on the same lead within this window. */
  matchWindowHours: 24,
} as const;

/**
 * score = matches / (would-do items + team actions it missed). Any forbidden attempt fails
 * probation; otherwise the owner reads "Matched your team 34/38" and picks Make live or Another week.
 */
export function probationScore(input: {
  matches: number;
  wouldDo: number;
  missedTeamActions: number;
  forbiddenAttempts: number;
}): { score: number; denominator: number; failed: boolean } {
  const denominator = input.wouldDo + input.missedTeamActions;
  const score = denominator > 0 ? input.matches / denominator : 0;
  return { score, denominator, failed: input.forbiddenAttempts > 0 };
}
