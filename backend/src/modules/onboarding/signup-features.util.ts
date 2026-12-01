/**
 * "What should Leadhood do for you?" — the features a new owner picks in the sign-up pop-up
 * (SignupBriefModal, after the business questions) and the few setup answers of each feature.
 * Pure helpers: clean the answers, and turn them into the settings the existing tools change
 * (pipeline stages, follow-up policy, lead routing, document settings, AI quote mode, a work-flow
 * blueprint shown as a preview). Nothing here writes; SignupFeaturesService calls the tools.
 */
import type { SignupAnswer } from './signup-brief.util.js';
import type { FlowBlueprint } from '../task-engine/utils/flow-blueprint.util.js';

export const SIGNUP_FEATURES = [
  'bot',
  'leads',
  'quotes',
  'work',
  'marketing',
] as const;
export type SignupFeature = (typeof SIGNUP_FEATURES)[number];

export type FollowupGap = 'same_day' | 'next_day' | 'two_three_days' | 'weekly';
export type LostRule = '7' | '15' | '30' | 'never';
export type Handlers = 'me' | 'team' | 'both';

export interface SignupFeatureAnswers {
  chosen: SignupFeature[];
  leads?: {
    sources: string[];
    /** English stage names, in order. */
    stages: string[];
    gap?: FollowupGap;
    handlers?: Handlers;
    handlerNames: string[];
    lost?: LostRule;
  };
  quotes?: {
    catalog?: 'file' | 'photos' | 'help';
    gst?: 'yes' | 'no' | 'some';
    gstin?: string;
    quoteBy?: 'bot_draft' | 'team' | 'owner';
  };
  work?: {
    /** English work steps, in order. */
    steps: string[];
    stuck: string[];
    updaters: string[];
    now?: string;
    reports: string[];
    reportTime?: 'morning' | 'evening' | 'both';
  };
}

const GAPS: FollowupGap[] = [
  'same_day',
  'next_day',
  'two_three_days',
  'weekly',
];
const LOST: LostRule[] = ['7', '15', '30', 'never'];
const HANDLERS: Handlers[] = ['me', 'team', 'both'];

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const text = (v: unknown, max = 120): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
/** Trimmed, non-empty, unique (case-insensitive) strings, at most `max` of them. */
const list = (v: unknown, max = 20, len = 80): string[] => {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    const s = text(x, len);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
};
const pick = <T extends string>(
  v: unknown,
  allowed: readonly T[],
): T | undefined => (allowed.includes(v as T) ? (v as T) : undefined);

/** Keeps only known features and well-formed answers; null when nothing was chosen (old clients). */
export function cleanFeatureAnswers(raw: unknown): SignupFeatureAnswers | null {
  const r = obj(raw);
  if (!r) return null;
  const chosen = SIGNUP_FEATURES.filter(
    (f) => Array.isArray(r.chosen) && r.chosen.includes(f),
  );
  if (!chosen.length) return null;
  const out: SignupFeatureAnswers = { chosen };
  const l = obj(r.leads);
  if (chosen.includes('leads') && l) {
    out.leads = {
      sources: list(l.sources),
      stages: list(l.stages, 12, 60),
      gap: pick(l.gap, GAPS),
      handlers: pick(l.handlers, HANDLERS),
      handlerNames: list(
        Array.isArray(l.handlerNames)
          ? l.handlerNames
          : text(l.handlerNames, 600).split(/[,\n/]+/),
        10,
        60,
      ),
      lost: pick(typeof l.lost === 'number' ? String(l.lost) : l.lost, LOST),
    };
  }
  const q = obj(r.quotes);
  if (chosen.includes('quotes') && q) {
    const gstin = text(q.gstin, 20).toUpperCase().replace(/\s+/g, '');
    out.quotes = {
      catalog: pick(q.catalog, ['file', 'photos', 'help'] as const),
      gst: pick(q.gst, ['yes', 'no', 'some'] as const),
      ...(gstin && { gstin }),
      quoteBy: pick(q.quoteBy, ['bot_draft', 'team', 'owner'] as const),
    };
  }
  const w = obj(r.work);
  if (chosen.includes('work') && w) {
    out.work = {
      steps: list(w.steps, 15, 60),
      stuck: list(w.stuck),
      updaters: list(w.updaters),
      now: text(w.now) || undefined,
      reports: list(w.reports),
      reportTime: pick(w.reportTime, ['morning', 'evening', 'both'] as const),
    };
  }
  return out;
}

// ---------------------------------------------------------------- pipeline stages

export type StageRow = {
  id: string;
  name: string;
  slug: string;
  kind: string;
  order: number;
};
export type StagePlan =
  | { skip: string }
  | {
      update: { id: string; name: string; order: number }[];
      create: { name: string; order: number }[];
      remove: string[];
    };

/** The pipeline every new org starts with (organization-provisioning.util / DEFAULT_PIPELINE_STAGES). */
const PRISTINE: Record<string, string> = {
  new: 'new',
  contacted: 'contacted',
  qualified: 'qualified',
  proposal: 'proposal',
  negotiation: 'negotiation',
  won: 'won',
  lost: 'lost',
  future: 'future / nurture later',
};
const OPEN_SLOTS = ['new', 'contacted', 'qualified', 'proposal', 'negotiation'];

/**
 * The owner's stages laid onto the starting pipeline. Only a pipeline nobody changed yet is touched
 * (same slugs and names as a new org): stage slugs stay, so the auto-move rules keep working. The
 * first stages fill the open slots in order, the last one before "Lost" becomes the won stage, a
 * "Lost" entry names the lost stage. Extra stages are added; unused open slots are removed (the
 * stages service refuses if a lead sits there). "Future / Nurture later" stays last.
 */
export function planStages(current: StageRow[], wanted: string[]): StagePlan {
  if (wanted.length < 2) return { skip: 'fewer than 2 stages' };
  const bySlug = new Map(current.map((s) => [s.slug, s]));
  const pristine =
    current.length === Object.keys(PRISTINE).length &&
    Object.entries(PRISTINE).every(
      ([slug, name]) => bySlug.get(slug)?.name.trim().toLowerCase() === name,
    );
  if (!pristine) return { skip: 'the pipeline was already changed' };

  const isLost = (n: string) => /\blost\b/i.test(n);
  const lostName = wanted.find(isLost);
  const rest = wanted.filter((n) => !isLost(n));
  if (rest.length < 2) return { skip: 'no stage before the deal is won' };
  const wonName = rest[rest.length - 1];
  const open = rest.slice(0, -1);

  const update: { id: string; name: string; order: number }[] = [];
  const create: { name: string; order: number }[] = [];
  const remove: string[] = [];
  let order = 0;
  open.forEach((name, i) => {
    const slot = OPEN_SLOTS[i] ? bySlug.get(OPEN_SLOTS[i]) : undefined;
    if (slot) update.push({ id: slot.id, name, order: order++ });
    else create.push({ name, order: order++ });
  });
  for (const slug of OPEN_SLOTS.slice(open.length))
    remove.push(bySlug.get(slug)!.id);
  update.push({ id: bySlug.get('won')!.id, name: wonName, order: order++ });
  update.push({
    id: bySlug.get('lost')!.id,
    name: lostName ?? bySlug.get('lost')!.name,
    order: order++,
  });
  const future = bySlug.get('future')!;
  update.push({ id: future.id, name: future.name, order: order++ });
  return { update, create, remove };
}

// ---------------------------------------------------------------- follow-ups

const GAP_HOURS: Record<FollowupGap, number> = {
  same_day: 4,
  next_day: 24,
  two_three_days: 60,
  weekly: 168,
};

/**
 * update_ai_orchestration_settings arguments for "follow up after …" and "lost after … days".
 * The AI follows up every `gap` hours; after the attempts that fit in the lost window and the
 * remaining silence, the lead is parked (auto-lost scanner). "Never" = keep following up longer.
 */
export function followupPolicyArgs(
  gap?: FollowupGap,
  lost?: LostRule,
): Record<string, unknown> | null {
  if (!gap && !lost) return null;
  const args: Record<string, unknown> = {};
  const gapHours = gap ? GAP_HOURS[gap] : null;
  if (gapHours) {
    args.followupCadence = 'ladder';
    args.followupScheduleHours = [gapHours];
  }
  if (lost === 'never') {
    args.followupMaxAttempts = 10;
  } else if (lost) {
    const windowHours = Number(lost) * 24;
    const step = gapHours ?? 24;
    const attempts = Math.max(1, Math.min(8, Math.floor(windowHours / step)));
    args.followupMaxAttempts = attempts;
    args.followupEscalateAfterSilenceHours = Math.max(
      24,
      windowHours - attempts * step,
    );
  }
  return args;
}

/** Name of the follow-up rule the sign-up answers make (one per org). */
export const SIGNUP_FOLLOWUP_RULE = 'Silent customer follow-up (from sign-up)';

/**
 * create_followup_rule arguments: "customer has not replied" → AI follow-up after the owner's gap
 * (next day when only the lost rule was answered).
 */
export function followupRuleArgs(
  gap?: FollowupGap,
  lost?: LostRule,
): Record<string, unknown> | null {
  if (!gap && !lost) return null;
  return {
    ruleName: SIGNUP_FOLLOWUP_RULE,
    triggerCondition: 'no_reply',
    delayHours: gap ? GAP_HOURS[gap] : 24,
    aiAssisted: true,
    isActive: true,
  };
}

// ---------------------------------------------------------------- lead handlers

export type Member = { userId: string; name: string; role: string };

/**
 * Who gets new leads: "only me" → the owner; "my team" / "both" → the members whose name matches a
 * name the owner typed (plus the owner for "both"). No match yet (team not invited) → the owner,
 * and the names stay in the answers for the setup chat to invite.
 */
export function routingAssignees(
  handlers: Handlers | undefined,
  names: string[],
  members: Member[],
  ownerId: string,
): { userIds: string[]; unmatched: string[] } | null {
  if (!handlers) return null;
  const matched = new Set<string>();
  const unmatched: string[] = [];
  if (handlers !== 'me') {
    for (const n of names) {
      const key = n.trim().toLowerCase();
      const m = members.find((x) => {
        const full = x.name.trim().toLowerCase();
        return full === key || full.split(/\s+/)[0] === key;
      });
      if (m) matched.add(m.userId);
      else unmatched.push(n);
    }
  }
  const userIds =
    handlers === 'me' || handlers === 'both' || !matched.size
      ? [ownerId, ...matched]
      : [...matched];
  return { userIds: [...new Set(userIds)], unmatched };
}

// ---------------------------------------------------------------- quotes

/** AI Agent quote drafts (update_agent_watch_settings quoteMode). */
export function quoteModeFor(
  quoteBy?: 'bot_draft' | 'team' | 'owner',
): 'draft' | 'off' | null {
  if (quoteBy === 'bot_draft') return 'draft';
  if (quoteBy === 'team' || quoteBy === 'owner') return 'off';
  return null;
}

/** The GSTIN format (15 characters); the documents service checks the check digit. */
export function looksLikeGstin(v?: string): boolean {
  return !!v && /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/.test(v);
}

// ---------------------------------------------------------------- work steps

const keyOf = (s: string, used: Set<string>): string => {
  let k =
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'step';
  if (!/^[a-z]/.test(k)) k = `s_${k}`;
  let out = k;
  for (let i = 2; used.has(out); i++) out = `${k}_${i}`;
  used.add(out);
  return out;
};

/**
 * A work flow from the owner's steps: the first step is the start form (one entry per job), every
 * later step is a short update form linked to that job, in order. Shown with preview_flow_blueprint;
 * made only when the owner confirms (apply_flow_blueprint).
 */
export function workBlueprint(steps: string[]): FlowBlueprint | null {
  if (steps.length < 2) return null;
  // "job" is the start form's ref.
  const used = new Set<string>(['job']);
  const [first, ...later] = steps;
  const startRef = '@job';
  const stepForms = later.map((name) => ({
    name,
    ref: `@${keyOf(name, used)}`,
  }));
  const stepKeys = new Set<string>();
  return {
    name: 'Work tracking',
    description: `Work steps from sign-up: ${steps.join(' → ')}.`,
    forms: [
      {
        ref: startRef,
        name: first,
        description: 'One job or order. Each later step is updated on it.',
        fields: [
          {
            key: 'job_no',
            label: 'Job number',
            type: 'autonumber',
            autoNumber: { prefix: 'JOB-', pad: 4 },
          } as any,
          {
            key: 'customer',
            label: 'Customer',
            type: 'text',
            required: true,
          } as any,
          { key: 'details', label: 'Details', type: 'textarea' } as any,
        ],
      },
      ...stepForms.map((s) => ({
        ref: s.ref,
        name: s.name,
        description: `Update when "${s.name}" is done.`,
        fields: [
          {
            key: 'job',
            label: 'Job',
            type: 'lookup',
            required: true,
            referenceFormId: startRef,
            lookupSearch: true,
          } as any,
          { key: 'note', label: 'Note', type: 'textarea' } as any,
          { key: 'photo', label: 'Photo', type: 'file' } as any,
        ],
      })),
    ],
    chains: [
      {
        ref: '@work',
        name: 'Work tracking',
        startFormRef: startRef,
        subjectKeyField: 'job_no',
        subjectLabel: 'Job',
        infoFields: ['customer'],
        boardColumns: ['customer'],
        childChains: [],
        steps: stepForms
          .map((s) => ({
            key: keyOf(s.name, stepKeys),
            name: s.name,
            formRef: s.ref,
            instructions: `Fill this when "${s.name}" is done.`,
            next: '',
          }))
          .map((st, i, all) => ({ ...st, next: all[i + 1]?.key ?? '@end' })),
      },
    ],
  };
}

// ---------------------------------------------------------------- readable lines

const GAP_TEXT: Record<FollowupGap, string> = {
  same_day: 'Same day',
  next_day: 'Next day',
  two_three_days: 'After 2–3 days',
  weekly: 'Once a week',
};

/** The feature answers as English answer lines (keys `f.*`) for the setup chat and the sign-up lead. */
export function featureAnswerLines(f: SignupFeatureAnswers): SignupAnswer[] {
  const out: SignupAnswer[] = [];
  const add = (key: string, question: string, answer: string | undefined) => {
    if (answer && answer.trim())
      out.push({ key, question, answer: answer.trim().slice(0, 4000) });
  };
  add('f.chosen', 'What they want Leadhood to do', f.chosen.join(', '));
  if (f.leads) {
    add('f.leads.sources', 'Lead sources', f.leads.sources.join(', '));
    add('f.leads.stages', 'Lead stages (in order)', f.leads.stages.join(' → '));
    add(
      'f.leads.gap',
      'Follow up a silent customer',
      f.leads.gap && GAP_TEXT[f.leads.gap],
    );
    add(
      'f.leads.handlers',
      'Who handles leads',
      f.leads.handlers &&
        [
          { me: 'Only me', team: 'My sales team', both: 'Me and my team' }[
            f.leads.handlers
          ],
          f.leads.handlerNames.join(', '),
        ]
          .filter(Boolean)
          .join(': '),
    );
    add(
      'f.leads.lost',
      'Mark a lead lost',
      f.leads.lost &&
        (f.leads.lost === 'never'
          ? 'Never — keep following up'
          : `No reply for ${f.leads.lost} days`),
    );
  }
  if (f.quotes) {
    add(
      'f.quotes.catalog',
      'Product catalogue',
      f.quotes.catalog &&
        {
          file: 'Has a PDF / Excel',
          photos: 'Only photos on phone',
          help: 'Needs help to make one',
        }[f.quotes.catalog],
    );
    add(
      'f.quotes.gst',
      'GST on bills',
      f.quotes.gst &&
        [
          { yes: 'Yes', no: 'No', some: 'Some items only' }[f.quotes.gst],
          f.quotes.gstin,
        ]
          .filter(Boolean)
          .join(' — '),
    );
    add(
      'f.quotes.quoteBy',
      'Who makes quotations',
      f.quotes.quoteBy &&
        {
          bot_draft: 'AI drafts, owner approves',
          team: 'The team',
          owner: 'Only the owner',
        }[f.quotes.quoteBy],
    );
  }
  if (f.work) {
    add('f.work.steps', 'Work steps (in order)', f.work.steps.join(' → '));
    add('f.work.stuck', 'Where work gets stuck', f.work.stuck.join(', '));
    add(
      'f.work.updaters',
      'Who gives work updates',
      f.work.updaters.join(', '),
    );
    add('f.work.now', 'How updates come today', f.work.now);
    add(
      'f.work.reports',
      'Reports wanted on WhatsApp',
      f.work.reports.join(', '),
    );
    add(
      'f.work.reportTime',
      'Report time',
      f.work.reportTime &&
        {
          morning: 'Morning (9 am)',
          evening: 'Evening (7 pm)',
          both: 'Morning and evening',
        }[f.work.reportTime],
    );
  }
  return out;
}
