/**
 * What the mobile app does for one member, decided on the server.
 *
 * The owner's choices live on organization_memberships.settings.app (plus two
 * older columns: skip_device_health_gate and allowed_nav_sections). Anything
 * the owner left unset follows the defaults below, which reproduce the rules
 * the app used before these switches existed — so nobody's phone changes until
 * the owner edits them.
 */

import { parseMemberBrief, type MemberBrief } from './member-brief.js';
import {
  APP_PAGE_IDS,
  DEFAULT_INBOX_CARD,
  INBOX_CARD_FIELD_IDS,
  taskCardFieldsFor,
  legacyPages,
  MAX_TABS,
  MIN_TABS,
  PAGE_IDS,
  sortPages,
  TAB_PAGE_IDS,
  relevantTaskFilters,
  TASK_FILTER_IDS,
  TASK_KINDS,
  TASK_TOOL_IDS,
  TASKS_SCOPE,
  TASKS_GROUP_BYS,
  TASKS_START_SEGMENTS,
  TASKS_START_TABS,
  type TasksScope,
} from './member-pages.js';

/** 'auto' or any page the phone has (member-pages.ts, app: true). */
export const LANDING_PAGES = ['auto', ...APP_PAGE_IDS] as const;
export type LandingPage = string;

/** The owner's per-member app switches (unset = default). */
export interface MemberAppSettings {
  /** Call logs + recordings go to the CRM, and the app asks call permissions. */
  captureCalls?: boolean;
  /** The member may switch call capture off in the app themselves. */
  canChangeCallSync?: boolean;
  /** The daily "Target yourself" popup. */
  dailyTarget?: boolean;
  /** The first-open tour. */
  onboardingTour?: boolean;
  /** The screen the app opens on (one of the member's pages). */
  landingPage?: LandingPage;
  /** Side menu pages (phone drawer and web sidebar). Unset = from allowed_nav_sections. */
  drawer?: string[];
  /** Phone bottom tabs: none, or MIN_TABS..MAX_TABS. Unset = from allowed_nav_sections. */
  tabs?: string[];
  /** Kinds of work on the Tasks page (member-pages TASK_KINDS). */
  tasksKinds?: string[];
  /** Own tasks only, or the team their role lets them see. */
  tasksScope?: TasksScope;
  /** Tasks opens on this kind tab / day segment (unset = the member's last choice). */
  tasksStartTab?: string;
  tasksStartSegment?: string;
  /** How the team's Task Engine lists are grouped for this member (unset = the org's / chain's default). */
  tasksGroupBy?: string;
  /** Filters offered on Tasks (unset = every filter that fits the kinds). */
  tasksFilters?: string[];
  /** Extra parts of the Tasks page (unset = all). */
  tasksTools?: string[];
  /** What an Inbox chat card shows besides the name (unset = DEFAULT_INBOX_CARD). */
  inboxCard?: string[];
  /** What a Tasks card shows, per task kind (a kind left out = every part it has). */
  tasksCard?: Record<string, string[]>;
  /** AI Agent (staff assistant): the phone opens on it and the menus show it first. On by default (unset = on); only an explicit false switches it off. */
  aiAgent?: boolean;
  /* AI Agent per-member switches (spec §3.11, addendum B2/C). Unset = the default noted. */
  /** AI tab in Inbox / lead pages (default = aiAgent). */
  aiAgentPanel?: boolean;
  /** Post-call sheet + prep strip, never a gate (default true). */
  aiAgentCallAssist?: boolean;
  /** Suggested reply pill in the composer (default true). */
  aiAgentGhostReply?: boolean;
  /** A chat-turn send_message goes out at once instead of a Send | Edit draft (default false). */
  aiAgentSendDirect?: boolean;
  /** Interjections / pushes per day for this member, 0–5 (unset = the org's dailyInterjections). */
  aiAgentNudgesPerDay?: number;
  /** Weekly coaching digest, private to the member (default false). */
  aiAgentCoaching?: boolean;
  /** Read replies aloud / voice input (default true). */
  aiAgentVoice?: boolean;
  /** Animations; the OS reduce-motion setting always wins (default full). */
  aiAgentMotion?: AiAgentMotion;
  /** Sounds on the member's own taps (default true). */
  aiAgentSounds?: boolean;
  /** "Fewer like this": { [watch kind]: { until: ISO } } (7 days, weekly reset). */
  aiAgentQuiet?: Record<string, { until: string }>;
  /** "Skip prep today": no prep strip before this time (ISO). */
  aiAgentSkipPrepUntil?: string;
  /** Member overrides of org schedules (Brain → Schedules): { [key]: { on, until? } }. */
  aiAgentSchedules?: Record<string, { on: boolean; until?: string }>;
  /** Morning Brief setup: sections, order, owner sections, ready time and days (member-brief.ts). */
  aiAgentBrief?: MemberBrief;
  /** Server-written provenance { [key]: { byUserId, at } }; never set from a request. */
  aiAgentMeta?: Record<string, { byUserId: string; at: string }>;
}

export const AI_AGENT_MOTION = ['full', 'less', 'off'] as const;
export type AiAgentMotion = (typeof AI_AGENT_MOTION)[number];

/** Nudge kinds a member override can switch (`nudge.<kind>`); same list as the org `nudges` map. */
export const AI_AGENT_NUDGE_KINDS = [
  'handoff',
  'promise_due',
  'quote_waiting',
  'going_cold',
  'buying_signal',
  'visit_tomorrow',
] as const;

/** Keys of `aiAgentSchedules` (addendum B2). */
export const AI_AGENT_SCHEDULE_KEYS = [
  'edition',
  'wrapup',
  'nightlyPrep',
  'coachPrecompute',
  ...AI_AGENT_NUDGE_KINDS.map((k) => `nudge.${k}` as const),
] as const;

/** "Fewer like this" lasts at most this long when a member sets it themself. */
export const AI_AGENT_QUIET_MAX_MS = 7 * 24 * 3600_000;

/** Every AI Agent member key (the MemberConfigForm "AI Agent" section edits these). */
export const AI_AGENT_APP_KEYS = [
  'aiAgent',
  'aiAgentPanel',
  'aiAgentCallAssist',
  'aiAgentGhostReply',
  'aiAgentSendDirect',
  'aiAgentNudgesPerDay',
  'aiAgentCoaching',
  'aiAgentVoice',
  'aiAgentMotion',
  'aiAgentSounds',
  'aiAgentQuiet',
  'aiAgentSkipPrepUntil',
  'aiAgentSchedules',
  'aiAgentBrief',
] as const satisfies readonly (keyof MemberAppSettings)[];

/** Any member may set these on their own membership (`PATCH /organizations/members/me`). */
export const SELF_APP_KEYS = [
  'aiAgentSounds',
  'aiAgentMotion',
  'aiAgentVoice',
  'aiAgentQuiet',
  'aiAgentSkipPrepUntil',
] as const satisfies readonly (keyof MemberAppSettings)[];

/** A manager may set these for members of their own team (owner/admin: every key). */
export const MANAGER_APP_KEYS = ['aiAgentSchedules', 'aiAgentQuiet', 'aiAgentBrief'] as const satisfies readonly (keyof MemberAppSettings)[];

/** Written by the server only: kept by parseAppSettings, rejected in a request, skipped by templates. */
export const SERVER_ONLY_APP_KEYS = ['aiAgentMeta'] as const satisfies readonly (keyof MemberAppSettings)[];

/** Per-member, short-lived state a member template never copies. */
export const TEMPLATE_SKIP_APP_KEYS = ['aiAgentQuiet', 'aiAgentSkipPrepUntil'] as const satisfies readonly (keyof MemberAppSettings)[];

export const APP_SETTING_KEYS = [
  'captureCalls',
  'canChangeCallSync',
  'dailyTarget',
  'onboardingTour',
  'landingPage',
  'drawer',
  'tabs',
  'tasksKinds',
  'tasksScope',
  'tasksStartTab',
  'tasksStartSegment',
  'tasksGroupBy',
  'tasksFilters',
  'tasksTools',
  'inboxCard',
  'tasksCard',
  'aiAgent',
  'aiAgentPanel',
  'aiAgentCallAssist',
  'aiAgentGhostReply',
  'aiAgentSendDirect',
  'aiAgentNudgesPerDay',
  'aiAgentCoaching',
  'aiAgentVoice',
  'aiAgentMotion',
  'aiAgentSounds',
  'aiAgentQuiet',
  'aiAgentSkipPrepUntil',
  'aiAgentSchedules',
  'aiAgentBrief',
] as const satisfies readonly (keyof MemberAppSettings)[];

/** Keys whose change also changes what the member may open. */
export const PAGE_SETTING_KEYS = ['drawer', 'tabs', 'tasksKinds', 'tasksScope'] as const;

/** How their screens are laid out: whoever may set their pages may set these. */
export const LAYOUT_SETTING_KEYS = [
  ...PAGE_SETTING_KEYS,
  'landingPage',
  'tasksStartTab',
  'tasksStartSegment',
  'tasksGroupBy',
  'tasksFilters',
  'tasksTools',
] as const;

/** How the Tasks page works for the member (phone and web). */
export interface ResolvedTasksPage {
  kinds: string[];
  /** The owner picked the kinds (only then does the server narrow the lists). */
  kindsChosen: boolean;
  scope: TasksScope;
  /** null = open where the member left it. */
  startTab: string | null;
  startSegment: string | null;
  /** null = the org's / chain's default cut of the team list. */
  groupBy: string | null;
  filters: string[];
  tools: string[];
}

/** Resolved: what the phone actually does. */
export interface ResolvedAppConfig {
  captureCalls: boolean;
  canChangeCallSync: boolean;
  healthGate: boolean;
  dailyTarget: boolean;
  onboardingTour: boolean;
  /** A page id, never 'auto' ('none' when the member has no phone page). */
  landingPage: LandingPage;
  workLanguage: string | null;
  /** Side menu pages, in menu order (phone shows the app ones). */
  drawer: string[];
  /** Bottom tabs, in order; [] = no bar. */
  tabs: string[];
  tasks: ResolvedTasksPage;
  /** Inbox chat card parts shown besides the name (INBOX_CARD_FIELDS ids). */
  inboxCard: string[];
  /** Tasks card parts shown, for every task kind (TASK_CARD_FIELDS ids). */
  tasksCard: Record<string, string[]>;
  /** drawer/tabs were picked by the owner (false = derived from old sections). */
  pagesChosen: boolean;
  /** AI Agent is on for this member (landingPage is then 'agent'). */
  aiAgent: boolean;
  /** The member's AI Agent switches with defaults applied (spec §3.11). */
  aiAgentPanel: boolean;
  aiAgentCallAssist: boolean;
  aiAgentGhostReply: boolean;
  aiAgentSendDirect: boolean;
  /** null = follow the org's dailyInterjections. */
  aiAgentNudgesPerDay: number | null;
  aiAgentCoaching: boolean;
  aiAgentVoice: boolean;
  aiAgentMotion: AiAgentMotion;
  aiAgentSounds: boolean;
  /** Only entries still in the future. */
  aiAgentQuiet: Record<string, { until: string }>;
  aiAgentSkipPrepUntil: string | null;
  aiAgentSchedules: Record<string, { on: boolean; until?: string }>;
  /** The member may reorder / hide the built-in sections of their own Morning Brief. */
  aiAgentBriefEdit: boolean;
}

export interface AppConfigInput {
  role: string | null | undefined;
  allowedNavSections?: string[] | null;
  skipDeviceHealthGate?: boolean | null;
  /** organization_memberships.settings (parsed). */
  settings?: object | null;
  /** users.call_sync_enabled (rows from before the per-org choice). */
  storedCallSync?: boolean | null;
  /** Custom dashboards given to them by name or role (shared-dashboards.util). */
  sharedDashboards?: { any: boolean; inApp: boolean };
}

/**
 * Does this member do sales work on the phone — Inbox or Calls (or every
 * section)? That is the default for capturing their calls and asking for a
 * daily target. Members without either (FMS, products, gallery…) make no
 * work calls, so by default nothing is captured and nothing is asked.
 */
export function hasSalesNav(nav: string[] | null | undefined): boolean {
  if (!Array.isArray(nav) || nav.length === 0) return true;
  return nav.includes('inbox') || nav.includes('calls');
}

/** Only their own tasks, no Inbox or Calls: the app opens on Tasks. */
export function isOwnTasksNav(nav: string[] | null | undefined): boolean {
  return Array.isArray(nav) && nav.includes('my-work') && !hasSalesNav(nav);
}

/**
 * Default Tasks kinds for members whose owner has not chosen — what the page
 * showed before: Sales for members with Inbox or Leads (unless they were on
 * own work only), Delegation always, FMS kinds whenever FMS is on.
 */
export function defaultTasksKinds(nav: string[] | null | undefined): string[] {
  if (!Array.isArray(nav) || nav.length === 0) return [...TASK_KINDS];
  const ownOnly = !nav.includes('tasks');
  const sales = !ownOnly && (nav.includes('leads') || nav.includes('inbox'));
  return TASK_KINDS.filter((k) => k !== 'agent' || sales);
}

/** Default Tasks scope: agents and own-work members see their own tasks. */
export function defaultTasksScope(
  role: string | null | undefined,
  nav: string[] | null | undefined,
): TasksScope {
  const r = (role || '').toLowerCase();
  if (r === 'agent') return 'own';
  const restricted = Array.isArray(nav) && nav.length > 0;
  return restricted && !nav.includes('tasks') ? 'own' : 'team';
}

function pageList(raw: unknown, allowed: readonly string[]): string[] | null {
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string')) return null;
  if (raw.some((x) => !allowed.includes(x))) return null;
  return sortPages(raw as string[]);
}

/** Known ids only (else null), no repeats, in catalogue order. */
function idList(raw: unknown, known: readonly string[]): string[] | null {
  if (!Array.isArray(raw) || raw.some((x) => !known.includes(x as string))) return null;
  return known.filter((id) => raw.includes(id));
}

/** { kind: part ids } with known kinds and only the parts each kind has (else null). */
function taskCardMap(raw: unknown): Record<string, string[]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string[]> = {};
  for (const [kind, ids] of Object.entries(raw as Record<string, unknown>)) {
    if (!(TASK_KINDS as readonly string[]).includes(kind)) return null;
    const list = idList(ids, taskCardFieldsFor(kind));
    if (!list) return null;
    out[kind] = list;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * A tasksCard change from a request: { kind: parts } sets that kind, { kind: null }
 * puts it back to every part. Kinds left out are not touched (mergeTasksCard).
 * Null when the value is not a valid change.
 */
export function parseTasksCardPatch(raw: unknown): Record<string, string[] | null> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  const lists = Object.fromEntries(entries.filter(([, v]) => v !== null));
  const parsed = Object.keys(lists).length ? taskCardMap(lists) : {};
  if (!parsed) return null;
  const out: Record<string, string[] | null> = { ...parsed };
  for (const [kind, v] of entries) {
    if (v !== null) continue;
    if (!(TASK_KINDS as readonly string[]).includes(kind)) return null;
    out[kind] = null;
  }
  return Object.keys(out).length ? out : null;
}

/** The member's tasksCard after a change: only the kinds in the change move. */
export function mergeTasksCard(
  current: Record<string, string[]> | undefined,
  patch: Record<string, string[] | null>,
): Record<string, string[]> | undefined {
  const next = { ...(current ?? {}) };
  for (const [kind, parts] of Object.entries(patch)) {
    if (parts === null) delete next[kind];
    else next[kind] = parts;
  }
  return Object.keys(next).length ? next : undefined;
}

/** A valid ISO time (normalised), else null. */
function isoTime(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

const plainObject = (raw: unknown): raw is Record<string, unknown> =>
  !!raw && typeof raw === 'object' && !Array.isArray(raw);

/** { kind: { until: ISO } } with kind = a watch kind id; null when not that shape. */
function quietMap(raw: unknown): Record<string, { until: string }> | null {
  if (!plainObject(raw)) return null;
  const out: Record<string, { until: string }> = {};
  for (const [kind, v] of Object.entries(raw)) {
    if (!/^[a-z_]{3,40}$/.test(kind) || !plainObject(v)) return null;
    const until = isoTime(v.until);
    if (!until) return null;
    out[kind] = { until };
  }
  return out;
}

/** { key: { on, until? } } with known schedule keys; null when not that shape. */
function scheduleMap(raw: unknown): Record<string, { on: boolean; until?: string }> | null {
  if (!plainObject(raw)) return null;
  const out: Record<string, { on: boolean; until?: string }> = {};
  for (const [key, v] of Object.entries(raw)) {
    if (!(AI_AGENT_SCHEDULE_KEYS as readonly string[]).includes(key)) return null;
    if (!plainObject(v) || typeof v.on !== 'boolean') return null;
    const until = v.until === undefined || v.until === null ? null : isoTime(v.until);
    if (v.until !== undefined && v.until !== null && !until) return null;
    out[key] = until ? { on: v.on, until } : { on: v.on };
  }
  return out;
}

/** Server provenance { key: { byUserId, at } } (unknown entries dropped). */
function metaMap(raw: unknown): Record<string, { byUserId: string; at: string }> | null {
  if (!plainObject(raw)) return null;
  const out: Record<string, { byUserId: string; at: string }> = {};
  for (const [key, v] of Object.entries(raw)) {
    if (plainObject(v) && typeof v.byUserId === 'string' && typeof v.at === 'string') {
      out[key] = { byUserId: v.byUserId, at: v.at };
    }
  }
  return Object.keys(out).length ? out : null;
}

/**
 * A member's own "Fewer like this" change (`PATCH /organizations/members/me`): every until at most
 * 7 days ahead. Returns the reason when not allowed.
 */
export function selfQuietProblem(quiet: unknown, now = Date.now()): string | null {
  if (quiet === null) return null;
  const map = plainObject(quiet) ? quietMap(Object.fromEntries(Object.entries(quiet).filter(([, v]) => v !== null))) : null;
  if (!map) return 'Invalid value for app.aiAgentQuiet';
  for (const [kind, { until }] of Object.entries(map)) {
    if (Date.parse(until) > now + AI_AGENT_QUIET_MAX_MS + 60_000) {
      return `aiAgentQuiet.${kind} can be at most 7 days ahead`;
    }
  }
  return null;
}

/** Map keys that merge by entry on a request ({ entry: null } removes that entry). */
export const AI_AGENT_MAP_KEYS = ['aiAgentQuiet', 'aiAgentSchedules'] as const;

/** A change to aiAgentQuiet / aiAgentSchedules: entries to set, null entries to remove; null when invalid. */
export function parseAgentMapPatch(
  key: (typeof AI_AGENT_MAP_KEYS)[number],
  raw: unknown,
): Record<string, Record<string, unknown> | null> | null {
  if (!plainObject(raw)) return null;
  const entries = Object.entries(raw);
  const sets = Object.fromEntries(entries.filter(([, v]) => v !== null));
  const parsed = Object.keys(sets).length ? (key === 'aiAgentQuiet' ? quietMap(sets) : scheduleMap(sets)) : {};
  if (!parsed) return null;
  const out: Record<string, Record<string, unknown> | null> = { ...parsed };
  for (const [entry, v] of entries) {
    if (v !== null) continue;
    const known = key === 'aiAgentQuiet' ? /^[a-z_]{3,40}$/.test(entry) : (AI_AGENT_SCHEDULE_KEYS as readonly string[]).includes(entry);
    if (!known) return null;
    out[entry] = null;
  }
  return Object.keys(out).length ? out : null;
}

/** The stored map after a change: only the entries in the change move (undefined = empty). */
export function mergeAgentMap(
  current: Record<string, unknown> | undefined,
  patch: Record<string, Record<string, unknown> | null>,
): Record<string, unknown> | undefined {
  const next: Record<string, unknown> = { ...(current ?? {}) };
  for (const [entry, v] of Object.entries(patch)) {
    if (v === null) delete next[entry];
    else next[entry] = v;
  }
  return Object.keys(next).length ? next : undefined;
}

/** Quiet entries still in the future (the weekly reset drops the rest on read). */
export function liveQuiet(
  quiet: Record<string, { until: string }> | undefined,
  now = Date.now(),
): Record<string, { until: string }> {
  return Object.fromEntries(
    Object.entries(quiet ?? {}).filter(([, v]) => Date.parse(v.until) > now),
  );
}

/** AI Agent is on unless the member's settings say `aiAgent: false` (owner rule 2026-11-12: on by default for every org and user). */
export function isAiAgentOn(app: Pick<MemberAppSettings, 'aiAgent'> | null | undefined): boolean {
  return app?.aiAgent !== false;
}

/** Keeps only known keys with the right types; anything else is dropped. */
export function parseAppSettings(raw: unknown): MemberAppSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: MemberAppSettings = {};
  for (const key of [
    'captureCalls',
    'canChangeCallSync',
    'dailyTarget',
    'onboardingTour',
    'aiAgent',
    'aiAgentPanel',
    'aiAgentCallAssist',
    'aiAgentGhostReply',
    'aiAgentSendDirect',
    'aiAgentCoaching',
    'aiAgentVoice',
    'aiAgentSounds',
  ] as const) {
    if (typeof r[key] === 'boolean') out[key] = r[key];
  }
  if (
    typeof r.aiAgentNudgesPerDay === 'number' &&
    Number.isInteger(r.aiAgentNudgesPerDay) &&
    r.aiAgentNudgesPerDay >= 0 &&
    r.aiAgentNudgesPerDay <= 5
  ) {
    out.aiAgentNudgesPerDay = r.aiAgentNudgesPerDay;
  }
  if ((AI_AGENT_MOTION as readonly unknown[]).includes(r.aiAgentMotion)) {
    out.aiAgentMotion = r.aiAgentMotion as AiAgentMotion;
  }
  const quiet = quietMap(r.aiAgentQuiet);
  if (quiet) out.aiAgentQuiet = quiet;
  const skip = isoTime(r.aiAgentSkipPrepUntil);
  if (skip) out.aiAgentSkipPrepUntil = skip;
  const schedules = scheduleMap(r.aiAgentSchedules);
  if (schedules) out.aiAgentSchedules = schedules;
  const brief = parseMemberBrief(r.aiAgentBrief);
  if (brief) out.aiAgentBrief = brief;
  const meta = metaMap(r.aiAgentMeta);
  if (meta) out.aiAgentMeta = meta;
  if (
    typeof r.landingPage === 'string' &&
    (LANDING_PAGES as readonly string[]).includes(r.landingPage)
  ) {
    out.landingPage = r.landingPage;
  }
  const drawer = pageList(r.drawer, PAGE_IDS);
  if (drawer) out.drawer = drawer;
  // Tabs keep the owner's order (it is the bar's order).
  if (Array.isArray(r.tabs) && pageList(r.tabs, TAB_PAGE_IDS)) {
    const tabs = [...new Set(r.tabs as string[])];
    if (tabs.length === 0 || (tabs.length >= MIN_TABS && tabs.length <= MAX_TABS)) {
      out.tabs = tabs;
    }
  }
  const kinds = idList(r.tasksKinds, TASK_KINDS);
  if (kinds?.length) out.tasksKinds = kinds;
  if ((TASKS_SCOPE as readonly unknown[]).includes(r.tasksScope)) {
    out.tasksScope = r.tasksScope as TasksScope;
  }
  if ((TASKS_START_TABS as readonly unknown[]).includes(r.tasksStartTab)) {
    out.tasksStartTab = r.tasksStartTab as string;
  }
  if ((TASKS_START_SEGMENTS as readonly unknown[]).includes(r.tasksStartSegment)) {
    out.tasksStartSegment = r.tasksStartSegment as string;
  }
  if ((TASKS_GROUP_BYS as readonly unknown[]).includes(r.tasksGroupBy)) {
    out.tasksGroupBy = r.tasksGroupBy as string;
  }
  const filters = idList(r.tasksFilters, TASK_FILTER_IDS);
  if (filters) out.tasksFilters = filters;
  const tools = idList(r.tasksTools, TASK_TOOL_IDS);
  if (tools) out.tasksTools = tools;
  const card = idList(r.inboxCard, INBOX_CARD_FIELD_IDS);
  if (card) out.inboxCard = card;
  const taskCard = taskCardMap(r.tasksCard);
  if (taskCard) out.tasksCard = taskCard;
  return out;
}

/** The pages, landing page and Tasks settings the member gets. */
export function resolvePages(input: {
  role: string | null | undefined;
  allowedNavSections?: string[] | null;
  app: MemberAppSettings;
  sharedDashboards?: { any: boolean; inApp: boolean };
}) {
  const nav = input.allowedNavSections;
  const legacy = legacyPages(nav, input.role);
  const pagesChosen = input.app.drawer !== undefined || input.app.tabs !== undefined;
  let drawer = input.app.drawer ?? legacy.drawer;
  // A dashboard given to them for the app is in their menu even when the
  // owner did not tick My dashboards.
  if (input.sharedDashboards?.inApp && !drawer.includes('custom-dashboards')) {
    drawer = sortPages([...drawer, 'custom-dashboards']);
  }
  const tabs = input.app.tabs ?? legacy.tabs;
  const onPhone = [...tabs, ...drawer.filter((id) => APP_PAGE_IDS.includes(id))];

  const landingPage = (() => {
    const chosen = input.app.landingPage;
    if (chosen && chosen !== 'auto' && onPhone.includes(chosen)) return chosen;
    if (!pagesChosen) {
      // The old automatic order, so nobody's phone moves until edited.
      if (isOwnTasksNav(nav) && onPhone.includes('tasks')) return 'tasks';
      const old = ['inbox', 'dashboard', 'photo-gallery', 'leads', 'tasks'];
      return old.find((id) => onPhone.includes(id)) ?? onPhone[0] ?? 'none';
    }
    return onPhone[0] ?? 'none';
  })();

  return {
    drawer,
    tabs,
    landingPage,
    tasks: resolveTasksPage(input),
    pagesChosen,
  };
}

/** The Tasks page settings the member gets. */
export function resolveTasksPage(input: {
  role: string | null | undefined;
  allowedNavSections?: string[] | null;
  app: MemberAppSettings;
}): ResolvedTasksPage {
  const nav = input.allowedNavSections;
  const kinds = input.app.tasksKinds ?? defaultTasksKinds(nav);
  // Agents only ever see their own tasks (role scope on the server).
  const scope: TasksScope =
    (input.role || '').toLowerCase() === 'agent'
      ? 'own'
      : (input.app.tasksScope ?? defaultTasksScope(input.role, nav));
  const relevant = relevantTaskFilters(kinds, scope);
  const tab = input.app.tasksStartTab;
  return {
    kinds,
    kindsChosen: input.app.tasksKinds !== undefined,
    scope,
    startTab: tab && (tab === 'all' || kinds.includes(tab)) ? tab : null,
    startSegment: input.app.tasksStartSegment ?? null,
    groupBy: input.app.tasksGroupBy ?? null,
    filters: input.app.tasksFilters
      ? relevant.filter((f) => input.app.tasksFilters!.includes(f))
      : relevant,
    tools: input.app.tasksTools ?? [...TASK_TOOL_IDS],
  };
}

export function resolveAppConfig(input: AppConfigInput): ResolvedAppConfig {
  const role = (input.role || '').toLowerCase();
  const isAgent = role === 'agent';
  const settings = (input.settings ?? {}) as Record<string, unknown>;
  const app = parseAppSettings(settings.app);
  const sales = hasSalesNav(input.allowedNavSections);

  const canChangeCallSync =
    app.captureCalls === false ? false : (app.canChangeCallSync ?? !isAgent);

  let captureCalls: boolean;
  if (app.captureCalls === false) {
    captureCalls = false;
  } else if (!canChangeCallSync) {
    // The member cannot switch it: the owner's choice, else on (agents' work
    // record) when they do sales work on the phone.
    captureCalls = app.captureCalls ?? sales;
  } else {
    const own = settings.callSyncEnabled;
    if (typeof own === 'boolean') captureCalls = own;
    else if (typeof input.storedCallSync === 'boolean')
      captureCalls = input.storedCallSync;
    else captureCalls = app.captureCalls ?? role !== 'owner';
  }

  const pages = resolvePages({
    role: input.role,
    allowedNavSections: input.allowedNavSections,
    app,
    sharedDashboards: input.sharedDashboards,
  });
  const aiAgent = isAiAgentOn(app);

  return {
    captureCalls,
    canChangeCallSync,
    // The gate checks call recording health: no capture, nothing to check.
    healthGate: isAgent && !input.skipDeviceHealthGate && captureCalls,
    dailyTarget: app.dailyTarget ?? (isAgent && sales),
    onboardingTour: app.onboardingTour ?? true,
    workLanguage:
      typeof settings.taskEngineLanguage === 'string'
        ? settings.taskEngineLanguage
        : null,
    inboxCard: app.inboxCard ?? [...DEFAULT_INBOX_CARD],
    tasksCard: Object.fromEntries(
      TASK_KINDS.map((k) => [k, app.tasksCard?.[k] ?? taskCardFieldsFor(k)]),
    ),
    ...pages,
    // AI Agent on: the phone opens on the agent screen (/home/agent) unless the owner chose a landing page.
    landingPage: aiAgent && !app.landingPage ? 'agent' : pages.landingPage,
    aiAgent,
    aiAgentPanel: app.aiAgentPanel ?? aiAgent,
    aiAgentCallAssist: app.aiAgentCallAssist ?? true,
    aiAgentGhostReply: app.aiAgentGhostReply ?? true,
    aiAgentSendDirect: app.aiAgentSendDirect ?? false,
    aiAgentNudgesPerDay: app.aiAgentNudgesPerDay ?? null,
    aiAgentCoaching: app.aiAgentCoaching ?? false,
    aiAgentVoice: app.aiAgentVoice ?? true,
    aiAgentMotion: app.aiAgentMotion ?? 'full',
    aiAgentSounds: app.aiAgentSounds ?? true,
    aiAgentQuiet: liveQuiet(app.aiAgentQuiet),
    aiAgentSkipPrepUntil: app.aiAgentSkipPrepUntil ?? null,
    aiAgentSchedules: app.aiAgentSchedules ?? {},
    aiAgentBriefEdit: app.aiAgentBrief?.memberCanEdit === true,
  };
}
