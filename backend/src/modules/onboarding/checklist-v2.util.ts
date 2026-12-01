/**
 * Setup checklist v2 (round 3 onboarding, 2026-11-17) for workspaces created after the release.
 *
 * - Every step ticks itself from REAL data or settings (never from pop-up flags): the pop-up and
 *   the feature questions write real settings, so their steps show done on their own.
 * - Steps are grouped by when to do them: basics (from the sign-up answers), today, this week, later.
 * - Each step carries one owner-friendly line on why it matters and a time estimate.
 * - The "own AI key" step is hidden while Leadhood AI credits cover the workspace (BYOK stays in
 *   Settings → AI).
 *
 * Workspaces created before the release keep the old checklist untouched. Pure helpers, no I/O.
 */

/** Workspaces created at or after this moment get checklist v2 (the release of round 3). */
export const CHECKLIST_V2_SINCE = '2026-11-16T18:30:00.000Z'; // 17 Nov 2026 00:00 IST, the day it shipped

export type ChecklistStage = 'basics' | 'today' | 'this_week' | 'later';

/** Display order of the groups. */
export const CHECKLIST_STAGES: ChecklistStage[] = [
  'basics',
  'today',
  'this_week',
  'later',
];

/** English group names (apps show `onboardingChecklist.stage.<id>` from i18n). */
export const CHECKLIST_STAGE_TITLES: Record<ChecklistStage, string> = {
  basics: 'From your answers',
  today: 'Today',
  this_week: 'This week',
  later: 'Later',
};

export type ChecklistStepMeta = {
  stage: ChecklistStage;
  /** Rough minutes the step takes. */
  minutes: number;
  /** Owner-friendly title (English fallback of `onboardingChecklist.steps.<id>.title`). */
  title: string;
  /** One line on why it matters (English fallback of `onboardingChecklist.steps.<id>.why`). */
  why: string;
};

/** Step id → group, time and owner words. The order inside a group is the order here. */
export const CHECKLIST_V2_STEPS: Record<string, ChecklistStepMeta> = {
  // basics: what the sign-up pop-up and feature questions fill in
  company_profile: {
    stage: 'basics',
    minutes: 1,
    title: 'Business name and time zone',
    why: 'Customers and your team see this name, and reminders follow your clock.',
  },
  business_identity: {
    stage: 'basics',
    minutes: 3,
    title: 'What you sell and to whom',
    why: 'The AI salesperson talks about your business the right way.',
  },
  ai_salesperson: {
    stage: 'basics',
    minutes: 3,
    title: 'How your AI salesperson replies',
    why: 'It replies the way you would: your rules, your prices, your limits.',
  },
  // Only while sign-up questions were left for later ("Finish later"); Veda asks them in the setup chat.
  business_questions: {
    stage: 'basics',
    minutes: 3,
    title: 'Finish your business questions',
    why: 'A few sign-up questions are still open. Veda asks them in the setup chat, one at a time.',
  },
  pipeline: {
    stage: 'basics',
    minutes: 3,
    title: 'Steps a customer goes through',
    why: 'See at a glance who is new, who got a price and who bought.',
  },
  // today
  whatsapp_connected: {
    stage: 'today',
    minutes: 2,
    title: 'Connect your WhatsApp',
    why: 'Customer chats come in here and the AI starts replying.',
  },
  products: {
    stage: 'today',
    minutes: 10,
    title: 'Add your products',
    why: 'The AI can send the right item, photo and price on chat.',
  },
  invite_team: {
    stage: 'today',
    minutes: 3,
    title: 'Add your team',
    why: 'Each person gets their own customers and reminders.',
  },
  // this week
  lead_sources: {
    stage: 'this_week',
    minutes: 10,
    title: 'Get enquiries in by themselves',
    why: 'IndiaMART and Facebook enquiries reach you without copy-paste.',
  },
  import_leads: {
    stage: 'this_week',
    minutes: 5,
    title: 'Bring in your old customers',
    why: 'Customers from Excel or your phone get reminders and offers too.',
  },
  followups: {
    stage: 'this_week',
    minutes: 3,
    title: 'Follow-up reminders',
    why: 'No customer is forgotten: messages and reminders go out on time.',
  },
  escalations: {
    stage: 'this_week',
    minutes: 5,
    title: 'When your team should step in',
    why: 'Big or tricky chats reach the right person quickly.',
  },
  ai_training: {
    stage: 'this_week',
    minutes: 10,
    title: 'Teach the AI your selling points',
    why: 'Happy-customer stories, offers and brochures help the AI close sales.',
  },
  // later
  operations: {
    stage: 'later',
    minutes: 15,
    title: 'Track work and orders',
    why: 'See where each order or job is stuck, without phone calls.',
  },
  social_media: {
    stage: 'later',
    minutes: 10,
    title: 'Connect social media',
    why: 'Plan and post on Facebook, Instagram and YouTube from one place.',
  },
  mcp_connected: {
    stage: 'later',
    minutes: 5,
    title: 'Connect your own AI helper (optional)',
    why: 'Claude or ChatGPT can finish the rest of the setup with you in a chat.',
  },
  ai_key: {
    stage: 'later',
    minutes: 2,
    title: 'Use your own AI key (optional)',
    why: 'Only if you want to pay the AI company yourself.',
  },
};

/** Ids of the checklist v2 steps, in display order (group by group). */
export const CHECKLIST_V2_ORDER: string[] = CHECKLIST_STAGES.flatMap((stage) =>
  Object.entries(CHECKLIST_V2_STEPS)
    .filter(([, m]) => m.stage === stage)
    .map(([id]) => id),
);

/**
 * Checklist v2 for this workspace? `settings.onboarding.checklist` 'v2' / 'v1' forces it (support and
 * tests); otherwise only workspaces created at or after CHECKLIST_V2_SINCE.
 */
export function usesChecklistV2(
  createdAt: Date | string | null | undefined,
  settings: Record<string, any> | null | undefined,
): boolean {
  const forced = settings?.onboarding?.checklist;
  if (forced === 'v2') return true;
  if (forced === 'v1') return false;
  if (!createdAt) return false;
  const at = new Date(createdAt).getTime();
  return Number.isFinite(at) && at >= new Date(CHECKLIST_V2_SINCE).getTime();
}

/**
 * The customer steps were set: stage names differ from the defaults every new workspace starts with
 * (the "leads" feature answers replace them), or lead fields were saved.
 */
export function pipelineSet(
  stageNames: string[],
  defaultNames: string[],
  leadFields: unknown,
): boolean {
  if (leadFields) return true;
  const norm = (names: string[]) =>
    names
      .map((n) =>
        String(n || '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean)
      .sort()
      .join('|');
  if (stageNames.length === 0) return false;
  return norm(stageNames) !== norm(defaultNames);
}

/** The AI salesperson has instructions (from the sign-up answers or written) or at least one rule. */
export function aiSalespersonSet(
  ruleCount: number,
  advancedPrompt: string | null | undefined,
): boolean {
  return ruleCount > 0 || Boolean(String(advancedPrompt ?? '').trim());
}

/** Someone besides the owner is on the team, or invited (any role). */
export function teamSet(otherMembers: number, pendingInvites: number): boolean {
  return otherMembers > 0 || pendingInvites > 0;
}

export type ChecklistV2Step = {
  id: string;
  done: boolean;
  title: string;
  description?: string;
  titleKey?: string;
  descKey?: string;
  stage?: ChecklistStage;
  minutes?: number;
  why?: string;
  whyKey?: string;
  hidden?: boolean;
};

/**
 * Add group, time, owner words and i18n keys to each step; sort them group by group. Steps without
 * v2 meta keep their place at the end of "later". `hideAiKey` hides the own-key step.
 */
/** What decorateChecklistV2 adds to each step. */
export type ChecklistV2Decoration = {
  stage: ChecklistStage;
  minutes?: number;
  why?: string;
  whyKey?: string;
  hidden?: boolean;
  titleKey?: string;
  descKey?: string;
};

export function decorateChecklistV2<T extends ChecklistV2Step>(
  steps: T[],
  opts: { hideAiKey: boolean },
): (T & ChecklistV2Decoration)[] {
  const rank = (id: string) => {
    const i = CHECKLIST_V2_ORDER.indexOf(id);
    return i < 0 ? CHECKLIST_V2_ORDER.length : i;
  };
  return steps
    .map((s): T & ChecklistV2Decoration => {
      const meta = CHECKLIST_V2_STEPS[s.id];
      if (!meta) return { ...s, stage: 'later' };
      const key = `onboardingChecklist.steps.${s.id}`;
      return {
        ...s,
        title: meta.title,
        description: meta.why,
        titleKey: `${key}.title`,
        descKey: `${key}.why`,
        stage: meta.stage,
        minutes: meta.minutes,
        why: meta.why,
        whyKey: `${key}.why`,
        ...(s.id === 'ai_key' && opts.hideAiKey ? { hidden: true } : {}),
      };
    })
    .sort((a, b) => rank(a.id) - rank(b.id));
}

export type ChecklistGroup = {
  id: ChecklistStage;
  title: string;
  titleKey: string;
  stepIds: string[];
  done: number;
  total: number;
  /** Minutes the open steps of this group still take. */
  minutesLeft: number;
};

/** Groups for the screen and MCP (hidden steps left out). */
export function checklistGroups(steps: ChecklistV2Step[]): ChecklistGroup[] {
  return CHECKLIST_STAGES.map((stage) => {
    const inGroup = steps.filter(
      (s) => !s.hidden && (s.stage ?? 'later') === stage,
    );
    return {
      id: stage,
      title: CHECKLIST_STAGE_TITLES[stage],
      titleKey: `onboardingChecklist.stage.${stage}`,
      stepIds: inGroup.map((s) => s.id),
      done: inGroup.filter((s) => s.done).length,
      total: inGroup.length,
      minutesLeft: inGroup
        .filter((s) => !s.done)
        .reduce((n, s) => n + (s.minutes ?? 0), 0),
    };
  }).filter((g) => g.total > 0);
}

/**
 * Trial state the checklist shows. Part 2 (trial from the first WhatsApp connect) stores
 * `subscription.trialStartsOnWhatsApp` and leaves `trialEndsAt` empty until the first number connects;
 * the length is a platform setting. Reads only those fields, so it works before and after Part 2.
 */
export type ChecklistTrialInput = {
  status: string;
  trialEndsAt: string | null;
  daysRemaining: number | null;
  hoursRemaining?: number | null;
  /** True while the trial waits for the first WhatsApp connect (Part 2). */
  trialStartsOnWhatsApp?: boolean;
  /** Trial length in days, when known (Part 2 platform setting). */
  trialDays?: number | null;
};

export type ChecklistTrial = {
  /** 'waiting' = starts when WhatsApp connects; 'running'; 'ended'; 'none' = not on a trial. */
  state: 'waiting' | 'running' | 'ended' | 'none';
  endsAt: string | null;
  daysLeft: number | null;
  hoursLeft: number | null;
  days: number | null;
};

export function checklistTrial(
  t: ChecklistTrialInput | null | undefined,
): ChecklistTrial {
  const days =
    typeof t?.trialDays === 'number' && t.trialDays > 0 ? t.trialDays : null;
  const base = {
    endsAt: t?.trialEndsAt ?? null,
    daysLeft: t?.daysRemaining ?? null,
    hoursLeft: t?.hoursRemaining ?? null,
    days,
  };
  if (!t) return { state: 'none', ...base };
  if (t.status === 'expired') return { state: 'ended', ...base };
  if (t.status !== 'trial') return { state: 'none', ...base };
  if (t.trialStartsOnWhatsApp && !t.trialEndsAt)
    return { state: 'waiting', ...base };
  return { state: 'running', ...base };
}

/** The checklist as model lines grouped by when to do them (assistant / MCP). Hidden steps left out. */
export function checklistGroupLines(steps: ChecklistV2Step[]): string {
  const byId = new Map(steps.map((s) => [s.id, s]));
  return checklistGroups(steps)
    .map((g) =>
      [
        `${g.title} (${g.done}/${g.total} done):`,
        ...g.stepIds.map((id) => {
          const s = byId.get(id)!;
          return `- ${s.done ? '[done]' : '[todo]'} ${s.id}: ${s.title}${s.minutes ? ` (~${s.minutes} min)` : ''}`;
        }),
      ].join('\n'),
    )
    .join('\n');
}
