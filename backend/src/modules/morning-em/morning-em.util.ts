/**
 * Morning EM rules with no I/O: the org setup (every rule is a setting, with a member's own values
 * on top), yesterday's score out of 100 and the shape checks on what the AI found in the call
 * recordings. Shared by the service, MCP, the WhatsApp group and the specs.
 */

/** Parts of the EM; a part switched off (for everyone or for one member) is left out. */
export const EM_STEPS = [
  'planCalls',
  'planTasks',
  'planVisits',
  'reportCalls',
  'reportLongCalls',
  'reportOfficeTime',
  'leadProblem',
  'ownQuestions',
  'mistakes',
  'training',
  'score',
] as const;
export type EmStep = (typeof EM_STEPS)[number];
export type EmSteps = Record<EmStep, boolean>;

/** Parts of yesterday's score; the number is how much the part weighs (0 = left out). */
export const SCORE_PARTS = [
  'connected',
  'longCalls',
  'officeTime',
  'quality',
  'plan',
] as const;
export type ScorePartKey = (typeof SCORE_PARTS)[number];
export type ScoreWeights = Record<ScorePartKey, number>;

export interface EmOwnerQuestion {
  id: string;
  text: string;
}

/** One more number the member plans for the day, in the owner's own words ("How many demos will you book?"). */
export interface EmPlanQuestion {
  id: string;
  text: string;
  /** Fewest to plan without a nudge (0 = never nudge). */
  min: number;
}

/** One reason a member can pick when they say the leads are not good, with what to do about it. */
export interface EmLeadProblem {
  id: string;
  text: string;
  tip: string;
}

export interface EmOwnerTraining {
  id: string;
  customerLine: string;
  modelAnswer: string;
}

/** The rules an EM runs on. Each one can also be set for a single member. */
export interface EmRules {
  /** Fewest calls a member may plan for the day without a warning. */
  minCalls: number;
  /** Fewest visits / video calls to plan without a nudge (0 = never nudge). */
  minVisits: number;
  /** Late tasks expected to be cleared in a day on top of the ones due today. */
  lateTasksPerDay: number;
  /** How many warnings a low calls plan gets before it is kept and flagged (0 = flag at once). */
  warnings: number;
  /** Office hours in the org time zone, "HH:MM". */
  officeStart: string;
  officeEnd: string;
  /** The owner's own questions, each needs a written answer. */
  questions: EmOwnerQuestion[];
  /** The owner's own practice questions; asked before the ones made from the recordings. */
  training: EmOwnerTraining[];
  /** More numbers to plan for the day, after calls / tasks / visits (any business: demos, quotes, samples). */
  planQuestions: EmPlanQuestion[];
  /** Reasons offered when a member says the leads are not good; empty = the app's general list. */
  leadProblems: EmLeadProblem[];
  /** What a good call is in this business: the AI judges the recordings against this. Empty = the built-in rules. */
  coachRules: string;
  steps: EmSteps;
  scoreWeights: ScoreWeights;
  /** Connected calls that earn the full "connected" part; null = half of minCalls. */
  connectedGoal: number | null;
  /** Calls over a minute that earn the full "longCalls" part; null = a quarter of minCalls. */
  longCallGoal: number | null;
}

export const RULE_KEYS = [
  'minCalls',
  'minVisits',
  'lateTasksPerDay',
  'warnings',
  'officeStart',
  'officeEnd',
  'questions',
  'training',
  'planQuestions',
  'leadProblems',
  'coachRules',
  'steps',
  'scoreWeights',
  'connectedGoal',
  'longCallGoal',
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

export interface MorningEmSettings extends EmRules {
  enabled: boolean;
  /** Only these members get the EM; empty = every member with the daily target switch on. */
  userIds: string[];
  /** WhatsApp group that gets the daily report; null = no report. */
  reportGroupId: string | null;
  /** When the daily report is posted, "HH:MM" in the org time zone. */
  reportTime: string;
  /** One member's own rules, by user id: what is set here replaces the shared value for them. */
  members: Record<string, Partial<EmRules>>;
}

export const MAX_OWNER_QUESTIONS = 10;
export const MAX_OWNER_TRAINING = 20;
export const MAX_PLAN_QUESTIONS = 5;
export const MAX_LEAD_PROBLEMS = 8;
export const MAX_MEMBER_OVERRIDES = 200;

/** Used when the owner has not written their own (settings.coachRules is empty). */
export const DEFAULT_COACH_RULES =
  'Say your name and company and why you are calling. Ask what the customer needs, how much, by when and who decides. Never invent a price, discount or delivery date. Never argue or run down anyone. End every call with a next step fixed to a day and time.';

export const DEFAULT_EM_RULES: EmRules = {
  minCalls: 60,
  minVisits: 2,
  lateTasksPerDay: 10,
  warnings: 3,
  officeStart: '10:00',
  officeEnd: '18:30',
  questions: [],
  training: [],
  planQuestions: [],
  leadProblems: [],
  coachRules: '',
  steps: {
    planCalls: true,
    planTasks: true,
    planVisits: true,
    reportCalls: true,
    reportLongCalls: true,
    reportOfficeTime: true,
    leadProblem: true,
    ownQuestions: true,
    mistakes: true,
    training: true,
    score: true,
  },
  scoreWeights: {
    connected: 30,
    longCalls: 20,
    officeTime: 20,
    quality: 20,
    plan: 10,
  },
  connectedGoal: null,
  longCallGoal: null,
};

export const DEFAULT_MORNING_EM_SETTINGS: MorningEmSettings = {
  ...DEFAULT_EM_RULES,
  enabled: false,
  userIds: [],
  reportGroupId: null,
  reportTime: '11:00',
  members: {},
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BAD = Symbol('bad');

const line = (v: unknown, max: number) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';

const whole = (v: unknown, min: number, max: number): number | typeof BAD => {
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string' && v.trim()
        ? Number(v)
        : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : BAD;
};

/** Short stable id from the words, so the same question keeps its id when the list is re-sent. */
function idOf(words: string, taken: Set<string>): string {
  const base =
    words
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24)
      .replace(/-+$/, '') || 'q';
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

function questions(raw: unknown): EmOwnerQuestion[] | typeof BAD {
  if (!Array.isArray(raw) || raw.length > MAX_OWNER_QUESTIONS) return BAD;
  const out: EmOwnerQuestion[] = [];
  const taken = new Set<string>();
  for (const item of raw) {
    const o: Record<string, unknown> | null =
      typeof item === 'string'
        ? { text: item }
        : item && typeof item === 'object'
          ? (item as Record<string, unknown>)
          : null;
    const text = line(o?.text, 300);
    if (!o || !text) return BAD;
    const given = line(o.id, 40);
    let id = given;
    if (!given || taken.has(given)) id = idOf(text, taken);
    else taken.add(given);
    out.push({ id, text });
  }
  return out;
}

function training(raw: unknown): EmOwnerTraining[] | typeof BAD {
  if (!Array.isArray(raw) || raw.length > MAX_OWNER_TRAINING) return BAD;
  const out: EmOwnerTraining[] = [];
  const taken = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') return BAD;
    const o = item as Record<string, unknown>;
    const customerLine = line(o.customerLine, 300);
    const modelAnswer = line(o.modelAnswer, 400);
    if (!customerLine || !modelAnswer) return BAD;
    const given = line(o.id, 40);
    let id = given;
    if (!given || taken.has(given)) id = idOf(customerLine, taken);
    else taken.add(given);
    out.push({ id, customerLine, modelAnswer });
  }
  return out;
}

function planQuestions(raw: unknown): EmPlanQuestion[] | typeof BAD {
  if (!Array.isArray(raw) || raw.length > MAX_PLAN_QUESTIONS) return BAD;
  const out: EmPlanQuestion[] = [];
  const taken = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') return BAD;
    const o = item as Record<string, unknown>;
    const text = line(o.text, 300);
    const min = o.min == null ? 0 : whole(o.min, 0, 1000);
    if (!text || min === BAD) return BAD;
    const given = line(o.id, 40);
    let id = given;
    if (!given || taken.has(given)) id = idOf(text, taken);
    else taken.add(given);
    out.push({ id, text, min });
  }
  return out;
}

function leadProblems(raw: unknown): EmLeadProblem[] | typeof BAD {
  if (!Array.isArray(raw) || raw.length > MAX_LEAD_PROBLEMS) return BAD;
  const out: EmLeadProblem[] = [];
  const taken = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') return BAD;
    const o = item as Record<string, unknown>;
    const text = line(o.text, 120);
    if (!text) return BAD;
    const given = line(o.id, 40);
    let id = given;
    if (!given || taken.has(given)) id = idOf(text, taken);
    else taken.add(given);
    out.push({ id, text, tip: line(o.tip, 300) });
  }
  return out;
}

/** A { name: value } object checked name by name; returns only the names sent. */
function flags<K extends string, T>(
  raw: unknown,
  names: readonly K[],
  check: (v: unknown) => T | typeof BAD,
): Partial<Record<K, T>> | typeof BAD {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return BAD;
  const out: Partial<Record<K, T>> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(names as readonly string[]).includes(name)) return BAD;
    const checked = check(value);
    if (checked === BAD) return BAD;
    out[name as K] = checked;
  }
  return out;
}

/**
 * One checker per rule: the clean value, or BAD. `steps` and `scoreWeights` return only the names
 * sent, so a patch merges onto what is saved.
 */
const CHECK: Record<RuleKey, (v: unknown) => unknown> = {
  minCalls: (v) => whole(v, 1, 500),
  minVisits: (v) => whole(v, 0, 100),
  lateTasksPerDay: (v) => whole(v, 0, 500),
  warnings: (v) => whole(v, 0, 5),
  officeStart: (v) => (typeof v === 'string' && HHMM.test(v) ? v : BAD),
  officeEnd: (v) => (typeof v === 'string' && HHMM.test(v) ? v : BAD),
  questions,
  training,
  planQuestions,
  leadProblems,
  coachRules: (v) =>
    typeof v === 'string' && v.length <= 2000 ? v.trim() : BAD,
  steps: (v) => flags(v, EM_STEPS, (x) => (typeof x === 'boolean' ? x : BAD)),
  scoreWeights: (v) => flags(v, SCORE_PARTS, (x) => whole(x, 0, 100)),
  connectedGoal: (v) => (v === null ? null : whole(v, 1, 2000)),
  longCallGoal: (v) => (v === null ? null : whole(v, 1, 2000)),
};

const MERGED: readonly RuleKey[] = ['steps', 'scoreWeights'];

/** The valid rules in a saved object; anything missing or bad is simply not there. */
function savedRules(raw: unknown): Partial<EmRules> {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of RULE_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined) continue;
    const checked = CHECK[key](value);
    if (checked !== BAD) out[key] = checked;
  }
  return out;
}

/** Rules with another set on top (`steps` and `scoreWeights` merge name by name). */
function withRules<T extends EmRules>(base: T, over: Partial<EmRules>): T {
  return {
    ...base,
    ...over,
    steps: { ...base.steps, ...(over.steps ?? {}) },
    scoreWeights: { ...base.scoreWeights, ...(over.scoreWeights ?? {}) },
  };
}

export function parseMorningEmSettings(raw: unknown): MorningEmSettings {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_MORNING_EM_SETTINGS;
  const members: Record<string, Partial<EmRules>> = {};
  if (r.members && typeof r.members === 'object' && !Array.isArray(r.members)) {
    for (const [userId, value] of Object.entries(
      r.members as Record<string, unknown>,
    )) {
      if (
        !UUID.test(userId) ||
        Object.keys(members).length >= MAX_MEMBER_OVERRIDES
      )
        continue;
      const own = savedRules(value);
      if (Object.keys(own).length) members[userId] = own;
    }
  }
  const settings = withRules(
    {
      ...d,
      enabled: r.enabled === true,
      userIds: Array.isArray(r.userIds)
        ? [
            ...new Set(
              r.userIds.filter(
                (x): x is string => typeof x === 'string' && x.length > 0,
              ),
            ),
          ].slice(0, 500)
        : [],
      reportGroupId:
        typeof r.reportGroupId === 'string' && UUID.test(r.reportGroupId)
          ? r.reportGroupId
          : null,
      reportTime:
        typeof r.reportTime === 'string' && HHMM.test(r.reportTime)
          ? r.reportTime
          : d.reportTime,
      members,
    },
    savedRules(r),
  );
  if (minutesOf(settings.officeEnd) <= minutesOf(settings.officeStart)) {
    settings.officeStart = d.officeStart;
    settings.officeEnd = d.officeEnd;
  }
  return settings;
}

/** The rules one member's EM runs on: the shared setup with that member's own values on top. */
export function settingsFor(
  settings: MorningEmSettings,
  userId: string,
): MorningEmSettings {
  const own = settings.members[userId];
  return own ? withRules(settings, own) : settings;
}

/**
 * Changed settings, or the name of the first bad field. Only the fields sent change. A rule sent as
 * null goes back to its default; `members` is { userId: { rule: value | null } | null }, merged
 * member by member (null = that member follows the shared setup again).
 */
export function patchMorningEmSettings(
  current: MorningEmSettings,
  patch: Record<string, unknown>,
): { settings: MorningEmSettings } | { bad: string } {
  const next: Record<string, unknown> = {
    ...current,
    members: { ...current.members },
  };

  /** Applies rule patches onto `target`; `base` is what null falls back to (undefined = remove). */
  const applyRules = (
    target: Record<string, unknown>,
    rules: Record<string, unknown>,
    base?: EmRules,
  ): boolean => {
    for (const [key, value] of Object.entries(rules)) {
      if (value === undefined) continue;
      if (!(RULE_KEYS as readonly string[]).includes(key)) return false;
      const rule = key as RuleKey;
      // For a member, null always means "back to the shared value". For the organization the two
      // goals keep null as a real value (automatic).
      if (
        value === null &&
        (!base || (rule !== 'connectedGoal' && rule !== 'longCallGoal'))
      ) {
        if (base) target[rule] = base[rule];
        else delete target[rule];
        continue;
      }
      const checked = CHECK[rule](value);
      if (checked === BAD) return false;
      target[rule] = MERGED.includes(rule)
        ? { ...(target[rule] ?? {}), ...(checked as object) }
        : checked;
    }
    return true;
  };

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === 'enabled') {
      if (typeof value !== 'boolean') return { bad: key };
      next.enabled = value;
    } else if (key === 'userIds') {
      if (!Array.isArray(value) || value.some((x) => typeof x !== 'string'))
        return { bad: key };
      next.userIds = value;
    } else if (key === 'reportTime') {
      if (typeof value !== 'string' || !HHMM.test(value)) return { bad: key };
      next.reportTime = value;
    } else if (key === 'reportGroupId') {
      if (value !== null && (typeof value !== 'string' || !UUID.test(value)))
        return { bad: key };
      next.reportGroupId = value;
    } else if (key === 'members') {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return { bad: key };
      const members = next.members as Record<string, Record<string, unknown>>;
      for (const [userId, own] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (!UUID.test(userId)) return { bad: key };
        if (own === null) {
          delete members[userId];
          continue;
        }
        if (typeof own !== 'object' || Array.isArray(own)) return { bad: key };
        const one: Record<string, unknown> = { ...(members[userId] ?? {}) };
        if (!applyRules(one, own as Record<string, unknown>))
          return { bad: key };
        if (Object.keys(one).length) members[userId] = one;
        else delete members[userId];
      }
      if (Object.keys(members).length > MAX_MEMBER_OVERRIDES)
        return { bad: key };
    } else if (!applyRules(next, { [key]: value }, DEFAULT_EM_RULES)) {
      return { bad: key };
    }
  }
  const settings = parseMorningEmSettings(next);
  if (minutesOf(String(next.officeEnd)) <= minutesOf(String(next.officeStart)))
    return { bad: 'officeEnd' };
  for (const own of Object.values(settings.members)) {
    const merged = withRules(settings, own);
    if (minutesOf(merged.officeEnd) <= minutesOf(merged.officeStart))
      return { bad: 'members' };
  }
  return { settings };
}

/**
 * Today's practice questions: the owner's own first (a different pair each day when there are
 * more than two), then the ones made from the recordings, two in all.
 */
export function pickTraining(
  owner: EmOwnerTraining[],
  fromCalls: EmTraining[],
  day: string,
): EmTraining[] {
  const out: EmTraining[] = [];
  if (owner.length) {
    const dayNumber =
      Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000) || 0;
    const start = (dayNumber * 2) % owner.length;
    for (let k = 0; k < Math.min(2, owner.length); k += 1) {
      const t = owner[(start + k) % owner.length];
      out.push({ customerLine: t.customerLine, modelAnswer: t.modelAnswer });
    }
  }
  for (const t of fromCalls) {
    if (out.length >= 2) break;
    out.push(t);
  }
  return out;
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export interface YesterdayCalls {
  /** Calls the member wrote in yesterday's plan (0 = no plan). */
  plannedCalls: number;
  dialed: number;
  connected: number;
  uniquePhones: number;
  /** Calls of one minute or more. */
  longCalls: number;
  /** First and last connected call, minutes after midnight in the org time zone; null = none. */
  firstCallMinute: number | null;
  lastCallMinute: number | null;
}

export interface ScorePart {
  key: ScorePartKey;
  points: number;
  max: number;
}

/**
 * Yesterday's score out of 100. The parts and how much each weighs come from the setup
 * (scoreWeights; a part with weight 0 is left out): calls connected, calls over a minute, office
 * time used, right questions asked on calls (from the recordings; left out when no recording could
 * be judged) and an honest plan. The rest is scaled up so the total is always out of 100.
 */
export function scoreYesterday(
  calls: YesterdayCalls,
  rules: EmRules,
  quality: number | null,
): { parts: ScorePart[]; total: number } {
  const ratio = (value: number, goal: number) =>
    goal <= 0 ? 0 : Math.max(0, Math.min(1, value / goal));
  const office = minutesOf(rules.officeEnd) - minutesOf(rules.officeStart);
  let used = 0;
  if (calls.firstCallMinute != null && calls.lastCallMinute != null) {
    const from = Math.max(calls.firstCallMinute, minutesOf(rules.officeStart));
    const to = Math.min(calls.lastCallMinute, minutesOf(rules.officeEnd));
    used = Math.max(0, to - from);
  }
  const share: Record<ScorePartKey, number | null> = {
    connected: ratio(
      calls.connected,
      rules.connectedGoal ?? rules.minCalls / 2,
    ),
    longCalls: ratio(calls.longCalls, rules.longCallGoal ?? rules.minCalls / 4),
    officeTime: ratio(used, office),
    quality: quality == null ? null : ratio(quality, 100),
    plan: ratio(calls.plannedCalls, rules.minCalls / 2),
  };
  const parts: ScorePart[] = [];
  for (const key of SCORE_PARTS) {
    const max = rules.scoreWeights[key];
    const part = share[key];
    if (!max || part == null) continue;
    parts.push({ key, max, points: Math.round(max * part) });
  }
  const max = parts.reduce((s, p) => s + p.max, 0);
  const got = parts.reduce((s, p) => s + p.points, 0);
  return { parts, total: max ? Math.round((got / max) * 100) : 0 };
}

/**
 * What kind of mistake a call had, so the same one can be counted across days. General to any
 * calling team; "other" is never counted as a repeat.
 */
export const EM_MISTAKE_KINDS = [
  'no_intro',
  'need_not_asked',
  'no_next_step',
  'invented_promise',
  'argued',
  'other',
] as const;
export type EmMistakeKind = (typeof EM_MISTAKE_KINDS)[number];

export interface EmMistake {
  kind: EmMistakeKind;
  customerName: string;
  phone: string;
  /** ISO time of the call. */
  calledAt: string | null;
  customerSaid: string;
  agentSaid: string;
  why: string;
  better: string;
}

export interface EmTraining {
  customerLine: string;
  modelAnswer: string;
}

export interface EmPrep {
  /** Recordings read. */
  reviewed: number;
  /** 0–100: how often the right questions were asked; null = nothing to judge. */
  quality: number | null;
  /** What was not asked, short phrases. */
  missed: string[];
  mistakes: EmMistake[];
  training: EmTraining[];
}

export const EMPTY_PREP: EmPrep = {
  reviewed: 0,
  quality: null,
  missed: [],
  mistakes: [],
  training: [],
};

export interface EmCallForReview {
  customerName: string;
  phone: string;
  calledAt: string | null;
  durationSeconds: number;
  transcript: string;
}

const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';

/** The model's JSON, checked field by field against the calls it was given. Bad items are dropped. */
export function parsePrep(raw: unknown, calls: EmCallForReview[]): EmPrep {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const q = Number(r.quality);
  const mistakes: EmMistake[] = [];
  for (const item of Array.isArray(r.mistakes) ? r.mistakes : []) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const call = calls[Number(m.call) - 1];
    const agentSaid = text(m.agentSaid, 300);
    const better = text(m.better, 400);
    if (!call || !agentSaid || !better) continue;
    mistakes.push({
      customerName: call.customerName,
      phone: call.phone,
      calledAt: call.calledAt,
      customerSaid: text(m.customerSaid, 300),
      agentSaid,
      why: text(m.why, 300),
      better,
      kind: (EM_MISTAKE_KINDS as readonly string[]).includes(String(m.kind))
        ? (m.kind as EmMistakeKind)
        : 'other',
    });
    if (mistakes.length === 3) break;
  }
  const training: EmTraining[] = [];
  for (const item of Array.isArray(r.training) ? r.training : []) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const customerLine = text(t.customerLine, 300);
    const modelAnswer = text(t.modelAnswer, 400);
    if (!customerLine || !modelAnswer) continue;
    training.push({ customerLine, modelAnswer });
    if (training.length === 2) break;
  }
  return {
    reviewed: calls.length,
    quality:
      calls.length && Number.isFinite(q)
        ? Math.max(0, Math.min(100, Math.round(q)))
        : null,
    missed: (Array.isArray(r.missed) ? r.missed : [])
      .map((x) => text(x, 80))
      .filter(Boolean)
      .slice(0, 6),
    mistakes,
    training,
  };
}

/** First JSON object in a model reply (it may wrap it in a code fence). */
export function extractJson(reply: string): unknown {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** The stages of one EM, in the order a member walks them. */
export const EM_STAGES = [
  'plan',
  'report',
  'mistakes',
  'training',
  'score',
] as const;
export type EmStage = (typeof EM_STAGES)[number];

export interface EmProgress {
  /** Stages this member's EM has, in order (parts switched off are left out). */
  stages: EmStage[];
  /** How many of them are behind the member: 0 = opened, nothing answered yet. */
  reached: number;
  /** The stage of the last answer, or null when nothing was answered. */
  stage: EmStage | null;
  /** When the last answer was written (ISO), or null. */
  lastAt: string | null;
}

function stageOfAnswer(key: string): EmStage | null {
  if (key.startsWith('plan.')) return 'plan';
  if (
    key.startsWith('why.') ||
    key.startsWith('lead.') ||
    key.startsWith('own.')
  )
    return 'report';
  if (key.startsWith('mistake.')) return 'mistakes';
  if (key.startsWith('training.')) return 'training';
  return null;
}

/**
 * How far a member is in today's EM, read from the answers saved so far. A finished (or skipped)
 * EM has every stage behind it. A stage with nothing to answer (no mistakes found) is passed over.
 */
export function emProgress(
  rules: EmRules,
  session: { status: string; answers: unknown },
): EmProgress {
  const on = rules.steps;
  const has: Record<EmStage, boolean> = {
    plan:
      on.planCalls ||
      on.planTasks ||
      on.planVisits ||
      rules.planQuestions.length > 0,
    report:
      on.reportCalls ||
      on.reportLongCalls ||
      on.reportOfficeTime ||
      (on.ownQuestions && rules.questions.length > 0),
    mistakes: on.mistakes,
    training: on.training,
    score: on.score,
  };
  const stages = EM_STAGES.filter((st) => has[st]);
  const answers = Array.isArray(session.answers)
    ? (session.answers as Array<Record<string, unknown>>)
    : [];
  let last = -1;
  let lastAt: string | null = null;
  for (const a of answers) {
    const st = stageOfAnswer(typeof a?.key === 'string' ? a.key : '');
    if (!st) continue;
    last = Math.max(last, stages.indexOf(st));
    if (typeof a.at === 'string' && (!lastAt || a.at > lastAt)) lastAt = a.at;
  }
  if (session.status !== 'open')
    return {
      stages,
      reached: stages.length,
      stage: stages[stages.length - 1] ?? null,
      lastAt,
    };
  return {
    stages,
    reached: last + 1,
    stage: last >= 0 ? stages[last] : null,
    lastAt,
  };
}

/**
 * How many times each kind of mistake was found for a member on earlier days. `earlier` is that
 * member's saved mistakes of the days before (any order).
 */
export function repeatCounts(
  earlier: unknown[],
): Partial<Record<EmMistakeKind, number>> {
  const out: Partial<Record<EmMistakeKind, number>> = {};
  for (const m of earlier) {
    const kind = (m as { kind?: unknown } | null)?.kind;
    if (
      typeof kind !== 'string' ||
      kind === 'other' ||
      !(EM_MISTAKE_KINDS as readonly string[]).includes(kind)
    )
      continue;
    out[kind as EmMistakeKind] = (out[kind as EmMistakeKind] ?? 0) + 1;
  }
  return out;
}
