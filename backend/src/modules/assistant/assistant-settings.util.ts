/**
 * AI Agent org settings (spec §3.11 + addendum C): the ONE object `organizations.settings.assistantWatch`.
 * Pure helpers: full resolve with defaults, patch validation, `definedOnly()` merge (never spread a
 * partial over the saved JSON), changed-field diff and provenance (`assistantWatchMeta`).
 * AssistantWatchService loads / saves; the controller and the MCP executor both go through it.
 */
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { DEFAULT_WATCH, MAX_DAILY_USD, resolveWatchSettings } from './assistant-watch.util.js';
import type { CoachPrecompute, NudgeKind, QuoteMode, WatchSettings, WatchSettingsMeta } from './assistant.types.js';

export const SETTINGS_NUDGE_KINDS: readonly NudgeKind[] = [
  'handoff',
  'promise_due',
  'quote_waiting',
  'going_cold',
  'buying_signal',
  'visit_tomorrow',
];
export const COACH_PRECOMPUTE_MODES: readonly CoachPrecompute[] = ['off', 'signals_while_open', 'every_open_chat'];
export const QUOTE_MODES: readonly QuoteMode[] = ['off', 'draft', 'draft_and_send'];

export const COPILOT_RULES_MAX = 10;
export const COPILOT_RULE_CHARS = 240;
/** Typo guard for the two daily USD caps (same as the budget service / DTO). */
export const DAILY_BUDGET_MAX_USD = MAX_DAILY_USD;
export const DEFAULT_DAILY_BUDGET_USD = DEFAULT_WATCH.memberDailyBudgetUsd;
export const DEFAULT_ORG_DAILY_BUDGET_USD = DEFAULT_WATCH.assistantDailyUsd;

/** Every field of WatchSettings, in display order (provenance + diff walk this list). */
export const WATCH_SETTING_FIELDS = [
  'enabled',
  'startHour',
  'endHour',
  'hotReplyMinutes',
  'escalateAfterMinutes',
  'notifyManagers',
  'dailyInterjections',
  'coachPrecompute',
  'callSummary',
  'quoteMode',
  'nightlyPrep',
  'assistantDailyUsd',
  'memberDailyBudgetUsd',
  'leadMemoryWrites',
  'nudges',
  'handoffUrgentAfterMin',
  'memberMemoryEdit',
  'directiveReports',
  'directiveRestate',
  'segmentRefresh',
  'ownerSeesMemberMemory',
  'copilotRules',
] as const satisfies readonly (keyof WatchSettings)[];

export type WatchSettingField = (typeof WATCH_SETTING_FIELDS)[number];

/** A WatchSettings with every optional field filled (what GET returns). */
export type ResolvedWatchSettings = Required<WatchSettings>;

export class WatchSettingsError extends Error {
  constructor(public readonly field: string, message: string) {
    super(message);
    this.name = 'WatchSettingsError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const clampInt = (v: unknown, min: number, max: number, dflt: number) => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : dflt;
};

const usd = (v: unknown, dflt: number) => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0) return dflt;
  return Math.round(Math.min(n, DAILY_BUDGET_MAX_USD) * 100) / 100;
};

/** Default nightly prep hour: two hours before the working day starts (org time), wrapping midnight. */
export function defaultPrepHour(startHour: number): number {
  return (((Math.round(startHour) - 2) % 24) + 24) % 24;
}

/** Trim, drop empties and duplicates (case-insensitive), cap count and length. Order kept. */
export function cleanCopilotRules(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const text = v.replace(/\s+/g, ' ').trim().slice(0, COPILOT_RULE_CHARS);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= COPILOT_RULES_MAX) break;
  }
  return out;
}

/**
 * Every AI Agent org setting with its default (spec §3.11, addendum C). The base Agent Watch fields
 * come from `resolveWatchSettings`; unknown saved keys are not returned.
 */
export function resolveAssistantSettings(raw: unknown): ResolvedWatchSettings {
  const r = isObj(raw) ? raw : {};
  const base = resolveWatchSettings(r);
  const hot = base.hotReplyMinutes;
  const nudgesRaw = isObj(r.nudges) ? r.nudges : {};
  const nudges = Object.fromEntries(
    SETTINGS_NUDGE_KINDS.map((k) => [k, nudgesRaw[k] !== false]),
  ) as Record<NudgeKind, boolean>;
  const prepRaw = isObj(r.nightlyPrep) ? r.nightlyPrep : {};
  const bool = (v: unknown, dflt: boolean) => (typeof v === 'boolean' ? v : dflt);
  return {
    enabled: base.enabled,
    startHour: base.startHour,
    endHour: base.endHour,
    hotReplyMinutes: hot,
    escalateAfterMinutes: base.escalateAfterMinutes,
    notifyManagers: base.notifyManagers,
    dailyInterjections: clampInt(r.dailyInterjections, 1, 5, 3),
    coachPrecompute: (COACH_PRECOMPUTE_MODES as readonly unknown[]).includes(r.coachPrecompute)
      ? (r.coachPrecompute as CoachPrecompute)
      : 'signals_while_open',
    callSummary: bool(r.callSummary, true),
    quoteMode: (QUOTE_MODES as readonly unknown[]).includes(r.quoteMode) ? (r.quoteMode as QuoteMode) : 'draft_and_send',
    nightlyPrep: {
      enabled: bool(prepRaw.enabled, true),
      hour: clampInt(prepRaw.hour, 0, 23, defaultPrepHour(base.startHour)),
    },
    assistantDailyUsd: usd(r.assistantDailyUsd, DEFAULT_ORG_DAILY_BUDGET_USD),
    memberDailyBudgetUsd: usd(r.memberDailyBudgetUsd, DEFAULT_DAILY_BUDGET_USD),
    leadMemoryWrites: bool(r.leadMemoryWrites, false),
    nudges,
    handoffUrgentAfterMin: clampInt(r.handoffUrgentAfterMin, 5, 240, hot),
    memberMemoryEdit: bool(r.memberMemoryEdit, true),
    directiveReports: bool(r.directiveReports, true),
    directiveRestate: bool(r.directiveRestate, true),
    segmentRefresh: bool(r.segmentRefresh, true),
    ownerSeesMemberMemory: bool(r.ownerSeesMemberMemory, true),
    copilotRules: cleanCopilotRules(r.copilotRules),
  };
}

const BOOL_FIELDS = [
  'enabled',
  'notifyManagers',
  'callSummary',
  'leadMemoryWrites',
  'memberMemoryEdit',
  'directiveReports',
  'directiveRestate',
  'segmentRefresh',
  'ownerSeesMemberMemory',
] as const;

const INT_FIELDS: Record<string, [number, number]> = {
  startHour: [0, 23],
  endHour: [1, 24],
  hotReplyMinutes: [5, 240],
  escalateAfterMinutes: [15, 1440],
  dailyInterjections: [1, 5],
  handoffUrgentAfterMin: [5, 240],
};

/** Patch as given (nudges / nightlyPrep may be partial; they merge by key). */
export type WatchSettingsPatch = Partial<Omit<WatchSettings, 'nightlyPrep' | 'nudges'>> & {
  nightlyPrep?: Partial<{ enabled: boolean; hour: number }>;
  nudges?: Partial<Record<NudgeKind, boolean>>;
};

/**
 * Validates a patch from the web or MCP: unknown keys and `undefined` values are dropped, wrong
 * types / out-of-range values throw `WatchSettingsError` (the caller turns it into a 400). Numbers
 * given as numeric strings (MCP) are accepted.
 */
export function parseWatchSettingsPatch(raw: unknown): WatchSettingsPatch {
  if (raw === undefined || raw === null) return {};
  if (!isObj(raw)) throw new WatchSettingsError('patch', 'Settings must be an object');
  const r = definedOnly(raw) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of BOOL_FIELDS) {
    if (!(k in r) || r[k] === null) continue;
    if (typeof r[k] !== 'boolean') throw new WatchSettingsError(k, `${k} must be true or false`);
    out[k] = r[k];
  }
  for (const [k, [min, max]] of Object.entries(INT_FIELDS)) {
    if (!(k in r) || r[k] === null) continue;
    const n = typeof r[k] === 'string' && (r[k] as string).trim() !== '' ? Number(r[k]) : r[k];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max)
      throw new WatchSettingsError(k, `${k} must be a whole number from ${min} to ${max}`);
    out[k] = n;
  }
  for (const k of ['assistantDailyUsd', 'memberDailyBudgetUsd'] as const) {
    if (!(k in r) || r[k] === null) continue;
    const n = typeof r[k] === 'string' ? Number(r[k]) : r[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > DAILY_BUDGET_MAX_USD)
      throw new WatchSettingsError(k, `${k} must be from 0 to ${DAILY_BUDGET_MAX_USD}`);
    out[k] = Math.round(n * 100) / 100;
  }
  if ('coachPrecompute' in r && r.coachPrecompute !== null) {
    if (!(COACH_PRECOMPUTE_MODES as readonly unknown[]).includes(r.coachPrecompute))
      throw new WatchSettingsError('coachPrecompute', `coachPrecompute must be one of ${COACH_PRECOMPUTE_MODES.join(', ')}`);
    out.coachPrecompute = r.coachPrecompute;
  }
  if ('quoteMode' in r && r.quoteMode !== null) {
    if (!(QUOTE_MODES as readonly unknown[]).includes(r.quoteMode))
      throw new WatchSettingsError('quoteMode', `quoteMode must be one of ${QUOTE_MODES.join(', ')}`);
    out.quoteMode = r.quoteMode;
  }
  if ('nightlyPrep' in r && r.nightlyPrep !== null) {
    if (!isObj(r.nightlyPrep)) throw new WatchSettingsError('nightlyPrep', 'nightlyPrep must be { enabled, hour }');
    const p = definedOnly(r.nightlyPrep) as Record<string, unknown>;
    const prep: { enabled?: boolean; hour?: number } = {};
    if ('enabled' in p) {
      if (typeof p.enabled !== 'boolean') throw new WatchSettingsError('nightlyPrep', 'nightlyPrep.enabled must be true or false');
      prep.enabled = p.enabled;
    }
    if ('hour' in p) {
      const h = typeof p.hour === 'string' ? Number(p.hour) : p.hour;
      if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h > 23)
        throw new WatchSettingsError('nightlyPrep', 'nightlyPrep.hour must be 0–23');
      prep.hour = h;
    }
    if (Object.keys(prep).length) out.nightlyPrep = prep;
  }
  if ('nudges' in r && r.nudges !== null) {
    if (!isObj(r.nudges)) throw new WatchSettingsError('nudges', 'nudges must be an object of kind: true/false');
    const n: Partial<Record<NudgeKind, boolean>> = {};
    for (const [kind, on] of Object.entries(definedOnly(r.nudges))) {
      if (!(SETTINGS_NUDGE_KINDS as readonly string[]).includes(kind))
        throw new WatchSettingsError('nudges', `Unknown nudge kind ${kind}`);
      if (typeof on !== 'boolean') throw new WatchSettingsError('nudges', `nudges.${kind} must be true or false`);
      n[kind as NudgeKind] = on;
    }
    if (Object.keys(n).length) out.nudges = n;
  }
  if ('copilotRules' in r && r.copilotRules !== null) {
    if (!Array.isArray(r.copilotRules) || r.copilotRules.some((x) => typeof x !== 'string'))
      throw new WatchSettingsError('copilotRules', 'copilotRules must be a list of texts');
    if (r.copilotRules.length > COPILOT_RULES_MAX)
      throw new WatchSettingsError('copilotRules', `At most ${COPILOT_RULES_MAX} rules`);
    if ((r.copilotRules as string[]).some((x) => x.trim().length > COPILOT_RULE_CHARS))
      throw new WatchSettingsError('copilotRules', `A rule can be at most ${COPILOT_RULE_CHARS} characters`);
    out.copilotRules = cleanCopilotRules(r.copilotRules);
  }
  return out as WatchSettingsPatch;
}

/**
 * The saved object after a patch: `definedOnly` merge onto what was saved (keys this version does
 * not know stay), `nudges` and `nightlyPrep` merged by key, `copilotRules` replaced (ordered list).
 * Returns the raw object to store; resolve it for the response.
 */
export function mergeWatchSettings(saved: unknown, patch: WatchSettingsPatch): Record<string, unknown> {
  const base = isObj(saved) ? { ...saved } : {};
  const p = definedOnly(patch) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(p)) {
    if (k === 'nudges' && isObj(v)) next.nudges = { ...(isObj(base.nudges) ? base.nudges : {}), ...definedOnly(v) };
    else if (k === 'nightlyPrep' && isObj(v)) {
      const prev = isObj(base.nightlyPrep) ? base.nightlyPrep : {};
      next.nightlyPrep = { ...prev, ...definedOnly(v) };
    } else next[k] = v;
  }
  return next;
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Fields whose resolved value differs (what provenance and History record). */
export function changedWatchFields(before: ResolvedWatchSettings, after: ResolvedWatchSettings): WatchSettingField[] {
  return WATCH_SETTING_FIELDS.filter((k) => !sameValue(before[k], after[k]));
}

/** `assistantWatchMeta` after a change: last change per field ("Set by {name} · {ago}"). */
export function watchMetaAfter(
  meta: unknown,
  fields: readonly WatchSettingField[],
  byUserId: string,
  at: string,
): WatchSettingsMeta {
  const prev = (isObj(meta) ? meta : {}) as WatchSettingsMeta;
  const out: WatchSettingsMeta = {};
  for (const k of WATCH_SETTING_FIELDS) {
    const p = prev[k];
    if (p && typeof p.byUserId === 'string' && typeof p.at === 'string') out[k] = p;
  }
  for (const k of fields) out[k] = { byUserId, at };
  return out;
}
