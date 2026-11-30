/**
 * Agent Watch (CONTRACT §7 + §7 additions, spec §3.9): how urgent each open thing is, what the
 * ladder does about it, the daily attention budget, the quiet map and the server-rendered
 * kind label / icon hint. Pure functions; AssistantWatchService loads the data and keeps the
 * per-item state in Redis.
 */
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import { MESSAGES } from '../task-engine/i18n/messages.js';
import type {
  AssistantLanguage,
  DirectivePriorityLevel,
  NudgeKind,
  WatchIconHint,
  WatchItem,
  WatchKind,
  WatchSettings,
  WatchTier,
  WatchUrgency,
} from './assistant.types.js';
import { WATCH_KINDS } from './assistant.types.js';

export const DEFAULT_WATCH: WatchSettings = {
  enabled: true,
  startHour: 9,
  endHour: 21,
  hotReplyMinutes: 15,
  escalateAfterMinutes: 60,
  notifyManagers: true,
  assistantDailyUsd: 2.5,
  memberDailyBudgetUsd: 0.4,
  dailyInterjections: 3,
  nudges: {},
  handoffUrgentAfterMin: 15,
};

/** Highest daily USD cap accepted (a typo guard, not a plan limit). */
export const MAX_DAILY_USD = 1000;

export const NUDGE_KINDS: readonly NudgeKind[] = ['handoff', 'promise_due', 'quote_waiting', 'going_cold', 'buying_signal', 'visit_tomorrow'];

const int = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : dflt;
};

/** USD amount, 0 or more, 2 decimals; anything else = the default. */
const usd = (v: unknown, dflt: number) => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0) return dflt;
  return Math.round(Math.min(n, MAX_DAILY_USD) * 100) / 100;
};

/**
 * Fills the defaults of the fields Agent Watch itself reads. Other `assistantWatch` fields
 * (coachPrecompute, quoteMode, nightlyPrep, …) pass through untouched for their owners.
 */
export function resolveWatchSettings(raw: unknown): WatchSettings {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const hot = int(r.hotReplyMinutes, 5, 240, DEFAULT_WATCH.hotReplyMinutes);
  const nudgesRaw = (r.nudges && typeof r.nudges === 'object' && !Array.isArray(r.nudges) ? r.nudges : {}) as Record<string, unknown>;
  const nudges: Partial<Record<NudgeKind, boolean>> = {};
  for (const k of NUDGE_KINDS) if (typeof nudgesRaw[k] === 'boolean') nudges[k] = nudgesRaw[k] as boolean;
  const { enabled: _e, startHour: _s, endHour: _h, hotReplyMinutes: _m, escalateAfterMinutes: _x, notifyManagers: _n, dailyInterjections: _d, nudges: _g, handoffUrgentAfterMin: _u, ...rest } = r;
  return {
    ...(rest as Partial<WatchSettings>),
    enabled: r.enabled !== false,
    startHour: int(r.startHour, 0, 23, DEFAULT_WATCH.startHour),
    endHour: int(r.endHour, 1, 24, DEFAULT_WATCH.endHour),
    hotReplyMinutes: hot,
    escalateAfterMinutes: int(r.escalateAfterMinutes, 15, 24 * 60, DEFAULT_WATCH.escalateAfterMinutes),
    notifyManagers: r.notifyManagers !== false,
    assistantDailyUsd: usd(r.assistantDailyUsd, DEFAULT_WATCH.assistantDailyUsd),
    memberDailyBudgetUsd: usd(r.memberDailyBudgetUsd, DEFAULT_WATCH.memberDailyBudgetUsd),
    dailyInterjections: int(r.dailyInterjections, 1, 5, DEFAULT_WATCH.dailyInterjections!),
    nudges,
    handoffUrgentAfterMin: int(r.handoffUrgentAfterMin, 5, 240, hot),
  };
}

/** Inside working hours (org-local hour). start > end = window over midnight. */
export function inWorkingHours(localHour: number, s: WatchSettings): boolean {
  if (s.startHour === s.endHour) return true;
  if (s.startHour < s.endHour) return localHour >= s.startHour && localHour < s.endHour;
  return localHour >= s.startHour || localHour < s.endHour;
}

const MIN = 60_000;
export const DAY_MS = 24 * 3600_000;

/* ---------- tiers, labels, icons ---------- */

/** Alerts persist until acted / dismissed and chime; suggestions are silent and auto-dismiss (rule 7). */
export const WATCH_TIER: Record<WatchKind, WatchTier> = {
  directive: 'alert',
  task_due: 'alert',
  task_overdue: 'alert',
  hot_reply: 'alert',
  followup_due: 'alert',
  ai_down: 'alert',
  handoff: 'alert',
  customer_wrote: 'alert',
  promise_due: 'alert',
  budget_warning: 'alert',
  watch_stalled: 'alert',
  quote_waiting: 'suggestion',
  going_cold: 'suggestion',
  call_summary_ready: 'suggestion',
  visit_tomorrow: 'suggestion',
  buying_signal: 'suggestion',
  edition_missing: 'suggestion',
};

export const WATCH_ICON: Record<WatchKind, WatchIconHint> = {
  directive: 'info',
  task_due: 'alarm',
  task_overdue: 'alarm',
  hot_reply: 'reply',
  followup_due: 'alarm',
  ai_down: 'budget',
  handoff: 'handoff',
  customer_wrote: 'reply',
  promise_due: 'promise',
  quote_waiting: 'quote',
  going_cold: 'cold',
  call_summary_ready: 'info',
  visit_tomorrow: 'alarm',
  buying_signal: 'quote',
  budget_warning: 'budget',
  watch_stalled: 'budget',
  edition_missing: 'info',
};

export const tierOf = (kind: string): WatchTier => WATCH_TIER[kind as WatchKind] ?? 'suggestion';

/** Kinds that are never a sound or a haptic, in-app only (spec §3.9). */
export const SILENT_KINDS: ReadonlySet<WatchKind> = new Set<WatchKind>(['call_summary_ready', 'edition_missing']);

/**
 * Server-rendered `kindLabel` (member language) + generic `iconHint` for every item; unknown
 * kinds get "Attention" + info so old builds still show something sensible (rule 10).
 */
export function watchKindMeta(kind: string, lang: AssistantLanguage): { kindLabel: string; iconHint: WatchIconHint } {
  const key = `assistant.watch.kind.${kind}` as MessageKey;
  const known = (WATCH_KINDS as readonly string[]).includes(kind) && key in MESSAGES;
  return {
    kindLabel: tr(lang, known ? key : 'assistant.watch.attention'),
    iconHint: WATCH_ICON[kind as WatchKind] ?? 'info',
  };
}

export function withKindMeta<T extends Pick<WatchItem, 'kind'>>(item: T, lang: AssistantLanguage): T & { kindLabel: string; iconHint: WatchIconHint } {
  return { ...item, ...watchKindMeta(item.kind, lang) };
}

/* ---------- urgency ---------- */

/**
 * Urgency from what the item is and how long it has waited (no state).
 * `ageMin` = minutes since it started to matter (negative = not yet, e.g. a task due in 10 min).
 */
export function baseUrgency(input: {
  kind: WatchKind;
  ageMin: number;
  /** directive: seen already. */
  seen?: boolean;
  /** task priority: urgent / high make it climb faster. */
  priority?: string | null;
  /** directive priorityLevel (Instructions v2): urgent / high climb faster. */
  priorityLevel?: DirectivePriorityLevel | null;
  hotReplyMinutes?: number;
  /** handoff: minutes untouched before the first interjection (= hotReplyMinutes unless set). */
  handoffUrgentAfterMin?: number;
  /** handoff: the escalation task SLA in minutes → critical. */
  slaMinutes?: number;
  /** directive schedule: a daily occurrence starts info. */
  schedule?: 'once' | 'daily' | 'until_done' | null;
}): WatchUrgency {
  const age = input.ageMin;
  const hot = input.priority === 'urgent' || input.priority === 'high';
  switch (input.kind) {
    case 'directive': {
      const level = input.priorityLevel ?? 'normal';
      if (level === 'urgent') {
        // The boss said urgent: important straight away, urgent after 30 min, critical after 3 h.
        if (input.seen) return age < 180 ? 'important' : 'urgent';
        return age < 30 ? 'important' : age < 180 ? 'urgent' : 'critical';
      }
      if (level === 'high') {
        if (input.seen) return age < 12 * 60 ? 'info' : 'important';
        return age < 15 ? 'info' : age < 120 ? 'important' : 'urgent';
      }
      if (input.seen) return age < 24 * 60 ? 'info' : 'important';
      if (input.schedule === 'daily' && age < 30) return 'info';
      return age < 30 ? 'info' : age < 180 ? 'important' : 'urgent';
    }
    case 'task_due':
      // Due within 15 min: a promise / urgent task alarms now, the rest wait for the digest.
      return hot ? 'urgent' : 'important';
    case 'task_overdue':
      if (hot) return age < 15 ? 'important' : 'urgent';
      return age < 30 ? 'important' : age < 120 ? 'important' : 'urgent';
    case 'hot_reply': {
      // A customer waiting is the most expensive miss: alarm straight away.
      void input.hotReplyMinutes;
      return 'urgent';
    }
    case 'followup_due':
      return age < 30 ? 'info' : age < 120 ? 'important' : 'urgent';
    case 'handoff': {
      // Starts important WITHOUT a push (the escalation WhatsApp / action card is the push),
      // urgent once untouched for handoffUrgentAfterMin (first interjection), critical at the task SLA.
      const urgentAt = input.handoffUrgentAfterMin ?? input.hotReplyMinutes ?? DEFAULT_WATCH.hotReplyMinutes;
      const slaAt = Math.max(urgentAt + 1, input.slaMinutes ?? DEFAULT_WATCH.escalateAfterMinutes);
      if (age >= slaAt) return 'critical';
      return age >= urgentAt ? 'urgent' : 'important';
    }
    case 'customer_wrote': {
      const hotAt = input.hotReplyMinutes ?? DEFAULT_WATCH.hotReplyMinutes;
      return age >= hotAt ? 'urgent' : 'important';
    }
    case 'promise_due':
      // "I'll send the rate by 4" — info while it is coming up, important when due, urgent an hour late.
      if (age < 0) return 'info';
      return age < 60 ? 'important' : 'urgent';
    case 'quote_waiting':
      return age < 48 * 60 ? 'info' : 'important';
    case 'budget_warning':
      return 'important';
    case 'watch_stalled':
      return 'urgent';
    case 'ai_down':
      return 'critical';
    case 'going_cold':
    case 'buying_signal':
    case 'visit_tomorrow':
    case 'call_summary_ready':
    case 'edition_missing':
    default:
      return 'info';
  }
}

export const URGENCY_ORDER: Record<WatchUrgency, number> = { info: 0, important: 1, urgent: 2, critical: 3 };

/**
 * Score for ordering and for "which one interjects": utility (urgency, tier, age) minus
 * disruption (suggestions cost attention; a kind the member asked to see less of costs more).
 */
export function scoreWatchItem(item: WatchItem, now = Date.now(), opts: { quiet?: boolean } = {}): number {
  const urgency = URGENCY_ORDER[item.urgency] * 100;
  const tier = tierOf(item.kind) === 'alert' ? 30 : 0;
  const startedAt = new Date(item.since || item.dueAt || now).getTime();
  const ageMin = Number.isFinite(startedAt) ? Math.max(0, (now - startedAt) / MIN) : 0;
  const age = Math.min(25, ageMin / 10);
  const disruption = (tierOf(item.kind) === 'suggestion' ? 10 : 0) + (opts.quiet ? 50 : 0);
  return urgency + tier + age - disruption;
}

/** Most urgent first, alerts before suggestions, then oldest. */
export function sortWatchItems(items: WatchItem[], now = Date.now()): WatchItem[] {
  return [...items].sort((a, b) => {
    const u = URGENCY_ORDER[b.urgency] - URGENCY_ORDER[a.urgency];
    if (u) return u;
    const s = scoreWatchItem(b, now) - scoreWatchItem(a, now);
    if (Math.abs(s) > 0.001) return s;
    return (a.since || a.dueAt || '').localeCompare(b.since || b.dueAt || '');
  });
}

/* ---------- quiet map ("Fewer like this") ---------- */

export const QUIET_DAYS = 7;
export type QuietMap = Partial<Record<string, { until: string }>>;

/** Member tapped "Fewer like this" on a kind: quiet for 7 days (replaces an earlier date). */
export function withFewer(map: QuietMap | null | undefined, kind: string, now = Date.now()): QuietMap {
  const next: QuietMap = { ...(map || {}) };
  next[kind] = { until: new Date(now + QUIET_DAYS * DAY_MS).toISOString() };
  return next;
}

/** Still quiet? Unknown / malformed dates are not quiet. */
export function isQuiet(map: QuietMap | null | undefined, kind: string, now = Date.now()): boolean {
  const until = map?.[kind]?.until;
  if (!until) return false;
  const t = new Date(until).getTime();
  return Number.isFinite(t) && t > now;
}

/** The weekly reset: entries whose date has passed are dropped (the map itself stays). */
export function resetQuiet(map: QuietMap | null | undefined, now = Date.now()): QuietMap {
  const next: QuietMap = {};
  for (const [k, v] of Object.entries(map || {})) if (v && isQuiet({ [k]: v }, k, now)) next[k] = v;
  return next;
}

/**
 * Should this item be shown to the member at all? Org per-kind switch (`nudges[kind] === false`)
 * and the member's quiet map hide the softer kinds; alerts that are the member's own work
 * (tasks, hot replies, directives, handoff) are never hidden.
 */
export function kindAllowed(
  kind: string,
  settings: Pick<WatchSettings, 'nudges'>,
  quiet: QuietMap | null | undefined,
  now = Date.now(),
  memberOff?: ReadonlySet<string> | null,
): boolean {
  if ((NUDGE_KINDS as readonly string[]).includes(kind) && settings.nudges?.[kind as NudgeKind] === false) return false;
  // A director / manager switched this nudge off for the member (Brain → Schedules), like the org switch.
  if (memberOff?.has(kind)) return false;
  if (kind === 'handoff') return true; // quiet never hides a chat handed to you
  return !isQuiet(quiet, kind, now);
}

/* ---------- member schedule overrides (Brain → Schedules, `appConfig.aiAgentSchedules`) ---------- */

export type ScheduleOverrides = Partial<Record<string, { on?: boolean; until?: string | null }>>;

/**
 * Is the member override for `key` switched off right now? Only an explicit `on: false` counts;
 * an `until` in the past means the override has run out (the org value applies again).
 */
export function scheduleOff(overrides: unknown, key: string, now = Date.now()): boolean {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return false;
  const o = (overrides as ScheduleOverrides)[key];
  if (!o || o.on !== false) return false;
  if (!o.until) return true;
  const t = new Date(o.until).getTime();
  return !Number.isFinite(t) || t > now;
}

/** Nudge kinds the member's overrides switch off (`nudge.<kind>` keys). */
export function memberOffKinds(overrides: unknown, now = Date.now()): Set<string> {
  const off = new Set<string>();
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return off;
  for (const key of Object.keys(overrides as object)) {
    if (key.startsWith('nudge.') && scheduleOff(overrides, key, now)) off.add(key.slice('nudge.'.length));
  }
  return off;
}

/* ---------- first run after deploy ---------- */

/**
 * The first watch pass for a member writes one digest line to the edition instead of pushing the
 * whole backlog to their phone. Critical items still go out (they bypass the budget anyway).
 */
export function firstRunPushAllowed(firstRun: boolean, urgency: WatchUrgency): boolean {
  return !firstRun || urgency === 'critical';
}

/** "3 things are waiting for you: A · B · C" — top 3 by urgency, titles only. */
export function firstRunDigestLine(items: readonly WatchItem[], lang: AssistantLanguage): string | null {
  if (!items.length) return null;
  const titles = sortWatchItems([...items])
    .slice(0, 3)
    .map((i) => i.title)
    .filter(Boolean)
    .join(' · ');
  return tr(lang, 'assistant.firstRunDigest', { n: items.length, titles });
}

/* ---------- ladder ---------- */

/** What the watch remembers per member + item (Redis, 24 h). */
export type NudgeState = {
  /** Highest level already announced in-app. */
  level?: WatchUrgency;
  pushedImportant?: boolean;
  /** First time the item was urgent (ms). */
  urgentSince?: number;
  urgentPushes?: number;
  lastUrgentPushAt?: number;
  /** yyyy-mm-dd (org day) the managers were told about this item. */
  managersToldOn?: string;
  /** The member was told "your lead / owner will hear about this" (ms). */
  warnedAt?: number;
  /** The member acted on it (open chat / done / reply): no more pushes for this item. */
  touchedAt?: number;
  /** A reminder was asked for (owner renotify): re-announce in-app once. */
  remindAt?: number;
};

/**
 * in_app: socket + Focus strip. push_alert: goes in the next digest push (≈10:00, 14:00, 18:00).
 * push_urgent: alarm push now. warn_member: "this goes to your manager soon". tell_managers.
 */
export type NudgeAction = 'in_app' | 'push_alert' | 'push_urgent' | 'warn_member' | 'tell_managers';

/** Org-local hours when non-urgent items are pushed together. */
export const DIGEST_HOURS = [10, 14, 18];
/** Default rendered interjections / pushes per member per day (settings.dailyInterjections, 1–5). */
export const DAILY_INTERJECTION_CAP = 3;
/** Hard ceiling whatever the settings say (rule 7). */
export const DAILY_INTERJECTION_CEILING = 5;
/** Kept for callers of the old name. */
export const DAILY_ALARM_CAP = DAILY_INTERJECTION_CAP;
/** The member hears this long before their manager does. */
export const WARN_BEFORE_MANAGERS_MS = 15 * 60_000;

/** True in the first tick window (minute < 5 by default) of a digest hour. */
export function isDigestSlot(localHour: number, localMinute: number, windowMin = 5): boolean {
  return DIGEST_HOURS.includes(localHour) && localMinute < windowMin;
}

export const URGENT_REPEAT_MS = 15 * MIN;
export const URGENT_MAX_PUSHES = 3;

export type PlanNudgeOptions = {
  digestNow?: boolean;
  /** Interjections / pushes left today for this member (budget; only critical bypasses). */
  budgetLeft?: number;
  /** @deprecated old name of budgetLeft */
  alarmBudgetLeft?: number;
  /**
   * The item's own channel already pinged the member (handoff: the escalation WhatsApp / action
   * card): `important` is announced in-app only, no digest push.
   */
  silentImportant?: boolean;
  /** Suggestions (rule 7): in-app only, never a push. */
  tier?: WatchTier;
};

/**
 * One ladder step for one item. Returns the effective urgency (urgent turns critical after
 * escalateAfterMinutes), the actions to take now, and the new state to store.
 *
 * Budget: every push (`push_alert`, `push_urgent`) spends one of the member's daily
 * interjections; when none are left only a `critical` item still pushes.
 */
export function planNudge(
  urgency: WatchUrgency,
  prev: NudgeState | null | undefined,
  now: number,
  settings: Pick<WatchSettings, 'escalateAfterMinutes' | 'notifyManagers'>,
  today: string,
  opts: PlanNudgeOptions = {},
): { urgency: WatchUrgency; actions: NudgeAction[]; state: NudgeState; spent: number } {
  const digestNow = opts.digestNow ?? true;
  let budget = opts.budgetLeft ?? opts.alarmBudgetLeft ?? DAILY_INTERJECTION_CAP;
  const state: NudgeState = { ...(prev || {}) };
  const actions: NudgeAction[] = [];
  let effective = urgency;
  let spent = 0;

  const climbing = urgency === 'urgent' || urgency === 'critical';
  if (climbing) {
    if (!state.urgentSince) state.urgentSince = now;
    if (now - state.urgentSince >= settings.escalateAfterMinutes * MIN) effective = 'critical';
  }

  // In-app: whenever the item reaches a higher level than already shown (or a reminder was asked for).
  if (!state.level || URGENCY_ORDER[effective] > URGENCY_ORDER[state.level]) {
    actions.push('in_app');
    state.level = effective;
  } else if (state.remindAt) {
    actions.push('in_app');
  }
  delete state.remindAt;

  // The member already acted on it: it stays on the strip, nothing pushes any more.
  if (state.touchedAt) return { urgency: effective, actions, state, spent };

  const canPush = (critical: boolean) => critical || budget > 0;
  const pushesAllowed = opts.tier !== 'suggestion';

  // Non-urgent items wait for the next digest push.
  if (pushesAllowed && effective === 'important' && !state.pushedImportant && digestNow && !opts.silentImportant) {
    if (canPush(false)) {
      actions.push('push_alert');
      budget--;
      spent++;
    }
    state.pushedImportant = true;
  }

  if (pushesAllowed && (effective === 'urgent' || effective === 'critical')) {
    const pushes = state.urgentPushes || 0;
    const due = !state.lastUrgentPushAt || now - state.lastUrgentPushAt >= URGENT_REPEAT_MS;
    if (pushes < URGENT_MAX_PUSHES && due && canPush(effective === 'critical')) {
      actions.push('push_urgent');
      if (budget > 0) budget--;
      spent++;
      state.urgentPushes = pushes + 1;
      state.lastUrgentPushAt = now;
    }
  }

  if (effective === 'critical' && settings.notifyManagers && state.managersToldOn !== today) {
    // The member hears first; their lead / owner only after WARN_BEFORE_MANAGERS_MS more.
    if (!state.warnedAt) {
      actions.push('warn_member');
      state.warnedAt = now;
    } else if (now - state.warnedAt >= WARN_BEFORE_MANAGERS_MS) {
      actions.push('tell_managers');
      state.managersToldOn = today;
    }
  }

  return { urgency: effective, actions, state, spent };
}

/** Effective urgency for display (critical once urgent long enough), without changing state. */
export function displayUrgency(
  urgency: WatchUrgency,
  prev: NudgeState | null | undefined,
  now: number,
  escalateAfterMinutes: number,
): WatchUrgency {
  if ((urgency === 'urgent' || urgency === 'critical') && prev?.urgentSince) {
    if (now - prev.urgentSince >= escalateAfterMinutes * MIN) return 'critical';
  }
  return urgency;
}

/** The member's daily budget: org setting, narrowed by their own `aiAgentNudgesPerDay`, never above the ceiling. */
export function dailyBudget(settings: Pick<WatchSettings, 'dailyInterjections'>, memberPerDay?: number | null): number {
  const org = int(settings.dailyInterjections, 0, DAILY_INTERJECTION_CEILING, DAILY_INTERJECTION_CAP);
  if (memberPerDay === null || memberPerDay === undefined) return org;
  return Math.min(org, int(memberPerDay, 0, DAILY_INTERJECTION_CEILING, org));
}

/** App page a manager's "<member> needs a push" alert opens: that member's work, not the reader's Tasks. */
export function memberWorkRoute(memberUserId: string, memberName?: string | null): string {
  const name = (memberName ?? '').trim();
  return `/performance/compare/agent/${encodeURIComponent(memberUserId)}${name ? `?name=${encodeURIComponent(name)}` : ''}`;
}
