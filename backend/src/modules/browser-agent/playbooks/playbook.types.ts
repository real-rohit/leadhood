/**
 * Setup helpers ("onboarding playbooks", docs/extension/build-plan.md Phase 3). A playbook is a
 * server-side list of steps with done-checks. Progress is never trusted from a client: every view
 * re-runs the checks, and the run resumes after the last check that passed, on any device.
 *
 * Rules kept in code (playbook-engine.util.ts and playbooks.spec.ts):
 * - a `humanOnly` step (sign in, pay, OTP, captcha, scan QR, consent) is always a hand-over;
 * - a secret (API key, token, client secret) is typed by a person on the page or app and goes
 *   straight to its save tool; it is never stored on the run, logged, or shown to a model;
 * - every tool runs through the MCP executor as the caller, so the AI Employees v2 gate decides;
 *   `ownerHold` steps become v2 owner holds (one Approvals inbox, no second approval system);
 * - desktop steps run as one WS8 browser task (`request_browser_task`); guide-only playbooks may
 *   only highlight, and `approveEach` steps (developers.facebook.com) ask the person every click.
 */

export type HumanOnlyReason =
  'sign_in' | 'pay' | 'otp' | 'captcha' | 'scan_qr' | 'consent';

export const HUMAN_ONLY_REASONS: readonly HumanOnlyReason[] = [
  'sign_in',
  'pay',
  'otp',
  'captcha',
  'scan_qr',
  'consent',
];

/** phone = works in the app and on the web, no extension; desktop = the browser helper does it. */
export type PlaybookSurface = 'phone' | 'desktop';

export type PlaybookRole = 'owner' | 'admin' | 'manager';

export type SecretKind =
  'gemini_key' | 'claude_key' | 'meta_token' | 'google_client_secret';

/** What the run has collected so far plus what the person typed for this step. */
export interface PlaybookCtx {
  collected: Record<string, unknown>;
  input: Record<string, unknown>;
}

export interface PlaybookCheck {
  /** A read tool (T0). */
  tool: string;
  args?: (ctx: PlaybookCtx) => Record<string, unknown>;
  /** Values to keep from the result (merged before `passed` runs). */
  collect?: (result: any, ctx: PlaybookCtx) => Record<string, unknown>;
  passed: (result: any, ctx: PlaybookCtx) => boolean;
}

export type PlaybookFieldKind =
  'text' | 'secret' | 'phone' | 'select' | 'members';

export interface PlaybookField {
  key: string;
  label: string;
  kind: PlaybookFieldKind;
  required?: boolean;
  placeholder?: string;
  options?: string[];
  maxLength?: number;
}

/** One tool call of a step. `args` returns null to skip the call. */
export interface PlaybookCall {
  tool: string;
  args: (ctx: PlaybookCtx) => Record<string, unknown> | null;
  /** Short English label for the Approvals card and the run log. */
  label: (ctx: PlaybookCtx) => string;
}

export interface PlaybookAction {
  /** One call, or one per item (e.g. one invite per member). */
  calls: (ctx: PlaybookCtx) => PlaybookCall[];
  /**
   * Owner decision 2026-11-10 (team setup): each call is an owner hold unless the owner pressed
   * the button themselves.
   */
  ownerHold?: boolean;
  /** Values to keep from a call's result (never a secret). */
  collect?: (
    result: any,
    call: PlaybookCall,
    ctx: PlaybookCtx,
  ) => Record<string, unknown>;
}

export type PlaybookStepKind = 'action' | 'human' | 'browser';

export interface PlaybookStep {
  id: string;
  /** English (i18n keys mirror it: webBrowserPlaybooks.steps.<playbook>.<step>). */
  title: string;
  help: string;
  kind: PlaybookStepKind;
  humanOnly?: HumanOnlyReason;
  /** Browser step on an approve-every-step site: every click is a hold for the person. */
  approveEach?: boolean;
  /** A page to open for this step: a Leadhood path ("/dashboard/…") or an https address. */
  link?: string;
  /** Or a link taken from what the run collected (a payment link). */
  linkFrom?: string;
  fields?: PlaybookField[];
  /** This step saves a secret the person types; `field` names it. */
  secret?: { saveAs: SecretKind; field: string };
  action?: PlaybookAction;
  check?: PlaybookCheck;
  /** Something to show while this step is current (the WhatsApp QR). */
  show?: {
    tool: string;
    args: (ctx: PlaybookCtx) => Record<string, unknown> | null;
  };
  optional?: boolean;
}

export interface Playbook {
  key: string;
  title: string;
  summary: string;
  surface: PlaybookSurface;
  /** Desktop only: the helper may only highlight and explain (Ads Manager, the FB feed, consoles). */
  guideOnly?: boolean;
  roles: readonly PlaybookRole[];
  /** Where the job is done (a Leadhood path or the outside site). */
  startUrl: string;
  /** The settings page whose "Do it with Leadhood Agent" button starts it. */
  settingsPage?: string;
  /** Order by value (ai-employees-v2-plan "Onboarding and browser help" §2). */
  order: number;
  steps: PlaybookStep[];
  /** Done-check of the whole job. Guide-only playbooks may have none (the person says done). */
  finalCheck?: PlaybookCheck;
}

export type StepStatus = 'done' | 'current' | 'todo' | 'skipped';

/** Saved on browser_playbook_runs.state (never a secret). */
export interface PlaybookRunState {
  collected?: Record<string, unknown>;
  /** Steps the person marked done (human steps with no check, optional steps skipped). */
  marked?: Record<string, 'done' | 'skipped'>;
  /** v2 holds this run asked for, by step. */
  holds?: Array<{
    holdId: string;
    stepId: string;
    tool: string;
    label: string;
    status: string;
    error?: string | null;
  }>;
  /** Flat list of hold ids (jsonb ? lookups). */
  holdIds?: string[];
  /** The WS8 browser task of a desktop playbook. */
  browserTaskId?: string | null;
  lastError?: string | null;
  log?: Array<{ at: string; stepId: string; event: string; detail?: string }>;
}
