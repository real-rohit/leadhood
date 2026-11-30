/**
 * Schedules & automations (addendum B2): a pure resolver that turns the org AI Agent settings,
 * their provenance, one member's app settings and a few runtime facts into `ScheduleRow[]`
 * with `editableBy` computed for the viewer. No database, no model.
 */
import type {
  AssistantLanguage,
  NudgeKind,
  ScheduleEditableBy,
  ScheduleGroup,
  ScheduleRow,
  WatchSettings,
  WatchSettingsMeta,
} from './assistant.types.js';
import { brainRoleKind } from './assistant-brain.guard.js';
import { watchKindLabel } from './assistant-contract.util.js';
import { defaultPrepHour } from './assistant-settings.util.js';
import { tr } from '../task-engine/i18n/translate.js';
import { zonedParts, zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';

export const NUDGE_KINDS: readonly NudgeKind[] = ['handoff', 'promise_due', 'quote_waiting', 'going_cold', 'buying_signal', 'visit_tomorrow'];

/** Member override keys a director / manager may switch per member (`appConfig.aiAgentSchedules`). */
export const MEMBER_OVERRIDE_KEYS: readonly string[] = ['edition', 'wrapup', 'nightlyPrep', 'coachPrecompute', ...NUDGE_KINDS.map((k) => `nudge.${k}`)];
/** Member self keys (`PATCH /organizations/members/me`). */
export const SELF_SCHEDULE_KEYS: readonly string[] = ['sounds', 'motion', 'voice'];
/** Org rows: `PATCH /assistant/watch-settings`. */
export const ORG_SCHEDULE_KEYS: readonly string[] = ['watch', 'interjections', 'callSummary', 'quietHours', 'budget', 'memoryFold', ...MEMBER_OVERRIDE_KEYS];

export type ScheduleOverrideMap = Record<string, { on?: boolean; until?: string | null } | undefined>;
export type QuietMap = Record<string, { until?: string | null } | undefined>;
export type Provenance = Record<string, { byUserId: string; at: string } | undefined>;

export type ScheduleRuntime = {
  /** Credits per USD of AI cost: the budget row shows credits only (0 / unset = no amount). */
  creditsPerUsd?: number;
  now: Date;
  timezone: string;
  lang: AssistantLanguage;
  /** userId → display name (for "Set by"). */
  names: Map<string, string>;
  lastWatchTickAt?: string | null;
  lastEditionAt?: string | null;
  lastWrapupAt?: string | null;
  lastPrepAt?: string | null;
  lastAutopilotAt?: string | null;
  lastCoachAt?: string | null;
  /** assistant_memories.summarized_until */
  summarizedUntil?: string | null;
  interjectionsUsedToday?: number;
};

export type ScheduleInput = {
  org: WatchSettings;
  meta?: WatchSettingsMeta | null;
  /** The member's raw `settings.app` record (aiAgentSchedules / aiAgentQuiet / aiAgentSounds …). */
  member: Record<string, unknown>;
  /** appConfig.aiAgentMeta — { [key]: { byUserId, at } } */
  memberMeta?: Provenance | null;
  viewer: { userId: string; role: string; targetUserId: string; inSet: boolean };
  runtime: ScheduleRuntime;
};

const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The next time the org clock reads `hour:00` (today if still ahead, else tomorrow). */
export function nextAtHour(now: Date, timezone: string, hour: number): string {
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  const p = zonedParts(now, timezone);
  let at = zonedWallToUtc(p.year, p.month, p.day, h, 0, timezone);
  if (at.getTime() <= now.getTime()) at = zonedWallToUtc(p.year, p.month, p.day + 1, h, 0, timezone);
  return at.toISOString();
}

function setByOf(p: { byUserId: string; at: string } | undefined, names: Map<string, string>) {
  if (!p?.byUserId || !p.at) return null;
  return { name: names.get(p.byUserId) || '', at: p.at };
}

function overrideOf(key: string, member: Record<string, unknown>, memberMeta: Provenance | null | undefined, quiet: QuietMap, now: Date, names: Map<string, string>) {
  const map = rec(member.aiAgentSchedules) as ScheduleOverrideMap;
  const o = map[key];
  const setBy = setByOf(memberMeta?.aiAgentSchedules ?? memberMeta?.[key], names);
  if (o && typeof o.on === 'boolean') {
    return { on: o.on, until: iso(o.until), setBy };
  }
  if (key.startsWith('nudge.')) {
    const q = quiet[key.slice('nudge.'.length)];
    const until = iso(q?.until);
    if (until && new Date(until).getTime() > now.getTime()) return { on: false, until, setBy: setByOf(memberMeta?.aiAgentQuiet, names) };
  }
  return null;
}

export function resolveSchedules(input: ScheduleInput): ScheduleRow[] {
  const { org, member, viewer, runtime } = input;
  const meta = input.meta || {};
  const { now, timezone, lang, names } = runtime;
  const quiet = rec(member.aiAgentQuiet) as QuietMap;
  const roleKind = brainRoleKind(viewer.role);
  const isSelf = viewer.userId === viewer.targetUserId;

  const orgEditable: ScheduleEditableBy = roleKind === 'director' ? 'owner' : 'none';
  const overrideEditable: ScheduleEditableBy = roleKind === 'director' ? 'owner' : roleKind === 'manager' && viewer.inSet ? 'manager' : 'none';
  const selfEditable: ScheduleEditableBy = isSelf ? 'member' : 'none';

  const label = (key: string, kind?: string) =>
    key.startsWith('nudge.')
      ? tr(lang, 'assistant.brain.schedule.nudge', { kind: watchKindLabel(kind || key.slice(6), lang) })
      : tr(lang, `assistant.brain.schedule.${key}` as Parameters<typeof tr>[1]);

  const inWorkHours = (() => {
    const h = zonedParts(now, timezone).hour;
    return org.startHour < org.endHour ? h >= org.startHour && h < org.endHour : h >= org.startHour || h < org.endHour;
  })();

  const row = (
    key: string,
    group: ScheduleGroup,
    scope: 'org' | 'member' | 'both',
    on: boolean,
    extra: Partial<ScheduleRow> & { field?: keyof WatchSettings; kind?: string } = {},
  ): ScheduleRow => {
    const override = scope === 'both' ? overrideOf(key, member, input.memberMeta, quiet, now, names) : null;
    const effective = on && !(override && override.on === false);
    const setBy = extra.field ? setByOf(meta[extra.field], names) : (extra.setBy ?? null);
    let editableBy: ScheduleEditableBy = 'none';
    if (scope === 'org') editableBy = orgEditable;
    else if (scope === 'both') editableBy = overrideEditable !== 'none' ? overrideEditable : key.startsWith('nudge.') && isSelf ? 'member' : 'none';
    else editableBy = extra.editableBy ?? selfEditable;
    const { field: _f, kind: _k, ...rest } = extra;
    return {
      key,
      label: label(key, extra.kind),
      group,
      scope,
      on,
      override,
      effective,
      nextRunAt: null,
      lastRunAt: null,
      detail: null,
      ...rest,
      setBy,
      editableBy,
    };
  };

  const prepHour = org.nightlyPrep?.hour ?? defaultPrepHour(org.startHour);
  const rows: ScheduleRow[] = [
    row('edition', 'daily', 'both', org.enabled, { field: 'enabled', nextRunAt: nextAtHour(now, timezone, org.startHour), lastRunAt: iso(runtime.lastEditionAt) }),
    row('wrapup', 'daily', 'both', org.enabled, { field: 'endHour', nextRunAt: nextAtHour(now, timezone, Math.max(0, org.endHour - 1)), lastRunAt: iso(runtime.lastWrapupAt) }),
    row('watch', 'daily', 'org', org.enabled, {
      field: 'enabled',
      lastRunAt: iso(runtime.lastWatchTickAt),
      nextRunAt: org.enabled && inWorkHours ? new Date(now.getTime() + 10 * 60_000).toISOString() : org.enabled ? nextAtHour(now, timezone, org.startHour) : null,
    }),
    ...NUDGE_KINDS.map((kind) => row(`nudge.${kind}`, 'nudges', 'both', org.enabled && org.nudges?.[kind] !== false, { field: 'nudges', kind })),
    row('interjections', 'nudges', 'org', org.enabled, {
      field: 'dailyInterjections',
      detail: `${runtime.interjectionsUsedToday ?? 0} / ${org.dailyInterjections ?? 3}`,
    }),
    row('autopilot', 'assist', 'member', true, { editableBy: 'none', lastRunAt: iso(runtime.lastAutopilotAt) }),
    row('nightlyPrep', 'assist', 'both', org.nightlyPrep?.enabled !== false, {
      field: 'nightlyPrep',
      nextRunAt: nextAtHour(now, timezone, prepHour),
      lastRunAt: iso(runtime.lastPrepAt),
    }),
    row('powerHour', 'assist', 'member', true, { editableBy: 'none' }),
    row('coachPrecompute', 'assist', 'both', (org.coachPrecompute ?? 'signals_while_open') !== 'off', {
      field: 'coachPrecompute',
      detail: org.coachPrecompute ?? 'signals_while_open',
      lastRunAt: iso(runtime.lastCoachAt),
    }),
    row('callSummary', 'assist', 'org', org.callSummary !== false, { field: 'callSummary' }),
    row('memoryFold', 'assist', 'org', true, { editableBy: 'none', lastRunAt: iso(runtime.summarizedUntil), nextRunAt: nextAtHour(now, timezone, org.startHour) }),
    row('quietHours', 'quiet', 'org', true, {
      field: 'startHour',
      detail: `${String(org.endHour % 24).padStart(2, '0')}:00 – ${String(org.startHour).padStart(2, '0')}:00`,
    }),
    row('budget', 'quiet', 'org', true, {
      field: 'memberDailyBudgetUsd',
      ...((runtime.creditsPerUsd ?? 0) > 0
        ? { detail: `${Math.round((org.memberDailyBudgetUsd ?? 0.4) * (runtime.creditsPerUsd ?? 0)).toLocaleString('en-IN')} credits` }
        : {}),
    }),
    row('sounds', 'quiet', 'member', member.aiAgentSounds !== false, { setBy: setByOf(input.memberMeta?.aiAgentSounds, names) }),
    row('motion', 'quiet', 'member', member.aiAgentMotion !== 'off', {
      detail: typeof member.aiAgentMotion === 'string' ? member.aiAgentMotion : 'full',
      setBy: setByOf(input.memberMeta?.aiAgentMotion, names),
    }),
    row('voice', 'quiet', 'member', member.aiAgentVoice !== false, { setBy: setByOf(input.memberMeta?.aiAgentVoice, names) }),
  ];
  return rows;
}

/** Which write path a toggle takes (B2: exactly three, never a fourth). */
export type ScheduleWritePath = 'org' | 'member' | 'self' | 'quiet';

export function scheduleWritePath(key: string, viewer: { userId: string; role: string; targetUserId: string; inSet: boolean }): ScheduleWritePath | null {
  const kind = brainRoleKind(viewer.role);
  const isSelf = viewer.userId === viewer.targetUserId;
  if (SELF_SCHEDULE_KEYS.includes(key)) return isSelf ? 'self' : null;
  if (MEMBER_OVERRIDE_KEYS.includes(key)) {
    if (kind === 'director' || (kind === 'manager' && viewer.inSet)) return 'member';
    if (key.startsWith('nudge.') && isSelf) return 'quiet';
    return null;
  }
  if (ORG_SCHEDULE_KEYS.includes(key)) return kind === 'director' ? 'org' : null;
  return null;
}

/** Counts for the team strip / BrainMap: rows a member can be switched on/off for. */
export function scheduleCounts(rows: ScheduleRow[]): { on: number; total: number } {
  const switchable = rows.filter((r) => r.scope !== 'member' || SELF_SCHEDULE_KEYS.includes(r.key));
  return { on: switchable.filter((r) => r.effective).length, total: switchable.length };
}
