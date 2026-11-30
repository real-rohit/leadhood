/**
 * Morning EM setup as the web page sees it. Mirrors `backend/src/modules/morning-em/morning-em.util.ts`
 * (EmRules, MorningEmSettings, limits); keep the two in step.
 */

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

export const SCORE_PARTS = ['connected', 'longCalls', 'officeTime', 'quality', 'plan'] as const;
export type ScorePart = (typeof SCORE_PARTS)[number];

export interface EmQuestion { id?: string; text: string }
export interface EmPlanQuestion { id?: string; text: string; min: number }
export interface EmLeadProblem { id?: string; text: string; tip: string }
export interface EmTraining { id?: string; customerLine: string; modelAnswer: string }

/** The rules an EM runs on; each one can also be set for one member. */
export interface EmRules {
  minCalls: number;
  minVisits: number;
  lateTasksPerDay: number;
  warnings: number;
  officeStart: string;
  officeEnd: string;
  questions: EmQuestion[];
  training: EmTraining[];
  planQuestions: EmPlanQuestion[];
  leadProblems: EmLeadProblem[];
  coachRules: string;
  steps: Record<EmStep, boolean>;
  scoreWeights: Record<ScorePart, number>;
  connectedGoal: number | null;
  longCallGoal: number | null;
}
export type RuleKey = keyof EmRules;

/** What is sent for a change: `steps` and `scoreWeights` carry only the names that changed. */
export type RulesDraft = Partial<Omit<EmRules, 'steps' | 'scoreWeights'>> & {
  steps?: Partial<Record<EmStep, boolean>>;
  scoreWeights?: Partial<Record<ScorePart, number>>;
};

export interface EmSettings extends EmRules {
  enabled: boolean;
  userIds: string[];
  reportGroupId: string | null;
  reportTime: string;
  members: Record<string, RulesDraft>;
  defaultCoachRules?: string;
}

export interface OrgDraft extends RulesDraft {
  enabled?: boolean;
  userIds?: string[];
  reportGroupId?: string | null;
  reportTime?: string;
}

export const LIMITS = {
  questions: 10,
  planQuestions: 5,
  leadProblems: 8,
  training: 20,
  coachRules: 2000,
} as const;

/** Which rules each card of the page saves. */
export const SECTION_RULES = {
  numbers: ['minCalls', 'minVisits', 'lateTasksPerDay', 'warnings', 'officeStart', 'officeEnd'],
  steps: ['steps'],
  lists: ['questions', 'planQuestions', 'training', 'leadProblems'],
  coach: ['coachRules'],
  score: ['scoreWeights', 'connectedGoal', 'longCallGoal'],
} as const satisfies Record<string, readonly RuleKey[]>;
export type RuleSection = keyof typeof SECTION_RULES;
export const RULE_SECTIONS = Object.keys(SECTION_RULES) as RuleSection[];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Rules with a draft on top (`steps` and `scoreWeights` merge name by name, like the server). */
export function withDraft<T extends EmRules>(base: T, draft: RulesDraft): T {
  return {
    ...base,
    ...draft,
    steps: { ...base.steps, ...(draft.steps ?? {}) },
    scoreWeights: { ...base.scoreWeights, ...(draft.scoreWeights ?? {}) },
  };
}

/** A draft with one more change in it. */
export function mergeDraft<D extends RulesDraft>(draft: D, change: RulesDraft): D {
  const next = { ...draft, ...change };
  if (change.steps) next.steps = { ...(draft.steps ?? {}), ...change.steps };
  if (change.scoreWeights) next.scoreWeights = { ...(draft.scoreWeights ?? {}), ...change.scoreWeights };
  return next;
}

/** Only what really differs from `saved` among `keys`: the patch to send. Empty object = nothing to save. */
export function changedOnly(
  draft: Record<string, unknown>,
  saved: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const value = draft[key];
    if (value === undefined) continue;
    if (key === 'steps' || key === 'scoreWeights') {
      const before = (saved[key] ?? {}) as Record<string, unknown>;
      const names: Record<string, unknown> = {};
      for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
        if (!same(v, before[name])) names[name] = v;
      }
      if (Object.keys(names).length) out[key] = names;
    } else if (!same(value, saved[key])) {
      out[key] = value;
    }
  }
  return out;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

export type DraftProblem = 'hours' | 'rows' | null;

/**
 * Lists ready to send (rows left fully empty are dropped, words trimmed), or what is wrong:
 * 'rows' = a row is half filled, 'hours' = the office ends before it starts.
 */
export function cleanPatch(
  patch: Record<string, unknown>,
  effective: EmRules,
): { patch: Record<string, unknown> } | { problem: Exclude<DraftProblem, null> } {
  const out = { ...patch };
  if ('officeStart' in out || 'officeEnd' in out) {
    const { officeStart, officeEnd } = effective;
    if (!HHMM.test(officeStart) || !HHMM.test(officeEnd) || minutes(officeEnd) <= minutes(officeStart))
      return { problem: 'hours' };
  }
  const tidy = <T extends object>(key: string, need: (keyof T)[], all: (keyof T)[]): boolean => {
    if (!Array.isArray(out[key])) return true;
    const rows: T[] = [];
    for (const raw of out[key] as T[]) {
      const row = { ...raw } as Record<string, unknown>;
      for (const f of all) if (typeof row[f as string] === 'string') row[f as string] = (row[f as string] as string).trim();
      if (all.every((f) => typeof row[f as string] !== 'string' || !row[f as string])) continue;
      if (need.some((f) => !row[f as string])) return false;
      if (!row.id) delete row.id;
      rows.push(row as T);
    }
    out[key] = rows;
    return true;
  };
  const ok =
    tidy<EmQuestion>('questions', ['text'], ['text']) &&
    tidy<EmPlanQuestion>('planQuestions', ['text'], ['text']) &&
    tidy<EmLeadProblem>('leadProblems', ['text'], ['text', 'tip']) &&
    tidy<EmTraining>('training', ['customerLine', 'modelAnswer'], ['customerLine', 'modelAnswer']);
  return ok ? { patch: out } : { problem: 'rows' };
}

export interface EmAnswer { key: string; question: string; answer: string; at?: string }
export interface EmMistake {
  customerName?: string;
  phone?: string;
  calledAt?: string | null;
  customerSaid?: string;
  agentSaid?: string;
  why?: string;
  better?: string;
}
export type EmStage = 'plan' | 'report' | 'mistakes' | 'training' | 'score';
/** How far a member is in the day's EM: the stages it has, how many are behind them, the last one answered. */
export interface EmProgress {
  stages: EmStage[];
  reached: number;
  stage: EmStage | null;
  lastAt: string | null;
}
export interface EmSession {
  userId: string;
  name: string | null;
  status: 'open' | 'done' | 'skipped' | string;
  flagged: boolean;
  minCalls?: number;
  progress?: EmProgress;
  /** What the member did on that day: calls from the phone's log, tasks finished. */
  actual?: { dialed: number; connected: number; uniquePhones: number; longCalls: number; tasksDone: number | null };
  score: number | null;
  plan: { calls?: number; tasks?: number; visits?: number };
  yesterday: { dialed?: number; connected?: number; uniquePhones?: number; longCalls?: number } | null;
  answers: EmAnswer[];
  mistakes: EmMistake[];
  completedAt: string | null;
}
export interface EmDayList {
  day: string;
  enabled?: boolean;
  minCalls: number;
  pending?: Array<{ userId: string; name: string | null }>;
  sessions: EmSession[];
}

export const EM_KEY = ['morning-em'] as const;
