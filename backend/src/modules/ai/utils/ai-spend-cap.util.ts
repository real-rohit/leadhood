/**
 * Org-level daily Gemini/AI spend cap (ai-orchestration-redesign/06-...md §10-cost-incident). Thrown
 * by AiCoreService when an org has a configured `aiSettings.dailySpendCapUsd` and either today's
 * running spend has crossed it, or a prior trip already paused the org and hasn't been manually
 * cleared. A distinct error type (not a generic Error/message-substring match) so callers — notably
 * AiAgentService's top-level failure handler — can route it straight to the quiet provider-wait
 * handoff instead of scheduling a pointless retry against a cap that won't clear itself.
 */
export class AiSpendCapExceededError extends Error {
  readonly organizationId: string;
  readonly capUsd: number;
  readonly spentTodayUsd: number | null;
  readonly alreadyPaused: boolean;
  /** Which cap: 'day' | 'month' | a service name (replies, tasks, …) for a per-service cap. */
  readonly scope: string;
  /** The cap in credits as the owner set it (null = unknown); the text says credits, never $. */
  readonly capCredits: number | null;

  constructor(
    organizationId: string,
    capUsd: number,
    spentTodayUsd: number | null,
    alreadyPaused: boolean,
    scope = 'day',
    capCredits: number | null = null,
  ) {
    super(spendCapMessage(scope, capCredits, alreadyPaused));
    this.name = 'AiSpendCapExceededError';
    this.scope = scope;
    this.organizationId = organizationId;
    this.capUsd = capUsd;
    this.spentTodayUsd = spentTodayUsd;
    this.alreadyPaused = alreadyPaused;
    this.capCredits = capCredits && capCredits > 0 ? capCredits : null;
  }
}

/**
 * The text of a spend-cap stop (MCP answers, logs): credits only, e.g. "Today's 500-credit AI limit
 * is used up. AI is paused until an owner resumes it (AI Orchestration → Cost Controls)."
 */
export function spendCapMessage(scope: string, capCredits: number | null, alreadyPaused = false): string {
  const limit = capCredits && capCredits > 0 ? `${Math.round(capCredits).toLocaleString('en-IN')}-credit ` : '';
  if (scope === 'day' || scope === 'month') {
    const whose = scope === 'day' ? "Today's" : "This month's";
    return `${whose} ${limit}AI limit is used up. AI is paused${alreadyPaused ? '' : ' now'} until an owner resumes it (AI Orchestration → Cost Controls).`;
  }
  return `Today's ${limit}AI limit for ${scope} is used up. ${scope} is paused until tomorrow or until an owner raises the limit.`;
}

/**
 * AI credits used up (scope 'credits') or BYOK required with no key saved (scope 'byok_key').
 * Keeps the name AiSpendCapExceededError on purpose: every caller that already treats a spend cap
 * as "AI is off for this org, do not retry" (the bot's quiet hand-off, job skips) does the same here.
 * Unlike a USD cap it never sets spendCapPausedAt: AI comes back by itself when credits are added,
 * the month resets or a key is saved.
 */
export class AiCreditsExhaustedError extends AiSpendCapExceededError {
  readonly creditsLeft: number;
  readonly creditsNeeded: number;

  constructor(organizationId: string, creditsLeft: number, creditsNeeded = 0, scope: 'credits' | 'byok_key' = 'credits') {
    super(organizationId, 0, null, false, scope);
    this.message =
      scope === 'byok_key'
        ? `AI is off for org ${organizationId}: it must use its own AI key and none is saved.`
        : creditsNeeded > 0 && creditsLeft > 0
          ? `Not enough AI credits for org ${organizationId}: ${creditsLeft.toFixed(2)} left, about ${creditsNeeded.toFixed(2)} needed.`
          : `AI credits used up for org ${organizationId}.`;
    this.name = 'AiSpendCapExceededError';
    this.creditsLeft = creditsLeft;
    this.creditsNeeded = creditsNeeded;
  }
}

/** Org-wide stops: the whole AI turn ends (not a single side step). */
export const ORG_WIDE_CAP_SCOPES = ['day', 'month', 'credits', 'byok_key'];

/** The error means "AI credits used up / no own key" (show the upsell, never retry). */
export function isCreditsError(e: unknown): e is AiCreditsExhaustedError {
  const err = e as { name?: string; scope?: string } | null;
  return !!err && err.name === 'AiSpendCapExceededError' && (err.scope === 'credits' || err.scope === 'byok_key');
}

/**
 * A per-service cap (scope = a service name, not 'day' / 'month') stops only that service. Inside the
 * customer reply turn the side steps (message_context_analysis → 'decisions', deterministic
 * extraction → 'extraction', validate → 'checks') catch this and carry on with defaults; only the
 * org-wide caps and the 'replies' service itself may stop the reply.
 */
export function isServiceCapError(e: unknown): e is AiSpendCapExceededError {
  const err = e as { name?: string; scope?: string } | null;
  return !!err && err.name === 'AiSpendCapExceededError' && !!err.scope && !ORG_WIDE_CAP_SCOPES.includes(err.scope);
}

/**
 * Run a side step of the customer reply turn and fall back to `fallback` when only its service is at
 * its daily cap (the reply goes on without that step). Org-wide day / month caps and every other
 * error are re-thrown, so they still reach the handoff path.
 */
export async function withServiceCapFallback<T>(
  step: Promise<T>,
  fallback: () => T,
  onSkipped?: (err: AiSpendCapExceededError) => void,
): Promise<T> {
  try {
    return await step;
  } catch (err) {
    if (!isServiceCapError(err)) throw err;
    onSkipped?.(err);
    return fallback();
  }
}

/** UTC-day-scoped so the running total rolls over at midnight UTC regardless of server TZ. */
export function getSpendCapRedisKey(organizationId: string, date = new Date()): string {
  const day = date.toISOString().slice(0, 10);
  return `ai:spend:${organizationId}:${day}`;
}

// ---------------------------------------------------------------------------------------------
// Budget state machine (roadmap R4, 2026-11). Pure helpers: settings, Redis keys and the event
// evaluation. The watch service (ai-budget-watch.service.ts) feeds them numbers every 10 minutes;
// AiCoreService enforces the hard caps at call time.
// ---------------------------------------------------------------------------------------------

import { AI_SERVICES, type AiService } from './ai-service-routing.util.js';

export const BUDGET_ALERT_CHANNELS = ['app', 'whatsapp', 'both'] as const;
export type BudgetAlertChannel = (typeof BUDGET_ALERT_CHANNELS)[number];

export interface AiBudgetSettings {
  /**
   * Hard daily cap in USD (0 / null = none). AI pauses org-wide when reached. When the owner set the
   * cap in credits this is that credit number at today's rate (the check stays in USD).
   */
  dailySpendCapUsd: number | null;
  /** Hard monthly cap in USD (0 / null = none). AI pauses org-wide when reached. */
  monthlySpendCapUsd: number | null;
  /** Warning steps as % of the daily or monthly cap, ascending (default 85 then 95). */
  softAlertPcts: number[];
  /** Per-service daily cap in USD; a service at its cap pauses only itself. */
  serviceDailyCapUsd: Partial<Record<AiService, number>>;
  /**
   * The same caps in credits, as the owner set them (owner 2026-11-25: limits are set in credits).
   * Old USD-only caps show here as credits at today's rate. Null = no cap or the rate is unknown.
   */
  dailySpendCapCredits: number | null;
  monthlySpendCapCredits: number | null;
  serviceDailyCapCredits: Partial<Record<AiService, number>>;
  /** Today's spend or calls > multiplier × the 7-day median of the same hour = anomaly (0 = off). */
  anomalyMultiplier: number;
  /** Where budget alerts go: in-app notification, WhatsApp through the default notifier, or both. */
  alertChannel: BudgetAlertChannel;
}

export const DEFAULT_SOFT_ALERT_PCTS = [85, 95];
/** aiSettings keys the budget patch owns (web PUT /ai/settings and MCP both validate them). */
export const BUDGET_SETTING_FIELDS = [
  'dailySpendCapCredits',
  'monthlySpendCapCredits',
  'serviceDailyCapCredits',
  'dailySpendCapUsd',
  'monthlySpendCapUsd',
  'softAlertPcts',
  'serviceDailyCapUsd',
  'anomalyMultiplier',
  'alertChannel',
] as const;
export const DEFAULT_ANOMALY_MULTIPLIER = 2;

const posOrNull = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** A USD cap as whole credits (rounded to nearest, never 0 for a real cap). */
export function capCreditsFromUsd(usd: number, creditsPerUsd: number): number | null {
  if (!(creditsPerUsd > 0) || !(usd > 0)) return null;
  return Math.max(1, Math.round(usd * creditsPerUsd));
}

/** A credit cap as the USD the check compares with (6 decimals). */
export function capUsdFromCredits(credits: number, creditsPerUsd: number): number | null {
  if (!(creditsPerUsd > 0) || !(credits > 0)) return null;
  return Math.round((credits / creditsPerUsd) * 1e6) / 1e6;
}

/**
 * One cap from its two stored forms. A credit cap wins and is turned into USD at today's rate, so a
 * later rate change keeps the owner's credit number (the USD moves). Without a rate the USD saved
 * next to it (the value at the time it was set) is used. A USD-only cap (set before credits) stays
 * as it is and is shown in credits at today's rate.
 */
function resolveCap(usdRaw: unknown, creditsRaw: unknown, rate: number): { usd: number | null; credits: number | null } {
  const credits = posOrNull(creditsRaw);
  const usd = posOrNull(usdRaw);
  if (credits) return { usd: capUsdFromCredits(credits, rate) ?? usd, credits };
  return { usd, credits: usd ? capCreditsFromUsd(usd, rate) : null };
}

/** Does this aiSettings hold any cap at all (skip the rate lookup when not)? */
export function hasAnySpendCap(ai: Record<string, any> | null | undefined): boolean {
  const s = ai || {};
  const anyIn = (o: unknown) => !!o && typeof o === 'object' && Object.values(o as Record<string, unknown>).some((v) => posOrNull(v));
  return !!(
    posOrNull(s.dailySpendCapUsd) ||
    posOrNull(s.dailySpendCapCredits) ||
    posOrNull(s.monthlySpendCapUsd) ||
    posOrNull(s.monthlySpendCapCredits) ||
    anyIn(s.serviceDailyCapUsd) ||
    anyIn(s.serviceDailyCapCredits)
  );
}

/**
 * aiSettings → budget settings with defaults. Unknown or bad values fall back to the default.
 * `creditsPerUsd` (the platform rate, AiCoreService.estimateCredits(1)) turns credit caps into the
 * USD the checks use; 0 = unknown (credit caps then use the USD saved with them).
 */
export function resolveBudgetSettings(ai: Record<string, any> | null | undefined, creditsPerUsd = 0): AiBudgetSettings {
  const s = ai || {};
  const rate = Number.isFinite(creditsPerUsd) && creditsPerUsd > 0 ? creditsPerUsd : 0;
  const pcts = Array.isArray(s.softAlertPcts)
    ? [...new Set(s.softAlertPcts.map((p: unknown) => Math.round(Number(p))).filter((p: number) => p > 0 && p < 100))].sort(
        (a, b) => a - b,
      )
    : DEFAULT_SOFT_ALERT_PCTS;
  const caps: Partial<Record<AiService, number>> = {};
  const capCredits: Partial<Record<AiService, number>> = {};
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const rawUsd = obj(s.serviceDailyCapUsd);
  const rawCredits = obj(s.serviceDailyCapCredits);
  for (const svc of AI_SERVICES) {
    const cap = resolveCap(rawUsd[svc], rawCredits[svc], rate);
    if (cap.usd) caps[svc] = cap.usd;
    if (cap.credits) capCredits[svc] = cap.credits;
  }
  const day = resolveCap(s.dailySpendCapUsd, s.dailySpendCapCredits, rate);
  const month = resolveCap(s.monthlySpendCapUsd, s.monthlySpendCapCredits, rate);
  const mult = Number(s.anomalyMultiplier);
  return {
    dailySpendCapUsd: day.usd,
    monthlySpendCapUsd: month.usd,
    softAlertPcts: pcts.length ? pcts : DEFAULT_SOFT_ALERT_PCTS,
    serviceDailyCapUsd: caps,
    dailySpendCapCredits: day.credits,
    monthlySpendCapCredits: month.credits,
    serviceDailyCapCredits: capCredits,
    anomalyMultiplier: s.anomalyMultiplier === 0 || s.anomalyMultiplier === null ? 0 : Number.isFinite(mult) && mult >= 1 ? mult : DEFAULT_ANOMALY_MULTIPLIER,
    alertChannel: (BUDGET_ALERT_CHANNELS as readonly string[]).includes(s.alertChannel) ? s.alertChannel : 'app',
  };
}

const capNumber = (field: string, v: unknown): number => {
  const n = v === null ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${field} must be a number >= 0 (0 removes the cap)`);
  return n;
};

/**
 * Patch from UI / MCP args → aiSettings fields (only the given ones). Throws on bad input.
 *
 * Caps come in credits (`dailySpendCapCredits`, `monthlySpendCapCredits`, `serviceDailyCapCredits`)
 * or, for older callers, USD. A credit cap is stored as typed (whole credits) with the USD at
 * today's rate next to it (a fallback when the rate cannot be read); a USD cap clears the credit
 * one so the two never disagree. Credits win when both are sent. Per-service caps merge into the
 * saved ones (`current` = the saved aiSettings), so sending one service never wipes the others.
 */
export function buildBudgetPatch(
  args: Record<string, unknown>,
  opts: { creditsPerUsd?: number; current?: Record<string, any> | null } = {},
): Record<string, unknown> {
  const rate = Number(opts.creditsPerUsd) > 0 ? Number(opts.creditsPerUsd) : 0;
  const patch: Record<string, unknown> = {};
  for (const [usdField, creditField] of [
    ['dailySpendCapUsd', 'dailySpendCapCredits'],
    ['monthlySpendCapUsd', 'monthlySpendCapCredits'],
  ] as const) {
    if (args[creditField] !== undefined) {
      const n = Math.round(capNumber(creditField, args[creditField]));
      patch[creditField] = n > 0 ? n : null;
      patch[usdField] = n > 0 ? capUsdFromCredits(n, rate) : null;
    } else if (args[usdField] !== undefined) {
      const n = capNumber(usdField, args[usdField]);
      patch[usdField] = n > 0 ? n : null;
      patch[creditField] = null;
    }
  }
  if (args.softAlertPcts !== undefined) {
    if (!Array.isArray(args.softAlertPcts)) throw new Error('softAlertPcts must be a list of percentages');
    const pcts = [...new Set(args.softAlertPcts.map((p) => Math.round(Number(p))))].filter(
      (p) => Number.isFinite(p) && p > 0 && p < 100,
    );
    patch.softAlertPcts = pcts.length ? pcts.sort((a, b) => a - b) : DEFAULT_SOFT_ALERT_PCTS;
  }
  const serviceMap = (field: 'serviceDailyCapCredits' | 'serviceDailyCapUsd'): Record<string, number | null> | null => {
    const raw = args[field];
    if (raw === undefined) return null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`${field} must be an object { service: ${field === 'serviceDailyCapUsd' ? 'usd' : 'credits'} }`);
    }
    const out: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!(AI_SERVICES as readonly string[]).includes(k)) {
        throw new Error(`${field}: unknown service "${k}" (${AI_SERVICES.join(', ')})`);
      }
      const n = v === null ? 0 : Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${field}.${k} must be a number >= 0`);
      out[k] = n > 0 ? n : null;
    }
    return out;
  };
  const svcCredits = serviceMap('serviceDailyCapCredits');
  const svcUsd = serviceMap('serviceDailyCapUsd');
  if (svcCredits || svcUsd) {
    const cur = opts.current || {};
    const plain = (v: unknown): Record<string, number> => {
      const o: Record<string, number> = {};
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
          const n = posOrNull(x);
          if (n) o[k] = n;
        }
      }
      return o;
    };
    const usdOut = plain(cur.serviceDailyCapUsd);
    const creditsOut = plain(cur.serviceDailyCapCredits);
    // USD first, then credits: a service sent in both ends up as the credit cap.
    for (const [k, n] of Object.entries(svcUsd || {})) {
      delete creditsOut[k];
      if (n) usdOut[k] = n;
      else delete usdOut[k];
    }
    for (const [k, n] of Object.entries(svcCredits || {})) {
      const credits = n ? Math.round(n) : 0;
      if (credits > 0) {
        creditsOut[k] = credits;
        const usd = capUsdFromCredits(credits, rate);
        if (usd) usdOut[k] = usd;
        else delete usdOut[k];
      } else {
        delete creditsOut[k];
        delete usdOut[k];
      }
    }
    patch.serviceDailyCapUsd = usdOut;
    patch.serviceDailyCapCredits = creditsOut;
  }
  if (args.anomalyMultiplier !== undefined) {
    const n = args.anomalyMultiplier === null ? 0 : Number(args.anomalyMultiplier);
    if (!Number.isFinite(n) || n < 0 || (n > 0 && n < 1)) {
      throw new Error('anomalyMultiplier must be 0 (off) or a number >= 1');
    }
    patch.anomalyMultiplier = n;
  }
  if (args.alertChannel !== undefined) {
    if (!(BUDGET_ALERT_CHANNELS as readonly string[]).includes(String(args.alertChannel))) {
      throw new Error(`alertChannel must be one of: ${BUDGET_ALERT_CHANNELS.join(', ')}`);
    }
    patch.alertChannel = args.alertChannel;
  }
  return patch;
}

/** Running monthly total, UTC month (same clock as the daily key). */
export function getMonthlySpendRedisKey(organizationId: string, date = new Date()): string {
  return `ai:spend:${organizationId}:${date.toISOString().slice(0, 7)}`;
}

/**
 * "Already alerted" marker for one budget event key (watch + call-time trips share it). Day and
 * service events are per UTC day; a month event (`month:85`, `month:100`, `month:pace`) is per UTC
 * month, so the owner hears about the monthly cap once, not every day until the month ends.
 */
export function budgetAlertedRedisKey(organizationId: string, eventKey: string, date = new Date()): string {
  const period = eventKey.startsWith('month:') ? date.toISOString().slice(0, 7) : date.toISOString().slice(0, 10);
  return `ai:budget:alerted:${organizationId}:${period}:${eventKey}`;
}

/** How long the alerted marker lives: a little past the period it covers. */
export function budgetAlertTtlSeconds(eventKey: string): number {
  return eventKey.startsWith('month:') ? 32 * 24 * 60 * 60 : 30 * 60 * 60;
}

/** Running daily total of one service (replies, checks, …). */
export function getServiceSpendRedisKey(organizationId: string, service: AiService, date = new Date()): string {
  return `ai:spend:${organizationId}:${date.toISOString().slice(0, 10)}:${service}`;
}

export const BUDGET_EVENT_KINDS = [
  'soft_budget_crossed',
  'threshold_crossed',
  'budget_crossed',
  'service_budget_crossed',
  'projected_limit_exceeded',
  'spend_anomaly',
  'runaway_turn',
] as const;
export type BudgetEventKind = (typeof BUDGET_EVENT_KINDS)[number];

export interface BudgetEvent {
  kind: BudgetEventKind;
  /** Which cap or signal: day | month | a service name | hour. */
  scope: string;
  /** Stable per day: the watch sends each key once per org per day. */
  key: string;
  spentUsd: number;
  capUsd: number | null;
  /** The cap in credits as the owner set it (shown in alerts instead of the USD). */
  capCredits?: number | null;
  /** Percent of the cap, or the multiple for anomalies. */
  ratio: number;
  detail?: string;
  /** projected_limit_exceeded: spend by the end of the period at today's pace (USD). */
  projectedUsd?: number;
  /** spend_anomaly: the usual spend of this hour (USD). */
  usualUsd?: number;
}

export interface BudgetSnapshot {
  settings: AiBudgetSettings;
  daySpendUsd: number;
  monthSpendUsd: number;
  serviceSpendUsd: Partial<Record<AiService, number>>;
  /** 0–1 share of the org-timezone day already elapsed. */
  dayFraction: number;
  /** 0–1 share of the month already elapsed. */
  monthFraction: number;
  /** This hour so far vs. the median of the same hour over the trailing 7 days. */
  hour?: { spendUsd: number; calls: number; medianSpendUsd: number; medianCalls: number };
  /** Calls this tick that look like runaway turns (finish_reason max_tokens, prompt > 80k, > 6 rounds). */
  runawayTurns?: Array<{ operationType: string; reason: string }>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Which budget events are true right now. The first soft step is `soft_budget_crossed`, later
 * steps `threshold_crossed`; a hard cap reached is `budget_crossed`. Pace projection fires after a
 * quarter of the period: spend / fraction-elapsed > cap.
 */
export function evaluateBudget(s: BudgetSnapshot): BudgetEvent[] {
  const out: BudgetEvent[] = [];
  const st = s.settings;
  const steps = (scope: 'day' | 'month', spend: number, cap: number | null, fraction: number) => {
    if (!cap) return;
    const capCredits = scope === 'day' ? st.dailySpendCapCredits : st.monthlySpendCapCredits;
    const pct = (spend / cap) * 100;
    if (pct >= 100) {
      out.push({ kind: 'budget_crossed', scope, key: `${scope}:100`, spentUsd: r2(spend), capUsd: cap, capCredits, ratio: r2(pct) });
      return;
    }
    const crossed = st.softAlertPcts.filter((p) => pct >= p);
    crossed.forEach((p, i) =>
      out.push({
        kind: i === 0 ? 'soft_budget_crossed' : 'threshold_crossed',
        scope,
        key: `${scope}:${p}`,
        spentUsd: r2(spend),
        capUsd: cap,
        capCredits,
        ratio: r2(pct),
      }),
    );
    if (fraction >= 0.25 && fraction < 1 && spend / fraction > cap) {
      out.push({
        kind: 'projected_limit_exceeded',
        scope,
        key: `${scope}:pace`,
        spentUsd: r2(spend),
        capUsd: cap,
        capCredits,
        ratio: r2((spend / fraction / cap) * 100),
        projectedUsd: r2(spend / fraction),
      });
    }
  };
  steps('day', s.daySpendUsd, st.dailySpendCapUsd, s.dayFraction);
  steps('month', s.monthSpendUsd, st.monthlySpendCapUsd, s.monthFraction);

  for (const svc of AI_SERVICES) {
    const cap = st.serviceDailyCapUsd[svc];
    const spend = s.serviceSpendUsd[svc] || 0;
    if (cap && spend >= cap) {
      out.push({
        kind: 'service_budget_crossed',
        scope: svc,
        key: `service:${svc}`,
        spentUsd: r2(spend),
        capUsd: cap,
        capCredits: st.serviceDailyCapCredits[svc] ?? null,
        ratio: r2((spend / cap) * 100),
      });
    }
  }

  if (s.hour && st.anomalyMultiplier > 0) {
    const h = s.hour;
    // A baseline of $0.02 / 10 calls keeps a quiet night hour from flagging the first morning call.
    const spendBase = Math.max(h.medianSpendUsd, 0.02);
    const callBase = Math.max(h.medianCalls, 10);
    if (h.spendUsd > st.anomalyMultiplier * spendBase || h.calls > st.anomalyMultiplier * callBase) {
      const mult = Math.max(h.spendUsd / spendBase, h.calls / callBase);
      out.push({
        kind: 'spend_anomaly',
        scope: 'hour',
        key: 'hour:anomaly',
        spentUsd: r2(h.spendUsd),
        capUsd: null,
        ratio: r2(mult),
        usualUsd: r2(h.medianSpendUsd),
        detail: `${h.calls} calls this hour vs. a usual ${Math.round(h.medianCalls)} calls`,
      });
    }
  }

  if (s.runawayTurns?.length) {
    out.push({
      kind: 'runaway_turn',
      scope: 'turn',
      key: 'turn:runaway',
      spentUsd: 0,
      capUsd: null,
      ratio: s.runawayTurns.length,
      detail: s.runawayTurns
        .slice(0, 3)
        .map((t) => `${t.operationType}: ${t.reason}`)
        .join('; '),
    });
  }
  return out;
}

/**
 * Owner-facing text for one event (English; alerts are app text). Amounts are shown in credits
 * only (creditsPerUsd = the platform rate); without a rate the amounts are left out.
 */
export function budgetEventText(e: BudgetEvent, creditsPerUsd = 0): { title: string; body: string } {
  const fmt = (n: number) => `${n.toLocaleString('en-IN')} credits`;
  const credits = (usd: number | null | undefined, cap = false) => {
    if (!(creditsPerUsd > 0) || usd == null) return '';
    const n = cap ? Math.round(usd * creditsPerUsd) : Math.ceil(usd * creditsPerUsd - 1e-9);
    return fmt(Math.max(usd > 0 ? 1 : 0, n));
  };
  // The owner's own credit number when the cap was set in credits (a rate change never shows 1,499).
  const capN = e.capCredits && e.capCredits > 0 ? e.capCredits : creditsPerUsd > 0 && e.capUsd ? Math.max(1, Math.round(e.capUsd * creditsPerUsd)) : null;
  const cap = capN ? fmt(capN) : 'set';
  const capLimit = capN ? `${capN.toLocaleString('en-IN')}-credit` : '';
  const spent = credits(e.spentUsd);
  const period = e.scope === 'day' ? 'daily' : e.scope === 'month' ? 'monthly' : e.scope;
  const whose = e.scope === 'day' ? "Today's" : e.scope === 'month' ? "This month's" : `Today's ${e.scope}`;
  switch (e.kind) {
    case 'soft_budget_crossed':
    case 'threshold_crossed':
      return {
        title: `AI use at ${Math.round(e.ratio)}% of the ${period} credit limit`,
        body: spent
          ? `${spent} of the ${cap} ${period} AI limit is used. AI keeps working; it pauses at 100%.`
          : `${Math.round(e.ratio)}% of the ${period} AI credit limit is used. AI keeps working; it pauses at 100%.`,
      };
    case 'budget_crossed':
      return {
        title: `AI paused: ${period} credit limit reached`,
        body: `${whose} ${capLimit ? `${capLimit} ` : ''}AI limit is used up. AI is paused for the whole workspace. Resume from AI Orchestration → Cost Controls.`,
      };
    case 'service_budget_crossed': {
      const effect =
        e.scope === 'replies'
          ? 'Customer replies are paused for today and chats go to the team; other jobs keep running.'
          : e.scope === 'decisions' || e.scope === 'extraction' || e.scope === 'checks'
            ? `Customer replies keep going without this step (${e.scope} runs with defaults); other jobs keep running.`
            : 'Customer replies and other jobs keep running.';
      return {
        title: `AI "${e.scope}" jobs paused for today`,
        body: `${whose} ${capLimit ? `${capLimit} ` : ''}AI limit is used up. ${effect} ${e.scope} resumes tomorrow or after you raise the limit.`,
      };
    }
    case 'projected_limit_exceeded':
      return {
        title: `AI use on pace to pass the ${period} credit limit`,
        body: spent
          ? `${spent} so far; about ${credits(e.projectedUsd)} by the end of the ${e.scope} at this pace. The limit is ${cap}.`
          : `At this pace AI use passes the ${period} credit limit (${Math.round(e.ratio)}% of it) by the end of the ${e.scope}.`,
      };
    case 'spend_anomaly':
      return {
        title: `AI use spike: ${e.ratio}x the usual`,
        body: `${e.detail}${spent && e.usualUsd != null ? `; ${spent} of AI this hour vs. a usual ${credits(e.usualUsd)}` : ''}. Check AI Monitoring for the operation behind it.`,
      };
    case 'runaway_turn':
      return {
        title: `${e.ratio} runaway AI call(s) in the last 10 minutes`,
        body: `${e.detail}. These calls hit the output limit or carried an oversized prompt.`,
      };
  }
}

/** Credits already used (status screens): 4 decimals below 1, 2 below 10, whole above. 0 without a rate. */
export function spentCreditsFromUsd(usd: number, creditsPerUsd: number): number {
  if (!(creditsPerUsd > 0) || !(usd > 0)) return 0;
  const c = usd * creditsPerUsd;
  if (c < 1) return Math.round(c * 10_000) / 10_000;
  return c < 10 ? Math.round(c * 100) / 100 : Math.round(c);
}
