import { BadRequestException } from '@nestjs/common';
/**
 * Onboarding flow logic (pure): conditions (branching), `{{…}}` templates for text and tool
 * arguments, typed answer validation, completion checks, A/B arm picks and the step funnel.
 * Everything here is driven by the flow config; nothing here knows a step by name.
 */
import { createHash } from 'node:crypto';

/* ---------- conditions ---------- */

export const CONDITION_OPS = [
  'eq',
  'neq',
  'in',
  'nin',
  'contains',
  'exists',
  'missing',
  'gt',
  'gte',
  'lt',
  'lte',
  'matches',
] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { fact: string; op: ConditionOp; value?: unknown };

/** Facts a condition can read (`checklist.<id>`, `answer.<qid>`, `step.<id>`, `channel.<name>` take a suffix). */
export const CONDITION_FACTS = [
  'industry',
  'plan',
  'subscription',
  'role',
  'language',
  'tenant.ageDays',
  'checklist.',
  'channel.',
  'answer.',
  'step.',
] as const;

export type FactContext = {
  industry?: string | null;
  plan?: string | null;
  subscription?: string | null;
  role?: string | null;
  language?: string | null;
  tenantAgeDays?: number | null;
  /** Setup checklist step id → done. */
  checklist?: Record<string, boolean>;
  /** Question id → answer value. */
  answers?: Record<string, unknown>;
  /** Flow step id → done (or skipped). */
  steps?: Record<string, boolean>;
};

/** Plain text of a scalar answer / template value. */
const toText = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint'
      ? v.toString()
      : '';

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const MAX_DEPTH = 6;
const MAX_NODES = 40;

/** Strict read of a condition (null = none). Throws a fixed English message on a bad one. */
export function parseCondition(
  raw: unknown,
  err: (msg: string) => Error,
  depth = 0,
  count = { n: 0 },
): Condition | null {
  if (raw == null) return null;
  if (!isObj(raw))
    throw new BadRequestException('A condition must be an object');
  if (depth > MAX_DEPTH || ++count.n > MAX_NODES)
    throw new BadRequestException('A condition is too deep or too long');
  if (Array.isArray(raw.all))
    return {
      all: raw.all
        .map((c) => parseCondition(c, err, depth + 1, count))
        .filter((c): c is Condition => !!c),
    };
  if (Array.isArray(raw.any))
    return {
      any: raw.any
        .map((c) => parseCondition(c, err, depth + 1, count))
        .filter((c): c is Condition => !!c),
    };
  if (raw.not !== undefined) {
    const inner = parseCondition(raw.not, err, depth + 1, count);
    if (!inner) throw new BadRequestException('A condition is not valid');
    return { not: inner };
  }
  const fact = typeof raw.fact === 'string' ? raw.fact.trim().slice(0, 80) : '';
  const op =
    typeof raw.op === 'string'
      ? (raw.op.trim() as ConditionOp)
      : ('' as ConditionOp);
  if (
    !fact ||
    !CONDITION_FACTS.some((f) =>
      f.endsWith('.')
        ? fact.startsWith(f) && fact.length > f.length
        : fact === f,
    )
  )
    throw new BadRequestException('Unknown fact in a condition');
  if (!CONDITION_OPS.includes(op))
    throw new BadRequestException('Unknown operator in a condition');
  if (op === 'matches') {
    if (typeof raw.value !== 'string' || raw.value.length > 200)
      throw new BadRequestException('A condition pattern is not valid');
    try {
      new RegExp(raw.value, 'i');
    } catch {
      throw new BadRequestException('A condition pattern is not valid');
    }
  }
  const value = Array.isArray(raw.value) ? raw.value.slice(0, 50) : raw.value;
  return {
    fact,
    op,
    ...(op === 'exists' || op === 'missing' ? {} : { value }),
  };
}

function factValue(fact: string, ctx: FactContext): unknown {
  const after = (p: string) => fact.slice(p.length);
  if (fact === 'industry') return ctx.industry ?? null;
  if (fact === 'plan') return ctx.plan ?? null;
  if (fact === 'subscription') return ctx.subscription ?? null;
  if (fact === 'role') return ctx.role ?? null;
  if (fact === 'language') return ctx.language ?? null;
  if (fact === 'tenant.ageDays') return ctx.tenantAgeDays ?? null;
  if (fact.startsWith('checklist.'))
    return ctx.checklist?.[after('checklist.')] ?? false;
  if (fact.startsWith('step.')) return ctx.steps?.[after('step.')] ?? false;
  if (fact.startsWith('answer.')) return ctx.answers?.[after('answer.')];
  if (fact.startsWith('channel.')) {
    const ch = after('channel.');
    const map: Record<string, string> = {
      whatsapp: 'whatsapp_connected',
      social: 'social_media',
      mcp: 'mcp_connected',
      ai_key: 'ai_key',
    };
    return ctx.checklist?.[map[ch] ?? ch] ?? false;
  }
  return undefined;
}

const low = (v: unknown) =>
  typeof v === 'string' ? v.trim().toLowerCase() : v;
const empty = (v: unknown) =>
  v == null || v === '' || (Array.isArray(v) && !v.length);

function looseEq(a: unknown, b: unknown): boolean {
  if (typeof a === 'boolean' || typeof b === 'boolean')
    return String(a) === String(b);
  if (typeof a === 'number' || typeof b === 'number')
    return Number(a) === Number(b);
  return low(a) === low(b);
}

function contains(hay: unknown, needle: unknown): boolean {
  if (Array.isArray(hay)) return hay.some((h) => looseEq(h, needle));
  if (typeof hay === 'string' && typeof needle === 'string') {
    const h = hay.toLowerCase();
    const n = needle.toLowerCase().trim();
    return !!n && (h.includes(n) || (!!h && n.includes(h)));
  }
  return false;
}

export function evalCondition(
  c: Condition | null | undefined,
  ctx: FactContext,
): boolean {
  if (!c) return true;
  if ('all' in c) return c.all.every((x) => evalCondition(x, ctx));
  if ('any' in c)
    return !c.any.length || c.any.some((x) => evalCondition(x, ctx));
  if ('not' in c) return !evalCondition(c.not, ctx);
  const v = factValue(c.fact, ctx);
  const list = Array.isArray(c.value) ? c.value : [c.value];
  switch (c.op) {
    case 'exists':
      return !empty(v) && v !== false;
    case 'missing':
      return empty(v) || v === false;
    case 'eq':
      return looseEq(v, c.value);
    case 'neq':
      return !looseEq(v, c.value);
    case 'in':
      return Array.isArray(v)
        ? v.some((x) => list.some((y) => looseEq(x, y)))
        : list.some((y) => looseEq(v, y) || contains(v, y));
    case 'nin':
      return !(Array.isArray(v)
        ? v.some((x) => list.some((y) => looseEq(x, y)))
        : list.some((y) => looseEq(v, y) || contains(v, y)));
    case 'contains':
      return list.some((y) => contains(v, y));
    case 'gt':
      return Number(v) > Number(c.value);
    case 'gte':
      return Number(v) >= Number(c.value);
    case 'lt':
      return Number(v) < Number(c.value);
    case 'lte':
      return Number(v) <= Number(c.value);
    case 'matches':
      try {
        return (
          typeof v === 'string' && new RegExp(String(c.value), 'i').test(v)
        );
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/** One readable line per condition (for Veda's prompt and the preview). */
export function describeCondition(c: Condition | null | undefined): string {
  if (!c) return '';
  if ('all' in c)
    return c.all.map(describeCondition).filter(Boolean).join(' and ');
  if ('any' in c)
    return `(${c.any.map(describeCondition).filter(Boolean).join(' or ')})`;
  if ('not' in c) return `not (${describeCondition(c.not)})`;
  const v = c.value === undefined ? '' : ` ${JSON.stringify(c.value)}`;
  return `${c.fact} ${c.op}${v}`;
}

/* ---------- templates ---------- */

export type TemplateContext = {
  answer?: unknown;
  answers?: Record<string, unknown>;
  org?: { name?: string | null; industry?: string | null };
  user?: { name?: string | null };
};

const TPL = /\{\{\s*([a-zA-Z][\w.]*)\s*\}\}/g;

function tplValue(path: string, ctx: TemplateContext): unknown {
  if (path === 'answer') return ctx.answer;
  if (path.startsWith('answers.')) return ctx.answers?.[path.slice(8)];
  if (path === 'org.name') return ctx.org?.name ?? '';
  if (path === 'org.industry') return ctx.org?.industry ?? '';
  if (path === 'user.name') return ctx.user?.name ?? '';
  return '';
}

/** Fills `{{…}}` in strings, deep in objects and lists. A string that is ONE template keeps the value's type. */
export function renderTemplate<T>(
  value: T,
  ctx: TemplateContext,
  depth = 0,
): T {
  if (depth > 8) return value;
  if (typeof value === 'string') {
    const whole = value.match(/^\{\{\s*([a-zA-Z][\w.]*)\s*\}\}$/);
    if (whole) {
      const v = tplValue(whole[1], ctx);
      return (v === undefined ? '' : v) as T;
    }
    return value.replace(TPL, (_, p: string) => {
      const v = tplValue(p, ctx);
      return v == null
        ? ''
        : Array.isArray(v)
          ? v.join(', ')
          : typeof v === 'object'
            ? JSON.stringify(v)
            : toText(v);
    }) as T;
  }
  if (Array.isArray(value))
    return value.map((v) => renderTemplate(v, ctx, depth + 1)) as T;
  if (isObj(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        renderTemplate(v, ctx, depth + 1),
      ]),
    ) as T;
  return value;
}

/** Template paths used anywhere in a value (to check `answers.<qid>` names a real question). */
export function templatePaths(
  value: unknown,
  out = new Set<string>(),
  depth = 0,
): Set<string> {
  if (depth > 8) return out;
  if (typeof value === 'string')
    for (const m of value.matchAll(TPL)) out.add(m[1]);
  else if (Array.isArray(value))
    value.forEach((v) => templatePaths(v, out, depth + 1));
  else if (isObj(value))
    Object.values(value).forEach((v) => templatePaths(v, out, depth + 1));
  return out;
}

export const TEMPLATE_ROOTS = [
  'answer',
  'answers.',
  'org.name',
  'org.industry',
  'user.name',
];

/* ---------- typed answers ---------- */

export const QUESTION_TYPES = [
  'text',
  'long_text',
  'choice',
  'multi_choice',
  'number',
  'yes_no',
  'email',
  'phone',
  'url',
  'timezone',
  'date',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type QuestionRules = {
  min?: number | null;
  max?: number | null;
  maxLength?: number | null;
  pattern?: string | null;
};

export type QuestionShape = {
  type: QuestionType;
  options: string[];
  required: boolean;
  validation: QuestionRules;
};

const isZone = (v: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(v);
  } catch {
    return false;
  }
};

/**
 * An answer checked against its question: `{ ok, value }` with the normalised value (number, list,
 * boolean), or `{ ok:false, error }` with a fixed English message Veda can repeat.
 */
export function validateAnswer(
  q: QuestionShape,
  raw: unknown,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const r = q.validation;
  if (
    raw == null ||
    (typeof raw === 'string' && !raw.trim()) ||
    (Array.isArray(raw) && !raw.length)
  ) {
    return q.required
      ? { ok: false, error: 'This answer is required' }
      : { ok: true, value: null };
  }
  const str = Array.isArray(raw)
    ? raw.map(String).join(', ')
    : typeof raw === 'object'
      ? JSON.stringify(raw)
      : toText(raw).trim();
  const pick = (v: string) =>
    q.options.find((o) => o.toLowerCase() === v.trim().toLowerCase());
  switch (q.type) {
    case 'number': {
      const n = Number(str.replace(/[, ]/g, ''));
      if (!Number.isFinite(n)) return { ok: false, error: 'Give a number' };
      if (r.min != null && n < r.min)
        return { ok: false, error: 'The number is too small' };
      if (r.max != null && n > r.max)
        return { ok: false, error: 'The number is too big' };
      return { ok: true, value: n };
    }
    case 'yes_no': {
      const v = str.toLowerCase();
      if (['yes', 'y', 'true', 'haan', 'ha', 'han', '1'].includes(v))
        return { ok: true, value: true };
      if (['no', 'n', 'false', 'nahi', 'nahin', '0'].includes(v))
        return { ok: true, value: false };
      return { ok: false, error: 'Answer yes or no' };
    }
    case 'choice': {
      if (!q.options.length) return { ok: true, value: str };
      const o = pick(str);
      return o
        ? { ok: true, value: o }
        : { ok: false, error: 'Pick one of the options' };
    }
    case 'multi_choice': {
      const parts = (Array.isArray(raw) ? raw.map(String) : str.split(/[,;|]/))
        .map((s) => s.trim())
        .filter(Boolean);
      const vals = q.options.length ? parts.map(pick) : parts;
      if (vals.some((v) => !v))
        return { ok: false, error: 'Pick from the options' };
      const uniq = [...new Set(vals as string[])];
      if (r.min != null && uniq.length < r.min)
        return { ok: false, error: 'Pick more options' };
      if (r.max != null && uniq.length > r.max)
        return { ok: false, error: 'Pick fewer options' };
      return { ok: true, value: uniq };
    }
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(str)
        ? { ok: true, value: str.toLowerCase() }
        : { ok: false, error: 'Give a valid email' };
    case 'phone': {
      const d = str.replace(/[^\d+]/g, '');
      return /^\+?\d{7,15}$/.test(d)
        ? { ok: true, value: d }
        : { ok: false, error: 'Give a valid phone number' };
    }
    case 'url': {
      const u = /^https?:\/\//i.test(str) ? str : `https://${str}`;
      try {
        const p = new URL(u);
        return p.hostname.includes('.')
          ? { ok: true, value: p.toString() }
          : { ok: false, error: 'Give a valid web address' };
      } catch {
        return { ok: false, error: 'Give a valid web address' };
      }
    }
    case 'timezone':
      return isZone(str)
        ? { ok: true, value: str }
        : { ok: false, error: 'Use a timezone name like Asia/Kolkata' };
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(str) && !Number.isNaN(Date.parse(str))
        ? { ok: true, value: str }
        : { ok: false, error: 'Give a date as YYYY-MM-DD' };
    default: {
      const max = r.maxLength ?? (q.type === 'long_text' ? 2000 : 300);
      if (str.length > max)
        return { ok: false, error: 'The answer is too long' };
      if (r.min != null && str.length < r.min)
        return { ok: false, error: 'The answer is too short' };
      if (r.pattern) {
        try {
          if (!new RegExp(r.pattern, 'i').test(str))
            return {
              ok: false,
              error: 'The answer does not have the right format',
            };
        } catch {
          /* a bad pattern never blocks the owner */
        }
      }
      return { ok: true, value: str };
    }
  }
}

/* ---------- completion checks ---------- */

export const CHECK_OPS = [
  'exists',
  'missing',
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'nonEmpty',
] as const;
export type CheckOp = (typeof CHECK_OPS)[number];

/** Value at a dot path (`items.0.id`, `count`, `items.length`). */
export function atPath(obj: unknown, path: string): unknown {
  if (!path) return obj;
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur == null) return undefined;
    if (part === 'length' && (Array.isArray(cur) || typeof cur === 'string'))
      cur = cur.length;
    else if (Array.isArray(cur) && /^\d+$/.test(part)) cur = cur[Number(part)];
    else if (isObj(cur)) cur = cur[part];
    else return undefined;
  }
  return cur;
}

export function checkPasses(
  result: unknown,
  path: string,
  op: CheckOp,
  value: unknown,
): boolean {
  const v = atPath(result, path);
  switch (op) {
    case 'exists':
      return v !== undefined && v !== null;
    case 'missing':
      return v === undefined || v === null;
    case 'nonEmpty':
      return Array.isArray(v)
        ? v.length > 0
        : typeof v === 'number'
          ? v > 0
          : !empty(v) && v !== false;
    case 'eq':
      return looseEq(v, value);
    case 'neq':
      return !looseEq(v, value);
    case 'contains':
      return contains(v, value);
    case 'gt':
      return Number(v) > Number(value);
    case 'gte':
      return Number(v) >= Number(value);
    case 'lt':
      return Number(v) < Number(value);
    case 'lte':
      return Number(v) <= Number(value);
    default:
      return false;
  }
}

/* ---------- A/B ---------- */

/** Sticky arm for a workspace: the same org always lands in the same arm of one experiment. */
export function pickArm<T extends { key: string; weight: number }>(
  experimentId: string,
  organizationId: string,
  arms: T[],
): T | null {
  const live = arms.filter((a) => a.weight > 0);
  const total = live.reduce((s, a) => s + a.weight, 0);
  if (!total) return null;
  const h =
    createHash('sha256')
      .update(`${experimentId}:${organizationId}`)
      .digest()
      .readUInt32BE(0) % total;
  let acc = 0;
  for (const a of live) {
    acc += a.weight;
    if (h < acc) return a;
  }
  return live[live.length - 1];
}

/* ---------- funnel ---------- */

export type RunSteps = Record<
  string,
  { seenAt?: string | null; doneAt?: string | null; skippedAt?: string | null }
>;

export type FunnelRun = {
  key: string;
  steps: RunSteps;
  startedAt?: string | null;
  completedAt?: string | null;
};

export type FunnelRow = {
  id: string;
  title: string;
  reached: number;
  done: number;
  skipped: number;
  dropped: number;
  dropRate: number;
};

/**
 * Step funnel over workspace runs: reached = saw the step (or anything after it), done / skipped,
 * dropped = reached but neither done nor skipped and nothing later reached.
 */
export function funnel(
  order: { id: string; title: string }[],
  runs: FunnelRun[],
) {
  const idx = new Map(order.map((s, i) => [s.id, i]));
  const furthest = (r: FunnelRun) =>
    Math.max(
      -1,
      ...Object.entries(r.steps)
        .filter(
          ([id, s]) => idx.has(id) && (s.seenAt || s.doneAt || s.skippedAt),
        )
        .map(([id]) => idx.get(id)!),
    );
  const rows: FunnelRow[] = order.map((s, i) => {
    let reached = 0;
    let done = 0;
    let skipped = 0;
    let dropped = 0;
    for (const r of runs) {
      const st = r.steps[s.id] ?? {};
      const far = furthest(r);
      if (!(st.seenAt || st.doneAt || st.skippedAt || far > i)) continue;
      reached++;
      if (st.doneAt) done++;
      else if (st.skippedAt) skipped++;
      else if (far <= i && !r.completedAt) dropped++;
    }
    return {
      id: s.id,
      title: s.title,
      reached,
      done,
      skipped,
      dropped,
      dropRate: reached ? Math.round((dropped / reached) * 1000) / 10 : 0,
    };
  });
  const started = runs.length;
  const completed = runs.filter((r) => r.completedAt).length;
  const hours = runs
    .filter((r) => r.completedAt && r.startedAt)
    .map(
      (r) =>
        (Date.parse(r.completedAt!) - Date.parse(r.startedAt!)) / 3_600_000,
    )
    .filter((h) => Number.isFinite(h) && h >= 0)
    .sort((a, b) => a - b);
  const median = hours.length
    ? Math.round(hours[Math.floor(hours.length / 2)] * 10) / 10
    : null;
  return {
    started,
    completed,
    completionRate: started ? Math.round((completed / started) * 1000) / 10 : 0,
    medianHoursToComplete: median,
    steps: rows,
  };
}
