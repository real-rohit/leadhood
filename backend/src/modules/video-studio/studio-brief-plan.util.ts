/**
 * Morning brief plans (docs/video-studio/scripts-wave.md §1): pure helpers, no DB, no AI.
 *
 * - Plans live in organizations.settings.videoStudio.briefPlans. That is saved JSON, so reading
 *   keeps only plans and keys with valid values (readBriefPlans), and a change is checked key by
 *   key (validateBriefPlanInput) so a key that was not sent never wipes a saved one.
 * - The runner asks briefPlanDueDate whether a plan is due, picks subjects with pickBriefSubjects
 *   (avoiding the member's last 14 days) and alternates modes with briefPlanModeFor.
 */
import {
  STUDIO_ASPECTS,
  STUDIO_BRIEF_LANGUAGES,
  STUDIO_BRIEF_PLAN_MODES,
  STUDIO_BRIEF_TONES,
  type StudioAspect,
  type StudioBriefLanguage,
  type StudioBriefPlan,
  type StudioBriefPlanFocus,
  type StudioBriefPlanMode,
  type StudioBuildPreset,
  type StudioBriefPlanRecipients,
  type StudioBriefTone,
  type StudioDailySource,
  type StudioScriptSource,
} from './studio.types.js';
import {
  zonedDateKey,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';

export const MAX_BRIEF_PLANS = 50;
export const MAX_BRIEF_PLAN_COUNT = 5;
export const MAX_BRIEF_PLAN_NAME = 80;
export const MAX_BRIEF_PLAN_INSTRUCTIONS = 2000;
/** Most ids in one recipients / focus list. */
export const MAX_BRIEF_PLAN_IDS = 200;
/** A member's daily subjects of this many days are not picked again while fresh ones exist. */
export const BRIEF_RECENT_DAYS = 14;
export const BRIEF_NEW_STOCK_DAYS = 30;
export const BRIEF_ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const isBriefUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID.test(v);

const isPlain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();

/** A new plan with every default; the caller sets id, createdBy and the times. */
export function defaultBriefPlan(opts: {
  id: string;
  createdBy: string | null;
  now?: Date;
  targetSeconds?: number;
  aspect?: StudioAspect;
  language?: string;
}): StudioBriefPlan {
  const at = (opts.now ?? new Date()).toISOString();
  const language = STUDIO_BRIEF_LANGUAGES.includes(
    opts.language as StudioBriefLanguage,
  )
    ? (opts.language as StudioBriefLanguage)
    : 'en';
  const seconds = Number(opts.targetSeconds);
  return {
    id: opts.id,
    name: 'My morning brief',
    enabled: true,
    recipients: {
      userIds: opts.createdBy ? [opts.createdBy] : [],
      teamIds: [],
      workGroupIds: [],
    },
    time: '08:00',
    days: [...BRIEF_ALL_DAYS],
    count: 2,
    mode: 'on_camera',
    instructions: '',
    focus: {
      productIds: [],
      categoryIds: [],
      offerIds: [],
      useIdeas: false,
      useNewStock: false,
    },
    tone: null,
    language,
    targetSeconds:
      Number.isInteger(seconds) && seconds >= 15 && seconds <= 120
        ? seconds
        : 45,
    aspect: STUDIO_ASPECTS.includes(opts.aspect as StudioAspect)
      ? (opts.aspect as StudioAspect)
      : '9:16',
    notify: true,
    createdBy: opts.createdBy,
    createdAt: at,
    updatedAt: at,
  };
}

// ---------------------------------------------------------------- field checks

type Check<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Check<T> => ({ ok: true, value });
const bad = <T>(error: string): Check<T> => ({ ok: false, error });

function idList(v: unknown, label: string): Check<string[]> {
  if (!Array.isArray(v)) return bad(`${label} must be a list of ids.`);
  if (v.some((id) => !isBriefUuid(id)))
    return bad(`${label} must hold valid ids (uuid).`);
  const ids = [...new Set(v.map((id) => String(id).toLowerCase()))];
  if (ids.length > MAX_BRIEF_PLAN_IDS)
    return bad(`${label} can hold up to ${MAX_BRIEF_PLAN_IDS} ids.`);
  return ok(ids);
}

/** 'H:mm' / 'HH:mm' → 'HH:mm'. */
export function normalizeBriefTime(v: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(typeof v === 'string' ? v.trim() : '');
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** Unique sorted weekdays 0..6, at least one. */
export function normalizeBriefDays(v: unknown): number[] | null {
  if (!Array.isArray(v) || !v.length) return null;
  if (v.some((d) => typeof d !== 'number' || !Number.isInteger(d))) return null;
  if (v.some((d) => (d as number) < 0 || (d as number) > 6)) return null;
  return [...new Set(v as number[])].sort((a, b) => a - b);
}

function recipientsCheck(
  v: unknown,
  base: StudioBriefPlanRecipients,
): Check<StudioBriefPlanRecipients> {
  if (!isPlain(v)) return bad('recipients must be an object.');
  const out: StudioBriefPlanRecipients = { ...base };
  for (const key of ['userIds', 'teamIds', 'workGroupIds'] as const) {
    if (v[key] === undefined) continue;
    const ids = idList(v[key], `recipients.${key}`);
    if (!ids.ok) return ids;
    out[key] = ids.value;
  }
  const unknown = Object.keys(v).filter(
    (k) => !['userIds', 'teamIds', 'workGroupIds'].includes(k),
  );
  if (unknown.length)
    return bad(`recipients.${unknown[0]} is not a brief plan setting.`);
  return ok(out);
}

function focusCheck(
  v: unknown,
  base: StudioBriefPlanFocus,
): Check<StudioBriefPlanFocus> {
  if (!isPlain(v)) return bad('focus must be an object.');
  const out: StudioBriefPlanFocus = { ...base };
  for (const key of ['productIds', 'categoryIds', 'offerIds'] as const) {
    if (v[key] === undefined) continue;
    const ids = idList(v[key], `focus.${key}`);
    if (!ids.ok) return ids;
    out[key] = ids.value;
  }
  for (const key of ['useIdeas', 'useNewStock'] as const) {
    if (v[key] === undefined) continue;
    if (typeof v[key] !== 'boolean')
      return bad(`focus.${key} must be true or false.`);
    out[key] = v[key];
  }
  const unknown = Object.keys(v).filter(
    (k) =>
      ![
        'productIds',
        'categoryIds',
        'offerIds',
        'useIdeas',
        'useNewStock',
      ].includes(k),
  );
  if (unknown.length)
    return bad(`focus.${unknown[0]} is not a brief plan setting.`);
  return ok(out);
}

/** The keys a person may send (id, createdBy and the times are set by the server). */
const EDITABLE_KEYS = [
  'name',
  'enabled',
  'recipients',
  'time',
  'days',
  'count',
  'mode',
  'instructions',
  'focus',
  'tone',
  'language',
  'targetSeconds',
  'aspect',
  'notify',
] as const;

export interface ValidatedBriefPlan {
  /** Problems in plain English; empty = the plan can be saved. */
  errors: string[];
  /** `base` with the sent keys laid over it (only meaningful without errors). */
  plan: StudioBriefPlan;
  /** The keys that were sent and valid. */
  changed: string[];
}

/**
 * Checks a plan change key by key and lays it over `base` (the saved plan, or defaultBriefPlan
 * for a new one). Unknown keys are refused; id / createdBy / times cannot be sent.
 */
export function validateBriefPlanInput(
  raw: unknown,
  base: StudioBriefPlan,
): ValidatedBriefPlan {
  const plan: StudioBriefPlan = structuredClone(base);
  const errors: string[] = [];
  const changed: string[] = [];
  if (!isPlain(raw)) {
    return { errors: ['Send the plan as an object.'], plan, changed };
  }
  for (const key of Object.keys(raw)) {
    if (raw[key] === undefined) continue;
    if (!(EDITABLE_KEYS as readonly string[]).includes(key)) {
      if (['id', 'createdBy', 'createdAt', 'updatedAt'].includes(key)) continue;
      errors.push(`${key} is not a brief plan setting.`);
    }
  }
  const set = <K extends keyof StudioBriefPlan>(
    key: K,
    check: Check<StudioBriefPlan[K]>,
  ) => {
    if (check.ok) {
      plan[key] = check.value;
      changed.push(key);
    } else errors.push(check.error);
  };
  const v = raw;
  if (v.name !== undefined) {
    const name = typeof v.name === 'string' ? oneLine(v.name) : '';
    set(
      'name',
      !name
        ? bad('name cannot be empty.')
        : name.length > MAX_BRIEF_PLAN_NAME
          ? bad(`name can be up to ${MAX_BRIEF_PLAN_NAME} characters.`)
          : ok(name),
    );
  }
  for (const key of ['enabled', 'notify'] as const) {
    if (v[key] === undefined) continue;
    set(
      key,
      typeof v[key] === 'boolean'
        ? ok(v[key])
        : bad(`${key} must be true or false.`),
    );
  }
  if (v.recipients !== undefined)
    set('recipients', recipientsCheck(v.recipients, plan.recipients));
  if (v.time !== undefined) {
    const time = normalizeBriefTime(v.time);
    set(
      'time',
      time ? ok(time) : bad('time must be HH:mm (24-hour), e.g. 08:00.'),
    );
  }
  if (v.days !== undefined) {
    const days = normalizeBriefDays(v.days);
    set(
      'days',
      days
        ? ok(days)
        : bad(
            'days must be a list with at least one weekday, 0 (Sunday) to 6 (Saturday).',
          ),
    );
  }
  if (v.count !== undefined) {
    const n = v.count;
    set(
      'count',
      typeof n === 'number' &&
        Number.isInteger(n) &&
        n >= 1 &&
        n <= MAX_BRIEF_PLAN_COUNT
        ? ok(n)
        : bad(
            `count must be a whole number from 1 to ${MAX_BRIEF_PLAN_COUNT}.`,
          ),
    );
  }
  if (v.mode !== undefined) {
    set(
      'mode',
      STUDIO_BRIEF_PLAN_MODES.includes(v.mode as StudioBriefPlanMode)
        ? ok(v.mode as StudioBriefPlanMode)
        : bad(`mode must be one of: ${STUDIO_BRIEF_PLAN_MODES.join(', ')}.`),
    );
  }
  if (v.instructions !== undefined) {
    const text =
      v.instructions === null
        ? ''
        : typeof v.instructions === 'string'
          ? v.instructions.trim()
          : null;
    set(
      'instructions',
      text === null
        ? bad('instructions must be text.')
        : text.length > MAX_BRIEF_PLAN_INSTRUCTIONS
          ? bad(
              `instructions can be up to ${MAX_BRIEF_PLAN_INSTRUCTIONS} characters.`,
            )
          : ok(text),
    );
  }
  if (v.focus !== undefined) set('focus', focusCheck(v.focus, plan.focus));
  if (v.tone !== undefined) {
    set(
      'tone',
      v.tone === null || v.tone === ''
        ? ok(null)
        : STUDIO_BRIEF_TONES.includes(v.tone as StudioBriefTone)
          ? ok(v.tone as StudioBriefTone)
          : bad(`tone must be one of: ${STUDIO_BRIEF_TONES.join(', ')}.`),
    );
  }
  if (v.language !== undefined) {
    set(
      'language',
      STUDIO_BRIEF_LANGUAGES.includes(v.language as StudioBriefLanguage)
        ? ok(v.language as StudioBriefLanguage)
        : bad(`language must be one of: ${STUDIO_BRIEF_LANGUAGES.join(', ')}.`),
    );
  }
  if (v.targetSeconds !== undefined) {
    const n = v.targetSeconds;
    set(
      'targetSeconds',
      typeof n === 'number' && Number.isInteger(n) && n >= 15 && n <= 120
        ? ok(n)
        : bad('targetSeconds must be a whole number from 15 to 120.'),
    );
  }
  if (v.aspect !== undefined) {
    set(
      'aspect',
      STUDIO_ASPECTS.includes(v.aspect as StudioAspect)
        ? ok(v.aspect as StudioAspect)
        : bad(`aspect must be one of: ${STUDIO_ASPECTS.join(', ')}.`),
    );
  }
  const r = plan.recipients;
  if (!r.userIds.length && !r.teamIds.length && !r.workGroupIds.length) {
    errors.push('Pick at least one member, team or work group for the plan.');
  }
  return { errors, plan, changed };
}

/**
 * The saved plans, cleaned: a plan with a bad id or bad keys is mended from the defaults key by
 * key, a plan without an id is dropped, and the list holds at most MAX_BRIEF_PLANS.
 */
export function readBriefPlans(raw: unknown): StudioBriefPlan[] {
  if (!Array.isArray(raw)) return [];
  const out: StudioBriefPlan[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlain(item) || !isBriefUuid(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const base = defaultBriefPlan({
      id: item.id,
      createdBy: isBriefUuid(item.createdBy) ? item.createdBy : null,
    });
    base.recipients = { userIds: [], teamIds: [], workGroupIds: [] };
    base.createdAt =
      typeof item.createdAt === 'string' ? item.createdAt : base.createdAt;
    base.updatedAt =
      typeof item.updatedAt === 'string' ? item.updatedAt : base.updatedAt;
    // Key by key: a bad saved value falls back to its default instead of losing the plan.
    const plan = structuredClone(base);
    for (const key of EDITABLE_KEYS) {
      if (item[key] === undefined) continue;
      const one = validateBriefPlanInput({ [key]: item[key] }, plan);
      if (one.changed.includes(key)) plan[key] = one.plan[key] as never;
    }
    out.push(plan);
    if (out.length >= MAX_BRIEF_PLANS) break;
  }
  return out;
}

// ---------------------------------------------------------------- permissions

export interface BriefPlanActor {
  userId: string | null;
  role?: string | null;
}

const ADMIN_ROLES = ['owner', 'admin', 'super_admin'];
export const isBriefPlanAdmin = (role: string | null | undefined) =>
  ADMIN_ROLES.includes(String(role ?? '').toLowerCase());

/** The plan's only recipient is this member (no teams, no work groups). */
export function briefPlanIsOnlyFor(
  plan: Pick<StudioBriefPlan, 'recipients'>,
  userId: string | null | undefined,
): boolean {
  const r = plan.recipients;
  return (
    !!userId &&
    r.teamIds.length === 0 &&
    r.workGroupIds.length === 0 &&
    r.userIds.length === 1 &&
    r.userIds[0] === userId.toLowerCase()
  );
}

/** Owner / admin manage every plan; a member only plans whose only recipient is themself. */
export function canManageBriefPlan(
  plan: Pick<StudioBriefPlan, 'recipients'>,
  actor: BriefPlanActor,
): boolean {
  if (isBriefPlanAdmin(actor.role)) return true;
  return briefPlanIsOnlyFor(plan, actor.userId);
}

// ---------------------------------------------------------------- schedule

/**
 * The org-local day ('YYYY-MM-DD') the plan is due for at `now`, or null: the plan is on, today
 * is one of its days and the local time has reached its time.
 */
export function briefPlanDueDate(
  plan: Pick<StudioBriefPlan, 'enabled' | 'days' | 'time'>,
  now: Date,
  tz: string,
): string | null {
  if (!plan.enabled) return null;
  const p = zonedParts(now, tz);
  if (!plan.days.includes(p.weekday)) return null;
  const time = normalizeBriefTime(plan.time);
  if (!time) return null;
  const [h, m] = time.split(':').map(Number);
  if (now < zonedWallToUtc(p.year, p.month, p.day, h, m, tz)) return null;
  return zonedDateKey(now, tz);
}

/** The next time the plan runs (within 8 days), for the plan screen; null when it is off. */
export function briefPlanNextRunAt(
  plan: Pick<StudioBriefPlan, 'enabled' | 'days' | 'time'>,
  now: Date,
  tz: string,
): Date | null {
  const time = normalizeBriefTime(plan.time);
  if (!plan.enabled || !plan.days.length || !time) return null;
  const [h, m] = time.split(':').map(Number);
  for (let i = 0; i < 8; i++) {
    const day = zonedParts(new Date(now.getTime() + i * 86_400_000), tz);
    if (!plan.days.includes(day.weekday)) continue;
    const slot = zonedWallToUtc(day.year, day.month, day.day, h, m, tz);
    if (slot > now) return slot;
  }
  return null;
}

/**
 * The preset of the `index`-th draft of a run (`mixed` alternates on_camera / faceless;
 * `pure_ai` makes Pure AI drafts). Faceless falls back to on camera when faceless is off.
 */
export function briefPlanModeFor(
  mode: StudioBriefPlanMode,
  index: number,
  facelessEnabled: boolean,
): Exclude<StudioBuildPreset, 'custom'> {
  const m: Exclude<StudioBuildPreset, 'custom'> =
    mode === 'mixed' ? (index % 2 === 0 ? 'on_camera' : 'faceless') : mode;
  return m === 'faceless' && !facelessEnabled ? 'on_camera' : m;
}

/** `source.daily` of a saved project, when it is a valid morning brief draft. */
export function dailySourceOf(source: unknown): StudioDailySource | null {
  const d = isPlain(source) ? source.daily : null;
  if (!isPlain(d) || !isBriefUuid(d.planId)) return null;
  if (typeof d.date !== 'string' || !DATE_KEY.test(d.date)) return null;
  return { planId: d.planId.toLowerCase(), date: d.date };
}

// ---------------------------------------------------------------- subjects

export type BriefSubjectKind = 'product' | 'offer' | 'idea' | 'general';

/** One thing a morning script can be about. */
export interface BriefSubject {
  /** Stable rotation key: "product:<id>", "offer:<id>", "idea:<title>", "general:<n>". */
  key: string;
  kind: BriefSubjectKind;
  title: string;
  productId?: string;
  offerId?: string;
  postIdeaId?: string;
}

export const briefSubjectKey = (kind: BriefSubjectKind, id: string) =>
  `${kind}:${kind === 'idea' ? oneLine(id).toLowerCase().slice(0, 120) : id}`;

/**
 * `count` different subjects. Kinds take turns (products, offers, ideas), starting at a kind that
 * moves with `seed` (the day), so one kind does not take every morning. A subject used in the
 * member's last 14 days (`recent`, newest first) is picked only when no fresh one is left, the
 * least recent first. Nothing to pick = general subjects that follow the plan's instructions.
 */
export function pickBriefSubjects(
  candidates: BriefSubject[],
  recent: string[],
  count: number,
  seed = 0,
): BriefSubject[] {
  const want = Math.max(0, Math.min(MAX_BRIEF_PLAN_COUNT, Math.trunc(count)));
  const unique = new Map<string, BriefSubject>();
  for (const c of candidates) if (!unique.has(c.key)) unique.set(c.key, c);
  const recentSet = new Set(recent);
  const kinds: BriefSubjectKind[] = ['product', 'offer', 'idea'];
  const groups = kinds
    .map((k) =>
      [...unique.values()].filter((c) => c.kind === k && !recentSet.has(c.key)),
    )
    .filter((g) => g.length);
  const picked: BriefSubject[] = [];
  if (groups.length) {
    const start =
      ((Math.trunc(seed) % groups.length) + groups.length) % groups.length;
    const pos = groups.map(() => 0);
    for (let turn = 0; picked.length < want; turn++) {
      const g = (start + turn) % groups.length;
      if (pos.every((p, i) => p >= groups[i].length)) break;
      if (pos[g] < groups[g].length) picked.push(groups[g][pos[g]++]);
    }
  }
  // Reuse: least recently used first.
  for (const key of [...recent].reverse()) {
    if (picked.length >= want) break;
    const c = unique.get(key);
    if (c && !picked.includes(c)) picked.push(c);
  }
  for (let n = 1; picked.length < want; n++) {
    picked.push({ key: `general:${n}`, kind: 'general', title: '' });
  }
  return picked;
}

/** A day number for the rotation seed ('2026-11-11' → days since 1970). */
export function briefDaySeed(date: string): number {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(t) ? Math.floor(t / 86_400_000) : 0;
}

/** What the script of one subject is written from, with the plan's rules. */
export function briefSubjectSource(
  subject: BriefSubject,
  plan: Pick<StudioBriefPlan, 'id' | 'instructions' | 'tone' | 'targetSeconds'>,
  date: string,
): StudioScriptSource {
  const source: StudioScriptSource = {
    productIds: subject.productId ? [subject.productId] : [],
    offerId: subject.offerId ?? null,
    postIdeaId: subject.postIdeaId ?? null,
    topic: subject.kind === 'general' ? null : subject.title || null,
    brief:
      subject.kind === 'general'
        ? plan.instructions ||
          'A short, useful video for our customers today about what we do best.'
        : null,
    targetSeconds: plan.targetSeconds,
    instructions: plan.instructions || null,
    daily: { planId: plan.id, date },
    subject: subject.key,
  };
  if (plan.tone) source.tone = plan.tone;
  return source;
}
