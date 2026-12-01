import { BadRequestException } from '@nestjs/common';
/**
 * Configurable onboarding flow (Super Admin): the guided setup Veda runs with a new business, and
 * the onboarding UI pieces (welcome screens, checklist, Desktop tour). Pure: the flow shape
 * (schemaVersion 2; v1 flows still read), its strict parse, the platform store (default + variants
 * by workspace / industry / plan + A/B experiments, each slot with a draft, a published flow and
 * history), the resolver, the step plan for one workspace and the prompt renderer.
 * Design: side-session note onboarding-flow.md. Guard rails that stay in code: the Options-chip
 * line, "never claim a save without a tool result", the finish procedure, which tools skip Confirm.
 */
import {
  CHECK_OPS,
  QUESTION_TYPES,
  describeCondition,
  evalCondition,
  parseCondition,
  pickArm,
  type CheckOp,
  type Condition,
  type FactContext,
  type QuestionRules,
  type QuestionType,
} from './onboarding-flow.logic.js';

export const ONBOARDING_FLOW_KEY = 'onboardingFlow';
export const FLOW_SCHEMA_VERSION = 2;
export const FLOW_EXPORT_FORMAT = 'ventaiq.onboarding-flow';

/** Setup checklist step ids (OnboardingService.getStatus) a flow step can map to. */
export const CHECKLIST_STEP_IDS = [
  'mcp_connected',
  'company_profile',
  'whatsapp_connected',
  'ai_key',
  'business_identity',
  'invite_team',
  'products',
  'pipeline',
  'ai_salesperson',
  'followups',
  'escalations',
  'ai_training',
  'lead_sources',
  'import_leads',
  'operations',
  'social_media',
] as const;

export const UI_LANGUAGES = [
  'english',
  'hindi',
  'hinglish',
  'russian',
  'chinese',
  'vietnamese',
  'arabic',
  'turkish',
  'spanish',
  'portuguese',
  'french',
  'indonesian',
] as const;

export const FLOW_LIMITS = {
  steps: 20,
  questions: 8,
  options: 12,
  actions: 8,
  tools: 20,
  settings: 10,
  industries: 20,
  plans: 10,
  roles: 6,
  organizations: 500,
  variants: 30,
  experiments: 10,
  arms: 4,
  history: 25,
  screens: 6,
  tour: 15,
  title: 80,
  goal: 400,
  instructions: 1500,
  question: 300,
  help: 300,
  option: 60,
  tone: 800,
  intro: 600,
  greeting: 400,
  label: 80,
  note: 200,
  variantName: 60,
  uiText: 600,
  args: 4000,
} as const;

/** UI text: plain English, or one text per language (english required). */
export type LocalText =
  string | Partial<Record<(typeof UI_LANGUAGES)[number], string>>;

export type FlowQuestion = {
  id: string;
  text: string;
  help: string;
  type: QuestionType;
  options: string[];
  required: boolean;
  when: Condition | null;
  validation: QuestionRules;
  /** What the answer writes: an MCP tool with templated args ({{answer}}, {{answers.x}}, {{org.name}}). */
  writes: { tool: string; args: Record<string, unknown> } | null;
};

export type FlowAction = {
  id: string;
  label: string;
  tool: string;
  args: Record<string, unknown>;
  when: Condition | null;
  /** step_complete: run by complete_onboarding_step; answer:<qid>: after that answer; manual: Veda may call it. */
  on: string;
};

export type FlowCheck = {
  tool: string;
  args: Record<string, unknown>;
  path: string;
  op: CheckOp;
  value?: unknown;
};

export type FlowCompletion = {
  answers: string[];
  check: FlowCheck | null;
  mode: 'all' | 'any';
};

export type FlowSkip = {
  whenDone: boolean;
  industries: string[];
  onlyIndustries: string[];
  whenOwnerSays: boolean;
};

export type FlowStep = {
  id: string;
  title: string;
  goal: string;
  questions: FlowQuestion[];
  /** Veda's prompt for this step: tools, arguments, what to wait for. */
  instructions: string;
  /** Tone for this step (empty = the flow tone). */
  tone: string;
  required: boolean;
  enabled: boolean;
  /** Branching: the step is part of the flow only when this holds. */
  when: Condition | null;
  /** Setup checklist steps this step completes (done detection + status). */
  statusSteps: string[];
  completion: FlowCompletion;
  skip: FlowSkip;
  actions: FlowAction[];
  tools: string[];
  settings: string[];
};

export type FlowScreen = {
  id: string;
  title: LocalText;
  body: LocalText;
  imageUrl: string;
  cta: LocalText;
  roles: string[];
  when: Condition | null;
};
export type FlowTourStep = {
  id: string;
  target: string;
  title: LocalText;
  body: LocalText;
  roles: string[];
  when: Condition | null;
};
export type FlowUi = {
  welcome: FlowScreen[];
  checklist: {
    title: LocalText;
    subtitle: LocalText;
    hidden: string[];
    order: string[];
  };
  tour: FlowTourStep[];
};

export type OnboardingFlow = {
  schemaVersion: number;
  intro: string;
  tone: string;
  greeting: string;
  /** The step whose completion counts as onboarding success (analytics goal); empty = all required. */
  goalStepId: string;
  steps: FlowStep[];
  ui: FlowUi;
};

export type FlowVersion = {
  version: number;
  flow: OnboardingFlow;
  publishedAt: string;
  publishedBy: string | null;
  note: string;
};

export type FlowSlot = {
  draft: OnboardingFlow | null;
  draftUpdatedAt: string | null;
  draftUpdatedBy: string | null;
  published: OnboardingFlow | null;
  version: number;
  publishedAt: string | null;
  publishedBy: string | null;
  history: FlowVersion[];
};

export type FlowVariant = FlowSlot & {
  id: string;
  name: string;
  industries: string[];
  plans: string[];
  organizationIds: string[];
};

export type FlowExperimentArm = {
  key: string;
  variantId: string | null;
  weight: number;
};
export type FlowExperiment = {
  id: string;
  name: string;
  active: boolean;
  slot: string | null;
  arms: FlowExperimentArm[];
  startedAt: string | null;
};

export type FlowStore = {
  default: FlowSlot;
  variants: FlowVariant[];
  experiments: FlowExperiment[];
};

export type FlowSource =
  | { kind: 'builtin' }
  | { kind: 'default'; version: number; experimentId?: string; arm?: string }
  | {
      kind: 'variant';
      variantId: string;
      name: string;
      version: number;
      match: 'organization' | 'industry' | 'plan' | 'experiment';
      experimentId?: string;
      arm?: string;
    };

/** A flow a Super Admin must fix (HTTP 400; fixed English text so web and app translate it). */
export class FlowError extends BadRequestException {}

/** What a tool name means for a flow (from the MCP catalog). Missing → any name with the right shape. */
export type ToolCatalog = {
  has(name: string): boolean;
  readOnly?(name: string): boolean;
  destructive?(name: string): boolean;
};

/* ---------- parse ---------- */

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const list = (v: unknown, maxItems: number, maxLen: number): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = text(x, maxLen);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
};
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v)
    ? v
    : typeof v === 'string' && v.trim() && Number.isFinite(Number(v))
      ? Number(v)
      : null;

const STEP_ID = /^[a-z][a-z0-9_]{1,39}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{1,79}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (m: string) => new FlowError(m);

export function slugStepId(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return /^[a-z]/.test(s) ? s : `step_${s}`.slice(0, 40);
}

function localText(v: unknown, max: number): LocalText {
  if (typeof v === 'string') return v.trim().slice(0, max);
  if (!isObj(v)) return '';
  const out: Partial<Record<(typeof UI_LANGUAGES)[number], string>> = {};
  for (const l of UI_LANGUAGES) {
    const s = text(v[l], max);
    if (s) out[l] = s;
  }
  return out.english ? (Object.keys(out).length === 1 ? out.english : out) : '';
}

/** Tool args: a JSON object, size-capped. */
function args(v: unknown): Record<string, unknown> {
  if (v == null) return {};
  if (!isObj(v))
    throw new BadRequestException('Tool arguments must be an object');
  if (JSON.stringify(v).length > FLOW_LIMITS.args)
    throw new BadRequestException('Tool arguments are too long');
  return JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
}

function toolName(v: unknown, tools?: ToolCatalog): string {
  const t = text(v, 80);
  if (!TOOL_NAME.test(t) || (tools && !tools.has(t)))
    throw new BadRequestException('Unknown tool in a step');
  return t;
}

function safeTool(v: unknown, tools?: ToolCatalog): string {
  const t = toolName(v, tools);
  if (tools?.destructive?.(t))
    throw new BadRequestException(
      'This tool cannot run on its own in onboarding (it deletes, spends or always asks)',
    );
  return t;
}

function parseQuestion(
  q: unknown,
  i: number,
  ids: Set<string>,
  tools?: ToolCatalog,
): FlowQuestion | null {
  const o = isObj(q) ? q : typeof q === 'string' ? { text: q } : null;
  if (!o) return null;
  const qt = text(o.text, FLOW_LIMITS.question);
  if (!qt) return null;
  let id = text(o.id, 40) || `q${i + 1}`;
  if (!STEP_ID.test(id))
    throw new BadRequestException(
      'Question ids use lowercase letters, digits and _ only',
    );
  while (ids.has(id)) id = `${id}_${i + 1}`.slice(0, 40);
  ids.add(id);
  const options = list(o.options, FLOW_LIMITS.options, FLOW_LIMITS.option);
  const type = (QUESTION_TYPES as readonly string[]).includes(String(o.type))
    ? (o.type as QuestionType)
    : options.length
      ? 'choice'
      : 'text';
  const v = isObj(o.validation) ? o.validation : {};
  const pattern = text(v.pattern, 200) || null;
  if (pattern)
    try {
      new RegExp(pattern);
    } catch {
      throw new BadRequestException('A question pattern is not valid');
    }
  const w = isObj(o.writes) ? o.writes : null;
  return {
    id,
    text: qt,
    help: text(o.help, FLOW_LIMITS.help),
    type,
    options,
    required: o.required === true,
    when: parseCondition(o.when, err),
    validation: {
      min: num(v.min),
      max: num(v.max),
      maxLength: num(v.maxLength),
      pattern,
    },
    writes:
      w && text(w.tool, 80)
        ? { tool: safeTool(w.tool, tools), args: args(w.args) }
        : null,
  };
}

function parseStep(
  s: unknown,
  seen: Set<string>,
  tools?: ToolCatalog,
): FlowStep {
  if (!isObj(s)) throw new BadRequestException('Every step must be an object');
  const title = text(s.title, FLOW_LIMITS.title);
  if (!title) throw new BadRequestException('Every step needs a title');
  const id = text(s.id, 40) || slugStepId(title);
  if (!STEP_ID.test(id))
    throw new BadRequestException(
      'Step ids use lowercase letters, digits and _ only',
    );
  if (seen.has(id)) throw new BadRequestException('Two steps have the same id');
  seen.add(id);
  const checklist = new Set<string>(CHECKLIST_STEP_IDS);
  const statusSteps = list(
    s.statusSteps ?? (isObj(s.completion) ? s.completion.checklist : undefined),
    CHECKLIST_STEP_IDS.length,
    40,
  );
  if (statusSteps.some((x) => !checklist.has(x)))
    throw new BadRequestException('Unknown checklist step in statusSteps');
  const qids = new Set<string>();
  const questions = (Array.isArray(s.questions) ? s.questions : [])
    .slice(0, FLOW_LIMITS.questions)
    .map((q, i) => parseQuestion(q, i, qids, tools))
    .filter((q): q is FlowQuestion => !!q);
  const aids = new Set<string>();
  const actions = (Array.isArray(s.actions) ? s.actions : [])
    .slice(0, FLOW_LIMITS.actions)
    .map((a, i): FlowAction => {
      if (!isObj(a))
        throw new BadRequestException('Every action must be an object');
      const tool = toolName(a.tool, tools);
      let aid = text(a.id, 40) || `a${i + 1}`;
      if (!STEP_ID.test(aid) || aids.has(aid)) aid = `a${i + 1}`;
      aids.add(aid);
      const on = text(a.on, 60) || 'step_complete';
      if (!(
        on === 'step_complete' ||
        on === 'manual' ||
        (on.startsWith('answer:') && qids.has(on.slice(7)))
      ))
        throw new BadRequestException('An action has an unknown trigger');
      // Manual actions are proposed by Veda and keep the normal Confirm; the others run on their own.
      if (on !== 'manual' && tools?.destructive?.(tool))
        throw new BadRequestException(
          'This tool cannot run on its own in onboarding (it deletes, spends or always asks)',
        );
      return {
        id: aid,
        label: text(a.label, FLOW_LIMITS.label) || tool,
        tool,
        args: args(a.args),
        when: parseCondition(a.when, err),
        on,
      };
    });
  const c = isObj(s.completion) ? s.completion : {};
  const ck = isObj(c.check) ? c.check : null;
  let check: FlowCheck | null = null;
  if (ck && text(ck.tool, 80)) {
    const tool = toolName(ck.tool, tools);
    if (tools?.readOnly && !tools.readOnly(tool))
      throw new BadRequestException(
        'A completion check must use a read-only tool',
      );
    const op = (CHECK_OPS as readonly string[]).includes(String(ck.op))
      ? (ck.op as CheckOp)
      : 'nonEmpty';
    check = {
      tool,
      args: args(ck.args),
      path: text(ck.path, 120),
      op,
      ...(ck.value !== undefined ? { value: ck.value } : {}),
    };
  }
  const answers = list(c.answers, FLOW_LIMITS.questions, 40).filter((a) =>
    qids.has(a),
  );
  const tl = list(s.tools, FLOW_LIMITS.tools, 80);
  for (const t of tl) toolName(t, tools);
  const sk = isObj(s.skip) ? s.skip : {};
  return {
    id,
    title,
    goal: text(s.goal, FLOW_LIMITS.goal),
    questions,
    instructions: text(s.instructions, FLOW_LIMITS.instructions),
    tone: text(s.tone, FLOW_LIMITS.tone),
    required: s.required === true,
    enabled: s.enabled !== false,
    when: parseCondition(s.when, err),
    statusSteps,
    completion: { answers, check, mode: c.mode === 'any' ? 'any' : 'all' },
    skip: {
      whenDone: sk.whenDone !== false,
      industries: list(
        sk.industries,
        FLOW_LIMITS.industries,
        FLOW_LIMITS.label,
      ),
      onlyIndustries: list(
        sk.onlyIndustries,
        FLOW_LIMITS.industries,
        FLOW_LIMITS.label,
      ),
      whenOwnerSays: sk.whenOwnerSays !== false,
    },
    actions,
    tools: tl,
    settings: list(s.settings, FLOW_LIMITS.settings, FLOW_LIMITS.label),
  };
}

function parseUi(raw: unknown): FlowUi {
  const u = isObj(raw) ? raw : {};
  const ids = (prefix: string) => {
    const seen = new Set<string>();
    return (v: unknown, i: number) => {
      let id = text(v, 40);
      if (!STEP_ID.test(id) || seen.has(id)) id = `${prefix}${i + 1}`;
      seen.add(id);
      return id;
    };
  };
  const sid = ids('screen_');
  const welcome = (Array.isArray(u.welcome) ? u.welcome : [])
    .slice(0, FLOW_LIMITS.screens)
    .filter(isObj)
    .map((s, i): FlowScreen => {
      const img = text(s.imageUrl, 500);
      if (img && !/^https:\/\//i.test(img) && !img.startsWith('/'))
        throw new BadRequestException(
          'Image links must start with https:// or /',
        );
      return {
        id: sid(s.id, i),
        title: localText(s.title, FLOW_LIMITS.title),
        body: localText(s.body, FLOW_LIMITS.uiText),
        imageUrl: img,
        cta: localText(s.cta, 40),
        roles: list(s.roles, FLOW_LIMITS.roles, 20),
        when: parseCondition(s.when, err),
      };
    })
    .filter((s) => s.title);
  const tid = ids('tour_');
  const tour = (Array.isArray(u.tour) ? u.tour : [])
    .slice(0, FLOW_LIMITS.tour)
    .filter(isObj)
    .map((s, i): FlowTourStep => ({
      id: tid(s.id, i),
      target: text(s.target, 200),
      title: localText(s.title, FLOW_LIMITS.title),
      body: localText(s.body, FLOW_LIMITS.uiText),
      roles: list(s.roles, FLOW_LIMITS.roles, 20),
      when: parseCondition(s.when, err),
    }))
    .filter((s) => s.title);
  const c = isObj(u.checklist) ? u.checklist : {};
  const checklist = new Set<string>(CHECKLIST_STEP_IDS);
  return {
    welcome,
    checklist: {
      title: localText(c.title, FLOW_LIMITS.title),
      subtitle: localText(c.subtitle, FLOW_LIMITS.uiText),
      hidden: list(c.hidden, CHECKLIST_STEP_IDS.length, 40).filter((x) =>
        checklist.has(x),
      ),
      order: list(c.order, CHECKLIST_STEP_IDS.length, 40).filter((x) =>
        checklist.has(x),
      ),
    },
    tour,
  };
}

export const emptyUi = (): FlowUi => ({
  welcome: [],
  checklist: { title: '', subtitle: '', hidden: [], order: [] },
  tour: [],
});

/**
 * Strict read of a flow (API, MCP, import, store). Throws FlowError (English, fixed text) on a flow
 * a Super Admin must fix. Over-long text is cut, not refused. v1 flows (questions as strings or
 * {text, options}) are read as v2.
 */
export function parseFlow(raw: unknown, tools?: ToolCatalog): OnboardingFlow {
  if (!isObj(raw))
    throw new BadRequestException('The flow must be an object with steps');
  const stepsRaw = Array.isArray(raw.steps) ? raw.steps : [];
  if (!stepsRaw.length)
    throw new BadRequestException('The flow needs at least one step');
  if (stepsRaw.length > FLOW_LIMITS.steps)
    throw new BadRequestException('A flow can have at most 20 steps');
  const seen = new Set<string>();
  const steps = stepsRaw.map((s) => parseStep(s, seen, tools));
  if (!steps.some((s) => s.enabled))
    throw new BadRequestException('At least one step must be on');
  const intro = text(raw.intro, FLOW_LIMITS.intro);
  if (!intro) throw new BadRequestException('The intro cannot be empty');
  const goal = text(raw.goalStepId, 40);
  return {
    schemaVersion: FLOW_SCHEMA_VERSION,
    intro,
    tone: text(raw.tone, FLOW_LIMITS.tone),
    greeting: text(raw.greeting, FLOW_LIMITS.greeting),
    goalStepId: goal && seen.has(goal) ? goal : '',
    steps,
    ui: parseUi(raw.ui),
  };
}

function storedFlow(raw: unknown): OnboardingFlow | null {
  if (raw == null) return null;
  try {
    return parseFlow(raw);
  } catch {
    return null;
  }
}

const iso = (v: unknown): string | null =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;

function parseSlot(raw: unknown): FlowSlot {
  const r = isObj(raw) ? raw : {};
  const history = (Array.isArray(r.history) ? r.history : [])
    .map((h): FlowVersion | null => {
      if (!isObj(h)) return null;
      const flow = storedFlow(h.flow);
      const version = Number(h.version);
      if (!flow || !Number.isInteger(version) || version < 1) return null;
      return {
        version,
        flow,
        publishedAt: iso(h.publishedAt) ?? new Date(0).toISOString(),
        publishedBy: typeof h.publishedBy === 'string' ? h.publishedBy : null,
        note: text(h.note, FLOW_LIMITS.note),
      };
    })
    .filter((h): h is FlowVersion => !!h)
    .sort((a, b) => b.version - a.version)
    .slice(0, FLOW_LIMITS.history);
  const published = storedFlow(r.published);
  const version = Number.isInteger(Number(r.version))
    ? Math.max(0, Number(r.version))
    : 0;
  return {
    draft: storedFlow(r.draft),
    draftUpdatedAt: iso(r.draftUpdatedAt),
    draftUpdatedBy:
      typeof r.draftUpdatedBy === 'string' ? r.draftUpdatedBy : null,
    published,
    version: published ? Math.max(version, history[0]?.version ?? 0) : 0,
    publishedAt: published ? iso(r.publishedAt) : null,
    publishedBy:
      published && typeof r.publishedBy === 'string' ? r.publishedBy : null,
    history,
  };
}

export const emptySlot = (): FlowSlot => ({
  draft: null,
  draftUpdatedAt: null,
  draftUpdatedBy: null,
  published: null,
  version: 0,
  publishedAt: null,
  publishedBy: null,
  history: [],
});

export function parseVariantMeta(
  raw: unknown,
): Pick<FlowVariant, 'name' | 'industries' | 'plans' | 'organizationIds'> {
  const r = isObj(raw) ? raw : {};
  return {
    name: text(r.name, FLOW_LIMITS.variantName),
    industries: list(r.industries, FLOW_LIMITS.industries, FLOW_LIMITS.label),
    plans: list(r.plans, FLOW_LIMITS.plans, 40).map((p) => p.toLowerCase()),
    organizationIds: list(
      r.organizationIds,
      FLOW_LIMITS.organizations,
      36,
    ).filter((id) => UUID.test(id)),
  };
}

export function parseExperiment(
  raw: unknown,
  variantIds: ReadonlySet<string>,
): FlowExperiment {
  const r = isObj(raw) ? raw : {};
  const name = text(r.name, FLOW_LIMITS.variantName);
  if (!name) throw new BadRequestException('The A/B test needs a name');
  const slot = text(r.slot, 40) || null;
  if (slot && !variantIds.has(slot))
    throw new BadRequestException('Flow variant not found');
  const keys = new Set<string>();
  const arms = (Array.isArray(r.arms) ? r.arms : [])
    .slice(0, FLOW_LIMITS.arms)
    .filter(isObj)
    .map((a, i): FlowExperimentArm => {
      let key = text(a.key, 20) || String.fromCharCode(65 + i);
      if (keys.has(key)) key = `${key}${i + 1}`;
      keys.add(key);
      const vid = text(a.variantId, 40) || null;
      if (vid && !variantIds.has(vid))
        throw new BadRequestException('Flow variant not found');
      const w = Number(a.weight);
      return {
        key,
        variantId: vid,
        weight: Number.isFinite(w)
          ? Math.max(0, Math.min(100, Math.round(w)))
          : 50,
      };
    });
  if (arms.length < 2)
    throw new BadRequestException('An A/B test needs at least two arms');
  if (!arms.some((a) => a.weight > 0))
    throw new BadRequestException('An A/B test needs a weight above 0');
  return {
    id: text(r.id, 40),
    name,
    active: r.active !== false,
    slot,
    arms,
    startedAt: iso(r.startedAt),
  };
}

export function parseStore(raw: unknown): FlowStore {
  const r = isObj(raw) ? raw : {};
  const ids = new Set<string>();
  const variants = (Array.isArray(r.variants) ? r.variants : [])
    .map((v): FlowVariant | null => {
      if (!isObj(v)) return null;
      const id = text(v.id, 40);
      if (!/^v_[a-z0-9]{4,32}$/.test(id) || ids.has(id)) return null;
      ids.add(id);
      const meta = parseVariantMeta(v);
      return { ...parseSlot(v), id, ...meta, name: meta.name || id };
    })
    .filter((v): v is FlowVariant => !!v)
    .slice(0, FLOW_LIMITS.variants);
  const experiments = (Array.isArray(r.experiments) ? r.experiments : [])
    .map((e) => {
      try {
        const x = parseExperiment(e, ids);
        return /^x_[a-z0-9]{4,32}$/.test(x.id) ? x : null;
      } catch {
        return null;
      }
    })
    .filter((x): x is FlowExperiment => !!x)
    .slice(0, FLOW_LIMITS.experiments);
  return { default: parseSlot(r.default), variants, experiments };
}

/* ---------- edits (pure: store in, store out) ---------- */

export function slotOf(store: FlowStore, variantId?: string | null): FlowSlot {
  if (!variantId) return store.default;
  const v = store.variants.find((x) => x.id === variantId);
  if (!v) throw new BadRequestException('Flow variant not found');
  return v;
}

function withSlot(
  store: FlowStore,
  variantId: string | null | undefined,
  slot: FlowSlot,
): FlowStore {
  if (!variantId) return { ...store, default: slot };
  return {
    ...store,
    variants: store.variants.map((v) =>
      v.id === variantId ? { ...v, ...slot } : v,
    ),
  };
}

export function saveDraft(
  store: FlowStore,
  variantId: string | null | undefined,
  flow: OnboardingFlow,
  by: string,
  now: Date,
): FlowStore {
  const slot = slotOf(store, variantId);
  return withSlot(store, variantId, {
    ...slot,
    draft: flow,
    draftUpdatedAt: now.toISOString(),
    draftUpdatedBy: by,
  });
}

export function discardDraft(
  store: FlowStore,
  variantId: string | null | undefined,
): FlowStore {
  const slot = slotOf(store, variantId);
  return withSlot(store, variantId, {
    ...slot,
    draft: null,
    draftUpdatedAt: null,
    draftUpdatedBy: null,
  });
}

export function publish(
  store: FlowStore,
  variantId: string | null | undefined,
  by: string,
  now: Date,
  note = '',
  flow?: OnboardingFlow,
): FlowStore {
  const slot = slotOf(store, variantId);
  const next = flow ?? slot.draft;
  if (!next) throw new BadRequestException('There is no draft to publish');
  const version = Math.max(slot.version, slot.history[0]?.version ?? 0) + 1;
  const at = now.toISOString();
  return withSlot(store, variantId, {
    ...slot,
    draft: null,
    draftUpdatedAt: null,
    draftUpdatedBy: null,
    published: next,
    version,
    publishedAt: at,
    publishedBy: by,
    history: [
      {
        version,
        flow: next,
        publishedAt: at,
        publishedBy: by,
        note: note.trim().slice(0, FLOW_LIMITS.note),
      },
      ...slot.history,
    ].slice(0, FLOW_LIMITS.history),
  });
}

export function restore(
  store: FlowStore,
  variantId: string | null | undefined,
  version: number,
  by: string,
  now: Date,
  publishNow = false,
): FlowStore {
  const slot = slotOf(store, variantId);
  const old = slot.history.find((h) => h.version === version);
  if (!old) throw new BadRequestException('Version not found');
  if (publishNow)
    return publish(
      store,
      variantId,
      by,
      now,
      `Restored version ${version}`,
      old.flow,
    );
  return saveDraft(store, variantId, old.flow, by, now);
}

export function upsertVariant(
  store: FlowStore,
  input: {
    id?: string | null;
    name?: unknown;
    industries?: unknown;
    plans?: unknown;
    organizationIds?: unknown;
  },
  seed: OnboardingFlow,
  by: string,
  now: Date,
  newId: () => string,
): { store: FlowStore; id: string } {
  if (input.id) {
    const cur = store.variants.find((v) => v.id === input.id);
    if (!cur) throw new BadRequestException('Flow variant not found');
    const meta = parseVariantMeta({
      name: input.name ?? cur.name,
      industries: input.industries ?? cur.industries,
      plans: input.plans ?? cur.plans,
      organizationIds: input.organizationIds ?? cur.organizationIds,
    });
    if (!meta.name) throw new BadRequestException('The variant needs a name');
    return {
      store: {
        ...store,
        variants: store.variants.map((v) =>
          v.id === cur.id ? { ...v, ...meta } : v,
        ),
      },
      id: cur.id,
    };
  }
  if (store.variants.length >= FLOW_LIMITS.variants)
    throw new BadRequestException('At most 30 flow variants');
  const meta = parseVariantMeta(input);
  if (!meta.name) throw new BadRequestException('The variant needs a name');
  const id = newId();
  const variant: FlowVariant = {
    ...emptySlot(),
    draft: seed,
    draftUpdatedAt: now.toISOString(),
    draftUpdatedBy: by,
    id,
    ...meta,
  };
  return { store: { ...store, variants: [...store.variants, variant] }, id };
}

export function removeVariant(store: FlowStore, id: string): FlowStore {
  if (!store.variants.some((v) => v.id === id))
    throw new BadRequestException('Flow variant not found');
  if (
    store.experiments.some(
      (x) => x.slot === id || x.arms.some((a) => a.variantId === id),
    )
  )
    throw new BadRequestException(
      'An A/B test uses this variant; delete the test first',
    );
  return { ...store, variants: store.variants.filter((v) => v.id !== id) };
}

export function upsertExperiment(
  store: FlowStore,
  raw: unknown,
  now: Date,
  newId: () => string,
): { store: FlowStore; id: string } {
  const x = parseExperiment(raw, new Set(store.variants.map((v) => v.id)));
  const cur = x.id ? store.experiments.find((e) => e.id === x.id) : undefined;
  if (x.id && !cur) throw new BadRequestException('A/B test not found');
  if (!cur && store.experiments.length >= FLOW_LIMITS.experiments)
    throw new BadRequestException('At most 10 A/B tests');
  const id = cur?.id ?? newId();
  const next: FlowExperiment = {
    ...x,
    id,
    startedAt: cur?.startedAt ?? (x.active ? now.toISOString() : null),
  };
  if (next.active && !next.startedAt) next.startedAt = now.toISOString();
  if (
    next.active &&
    store.experiments.some(
      (e) => e.id !== id && e.active && e.slot === next.slot,
    )
  )
    throw new BadRequestException(
      'Another active A/B test already runs on this flow',
    );
  return {
    store: {
      ...store,
      experiments: cur
        ? store.experiments.map((e) => (e.id === id ? next : e))
        : [...store.experiments, next],
    },
    id,
  };
}

export function removeExperiment(store: FlowStore, id: string): FlowStore {
  if (!store.experiments.some((x) => x.id === id))
    throw new BadRequestException('A/B test not found');
  return {
    ...store,
    experiments: store.experiments.filter((x) => x.id !== id),
  };
}

/* ---------- resolve ---------- */

const norm = (s: string) => s.trim().toLowerCase();

export function industryMatches(
  industry: string | null | undefined,
  values: string[],
): boolean {
  const ind = norm(industry || '');
  if (!ind) return false;
  return values.some((v) => {
    const x = norm(v);
    return !!x && (ind.includes(x) || x.includes(ind));
  });
}

export type ResolveOrg = {
  organizationId: string;
  industry?: string | null;
  plan?: string | null;
};

/**
 * The flow a workspace gets: a published variant assigned to the org, else the first published
 * variant whose industries and plans (each when set) match, else the published default, else the
 * built-in flow. An active A/B test on that result then picks a sticky arm (a variant or the slot itself).
 */
export function resolveFlow(
  store: FlowStore,
  org: ResolveOrg,
  builtin: OnboardingFlow,
): { flow: OnboardingFlow; source: FlowSource } {
  const live = store.variants.filter((v) => v.published);
  const plan = norm(org.plan || '');
  let base: {
    flow: OnboardingFlow;
    source: FlowSource;
    slotKey: string | null;
  } | null = null;
  const byOrg = live.find((v) =>
    v.organizationIds.includes(org.organizationId),
  );
  if (byOrg)
    base = {
      flow: byOrg.published!,
      source: {
        kind: 'variant',
        variantId: byOrg.id,
        name: byOrg.name,
        version: byOrg.version,
        match: 'organization',
      },
      slotKey: byOrg.id,
    };
  if (!base) {
    const byRule = live.find(
      (v) =>
        (v.industries.length || v.plans.length) &&
        (!v.industries.length || industryMatches(org.industry, v.industries)) &&
        (!v.plans.length || (!!plan && v.plans.includes(plan))),
    );
    if (byRule)
      base = {
        flow: byRule.published!,
        source: {
          kind: 'variant',
          variantId: byRule.id,
          name: byRule.name,
          version: byRule.version,
          match: byRule.industries.length ? 'industry' : 'plan',
        },
        slotKey: byRule.id,
      };
  }
  if (!base && store.default.published)
    base = {
      flow: store.default.published,
      source: { kind: 'default', version: store.default.version },
      slotKey: null,
    };
  if (!base) return { flow: builtin, source: { kind: 'builtin' } };

  const exp = store.experiments.find(
    (x) => x.active && x.slot === base.slotKey,
  );
  if (exp) {
    const arm = pickArm(exp.id, org.organizationId, exp.arms);
    if (arm) {
      const v = arm.variantId ? live.find((x) => x.id === arm.variantId) : null;
      if (v)
        return {
          flow: v.published!,
          source: {
            kind: 'variant',
            variantId: v.id,
            name: v.name,
            version: v.version,
            match: 'experiment',
            experimentId: exp.id,
            arm: arm.key,
          },
        };
      if (!arm.variantId)
        return {
          flow: base.flow,
          source: {
            ...base.source,
            experimentId: exp.id,
            arm: arm.key,
          } as FlowSource,
        };
    }
  }
  return { flow: base.flow, source: base.source };
}

/* ---------- plan ---------- */

export type StepPlan = {
  id: string;
  title: string;
  state: 'todo' | 'done' | 'skipped' | 'off';
  reason: string | null;
};

export type PlanContext = FactContext & {
  /** Setup checklist steps that are done. */
  doneSteps: ReadonlySet<string>;
  /** Run progress: flow step id → done / skipped by complete_onboarding_step. */
  run?: Record<string, { doneAt?: string | null; skippedAt?: string | null }>;
  /** Completion check results computed by the service (step id → passed). */
  checks?: Record<string, boolean>;
};

function factsOf(ctx: PlanContext): FactContext {
  const checklist: Record<string, boolean> = { ...(ctx.checklist ?? {}) };
  for (const id of ctx.doneSteps) checklist[id] = true;
  return { ...ctx, checklist };
}

/** A step's own completion (checklist steps, answers, a check tool), before run marks. */
export function stepCompleted(step: FlowStep, ctx: PlanContext): boolean {
  if (!step.skip.whenDone) return false;
  const parts: boolean[] = [];
  if (step.statusSteps.length)
    parts.push(step.statusSteps.every((x) => ctx.doneSteps.has(x)));
  if (step.completion.answers.length)
    parts.push(
      step.completion.answers.every(
        (q) => ctx.answers?.[q] != null && ctx.answers[q] !== '',
      ),
    );
  if (step.completion.check) parts.push(ctx.checks?.[step.id] === true);
  if (!parts.length) return false;
  return step.completion.mode === 'any'
    ? parts.some(Boolean)
    : parts.every(Boolean);
}

/** What Veda does with each step for this workspace (done / skipped by its conditions / off). */
export function planSteps(flow: OnboardingFlow, ctx: PlanContext): StepPlan[] {
  const facts = factsOf(ctx);
  const doneMap: Record<string, boolean> = {};
  return flow.steps.map((s) => {
    const base = { id: s.id, title: s.title };
    facts.steps = { ...doneMap };
    if (!s.enabled) return { ...base, state: 'off', reason: 'Turned off' };
    if (
      s.skip.onlyIndustries.length &&
      !industryMatches(ctx.industry, s.skip.onlyIndustries)
    )
      return {
        ...base,
        state: 'skipped',
        reason: `Only for: ${s.skip.onlyIndustries.join(', ')}`,
      };
    if (
      s.skip.industries.length &&
      industryMatches(ctx.industry, s.skip.industries)
    )
      return {
        ...base,
        state: 'skipped',
        reason: `Skipped for: ${s.skip.industries.join(', ')}`,
      };
    if (s.when && !evalCondition(s.when, facts))
      return {
        ...base,
        state: 'skipped',
        reason: `Only when: ${describeCondition(s.when)}`,
      };
    const mark = ctx.run?.[s.id];
    if (mark?.skippedAt) {
      doneMap[s.id] = true;
      return { ...base, state: 'skipped', reason: 'Skipped by the owner' };
    }
    if (mark?.doneAt || stepCompleted(s, ctx)) {
      doneMap[s.id] = true;
      return { ...base, state: 'done', reason: 'Already set up' };
    }
    return { ...base, state: 'todo', reason: null };
  });
}

/** Tools the live steps use (declared to Veda besides the built-in core set): step tools, writes, actions. */
export function flowTools(flow: OnboardingFlow, plan: StepPlan[]): string[] {
  const live = new Set(
    plan
      .filter((p) => p.state === 'todo' || p.state === 'done')
      .map((p) => p.id),
  );
  return [
    ...new Set(
      flow.steps
        .filter((s) => live.has(s.id))
        .flatMap((s) => [
          ...s.tools,
          ...s.questions.flatMap((q) => (q.writes ? [q.writes.tool] : [])),
          ...s.actions.filter((a) => a.on === 'manual').map((a) => a.tool),
        ]),
    ),
  ];
}

/** The flow has config Veda runs through the flow tools (typed questions / actions / checks). */
export const usesRunTools = (flow: OnboardingFlow) =>
  flow.steps.some(
    (s) =>
      s.questions.some((q) => q.writes || q.required) ||
      s.actions.length ||
      s.completion.answers.length ||
      s.completion.check,
  );

/* ---------- render ---------- */

const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
};

/** Veda's onboarding playbook from a flow (English; Veda replies in the member's language). */
export function renderFlowPrompt(
  flow: OnboardingFlow,
  plan: StepPlan[],
  statusLines: string,
  answers: Record<string, unknown> = {},
): string {
  const byId = new Map(plan.map((p) => [p.id, p]));
  const steps = flow.steps.filter((s) => {
    const p = byId.get(s.id);
    return p && (p.state === 'todo' || p.state === 'done');
  });
  const runTools = usesRunTools(flow);
  const out: string[] = [
    `ONBOARDING MODE. ${flow.intro}`,
    ...(flow.tone ? [`Style: ${flow.tone}`] : []),
    'End every question with one line "Options: answer 1 | answer 2 | answer 3" (they become tap buttons; never skip it).',
    'Setup changes run at once in this mode (no Confirm card). Use find_tools / run_tool for any Leadhood tool not declared.',
    ...(runTools
      ? [
          'Save every answer to a question that has an id with answer_onboarding_question {questionId, value}: it checks the answer and writes it where it belongs (tell the owner its error and ask again when it fails). When a step is done or the owner skips it, call complete_onboarding_step {stepId, skip?}: it runs the step actions and tells you what is next. get_onboarding_flow_run shows the progress.',
        ]
      : []),
    ...(flow.greeting
      ? [
          `Open the setup (your first setup message) with this greeting, said in the member's language: "${flow.greeting}"`,
        ]
      : []),
    'Order:',
  ];
  steps.forEach((s, i) => {
    const p = byId.get(s.id)!;
    const flags = [
      s.required ? 'required' : 'optional',
      ...(p.state === 'done'
        ? [
            'already set up: confirm in one line and move on unless they want changes',
          ]
        : []),
    ];
    out.push(
      `${i + 1}. ${s.title} [stepId ${s.id}] (${flags.join('; ')}).${s.goal ? ` Goal: ${s.goal}` : ''}`,
    );
    if (s.tone) out.push(`   Tone here: ${s.tone}`);
    for (const q of s.questions) {
      const bits = [
        q.type !== 'text' ? `type ${q.type}` : '',
        q.required ? 'required' : '',
        q.options.length ? `chips: ${q.options.join(' | ')}` : '',
        q.validation.min != null ? `min ${q.validation.min}` : '',
        q.validation.max != null ? `max ${q.validation.max}` : '',
        q.when ? `ask only when ${describeCondition(q.when)}` : '',
        q.writes ? `saves to ${q.writes.tool}` : '',
      ].filter(Boolean);
      const known = answers[q.id];
      out.push(
        `   - Ask [questionId ${q.id}]: ${q.text}${bits.length ? ` (${bits.join('; ')})` : ''}${q.help ? ` Help: ${q.help}` : ''}${known != null ? ` Answered: ${short(known)}` : ''}`,
      );
    }
    if (s.instructions)
      for (const l of s.instructions.split('\n').filter((x) => x.trim()))
        out.push(`   ${l.trim()}`);
    const manual = s.actions.filter((a) => a.on === 'manual');
    if (manual.length)
      out.push(
        `   You may run: ${manual.map((a) => `${a.label} = ${a.tool} ${short(a.args)}`).join('; ')}.`,
      );
    const auto = s.actions.filter((a) => a.on !== 'manual');
    if (auto.length)
      out.push(
        `   Runs on its own (do not call these yourself): ${auto.map((a) => a.label).join('; ')}.`,
      );
    if (s.tools.length) out.push(`   Tools: ${s.tools.join(', ')}.`);
    out.push(
      s.skip.whenOwnerSays
        ? s.required
          ? '   If they want to skip it, say in one line why it matters; skip it if they still say so.'
          : '   Skip it when they say so.'
        : '   Do not skip this step.',
    );
  });
  out.push(
    'Never say something is saved unless the tool result shows it (a result with ignoredFields or an error means it was NOT saved: fix the call). Check onboarding_status when unsure.',
    'To finish (everything done, or they want to stop): call onboarding_status first, then finish_onboarding, then list only what is really set up and what is left for later.',
    `Status now:\n${statusLines || '- (unknown: call onboarding_status)'}`,
  );
  return out.join('\n');
}

/* ---------- UI pieces ---------- */

export function pickText(t: LocalText, lang: string): string {
  if (typeof t === 'string') return t;
  return (t as Record<string, string>)[lang] || t.english || '';
}

/** The onboarding UI one member sees (welcome screens, checklist, tour), in their language. */
export function uiFor(
  flow: OnboardingFlow,
  ctx: FactContext & { lang: string },
) {
  const ok = (x: { roles: string[]; when: Condition | null }) =>
    (!x.roles.length || (!!ctx.role && x.roles.includes(ctx.role))) &&
    evalCondition(x.when, ctx);
  const c = flow.ui.checklist;
  return {
    welcome: flow.ui.welcome.filter(ok).map((s) => ({
      id: s.id,
      title: pickText(s.title, ctx.lang),
      body: pickText(s.body, ctx.lang),
      imageUrl: s.imageUrl,
      cta: pickText(s.cta, ctx.lang),
    })),
    checklist: {
      title: pickText(c.title, ctx.lang),
      subtitle: pickText(c.subtitle, ctx.lang),
      hidden: c.hidden,
      order: c.order,
    },
    tour: flow.ui.tour.filter(ok).map((s) => ({
      id: s.id,
      target: s.target,
      title: pickText(s.title, ctx.lang),
      body: pickText(s.body, ctx.lang),
    })),
  };
}

/* ---------- import / export ---------- */

export function exportFlow(
  flow: OnboardingFlow,
  meta: Record<string, unknown> = {},
) {
  return {
    format: FLOW_EXPORT_FORMAT,
    schemaVersion: FLOW_SCHEMA_VERSION,
    ...meta,
    flow,
  };
}

/** A flow from exported JSON (the envelope, or a bare flow), as text or an object. */
export function importFlow(raw: unknown, tools?: ToolCatalog): OnboardingFlow {
  let v = raw;
  if (typeof v === 'string') {
    if (v.length > 400_000)
      throw new BadRequestException('The JSON is too big');
    try {
      v = JSON.parse(v);
    } catch {
      throw new BadRequestException('That is not valid JSON');
    }
  }
  if (isObj(v) && v.format === FLOW_EXPORT_FORMAT) v = v.flow;
  return parseFlow(v, tools);
}
