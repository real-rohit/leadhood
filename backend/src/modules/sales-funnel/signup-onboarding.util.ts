/**
 * Sign-up onboarding watch (Leadhood's own sales funnel): the progress snapshot kept on each
 * sign-up lead (`customer_data.onboarding`), the milestones that earn a lead note, and the
 * "stuck" rule that opens one follow-up task for the lead's agent. Pure functions, no I/O.
 */

export type SignupWatchSettings = {
  /** Open a follow-up task when a sign-up is stuck or its trial is about to end. */
  stuckTaskEnabled: boolean;
  /** Stuck = no new onboarding step for this many hours while the trial runs. */
  stuckHours: number;
  /** Trial ending = less than this many hours left and not paid. */
  trialEndingHours: number;
  /** Add a lead note on milestones (first step, WhatsApp connected, all done, trial ending). */
  milestoneNotes: boolean;
  /**
   * Step rules (sign-ups from `stepRulesFrom` on): one task naming the exact step the owner is
   * stuck on. Pop-up / WhatsApp / products hours count from the sign-up; the trial rule from the trial end.
   */
  stepPopupHours: number;
  stepWhatsappHours: number;
  stepProductsHours: number;
  stepTrialEndHours: number;
  /** Who gets the task when the sign-up lead has no agent (else the Leadhood workspace owner). */
  defaultTelecallerUserId: string | null;
  /** The daily (India time) WhatsApp summary of yesterday's sign-ups to the Leadhood owner. */
  dailySummaryEnabled: boolean;
  dailySummaryHour: number;
  /**
   * Set once by the watch the first time it runs with step rules. Sign-ups before it keep the
   * older rules (no change for existing sign-ups). Not editable.
   */
  stepRulesFrom: string | null;
};

export const DEFAULT_SIGNUP_WATCH: SignupWatchSettings = {
  stuckTaskEnabled: true,
  stuckHours: 24,
  trialEndingHours: 6,
  milestoneNotes: true,
  stepPopupHours: 2,
  stepWhatsappHours: 24,
  stepProductsHours: 48,
  stepTrialEndHours: 48,
  defaultTelecallerUserId: null,
  dailySummaryEnabled: true,
  dailySummaryHour: 9,
  stepRulesFrom: null,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isoOrNull = (v: unknown) =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;

const clampNum = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function parseSignupWatch(raw: unknown): SignupWatchSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    stuckTaskEnabled: typeof r.stuckTaskEnabled === 'boolean' ? r.stuckTaskEnabled : DEFAULT_SIGNUP_WATCH.stuckTaskEnabled,
    stuckHours: clampNum(r.stuckHours, 1, 168, DEFAULT_SIGNUP_WATCH.stuckHours),
    trialEndingHours: clampNum(r.trialEndingHours, 1, 72, DEFAULT_SIGNUP_WATCH.trialEndingHours),
    milestoneNotes: typeof r.milestoneNotes === 'boolean' ? r.milestoneNotes : DEFAULT_SIGNUP_WATCH.milestoneNotes,
    stepPopupHours: clampNum(r.stepPopupHours, 1, 48, DEFAULT_SIGNUP_WATCH.stepPopupHours),
    stepWhatsappHours: clampNum(r.stepWhatsappHours, 1, 168, DEFAULT_SIGNUP_WATCH.stepWhatsappHours),
    stepProductsHours: clampNum(r.stepProductsHours, 1, 336, DEFAULT_SIGNUP_WATCH.stepProductsHours),
    stepTrialEndHours: clampNum(r.stepTrialEndHours, 1, 168, DEFAULT_SIGNUP_WATCH.stepTrialEndHours),
    defaultTelecallerUserId:
      typeof r.defaultTelecallerUserId === 'string' && UUID_RE.test(r.defaultTelecallerUserId.trim())
        ? r.defaultTelecallerUserId.trim()
        : null,
    dailySummaryEnabled:
      typeof r.dailySummaryEnabled === 'boolean' ? r.dailySummaryEnabled : DEFAULT_SIGNUP_WATCH.dailySummaryEnabled,
    dailySummaryHour: Math.round(clampNum(r.dailySummaryHour, 0, 23, DEFAULT_SIGNUP_WATCH.dailySummaryHour)),
    stepRulesFrom: isoOrNull(r.stepRulesFrom),
  };
}

/** Fields a super admin may change (stepRulesFrom belongs to the watch). */
const PATCHABLE = (Object.keys(DEFAULT_SIGNUP_WATCH) as Array<keyof SignupWatchSettings>).filter(
  (k) => k !== 'stepRulesFrom',
);

/** Only the fields that were sent, validated (a partial save never resets the rest). */
export function signupWatchPatch(raw: unknown): Partial<SignupWatchSettings> {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const full = parseSignupWatch(r);
  const out: Partial<SignupWatchSettings> = {};
  for (const k of PATCHABLE) {
    // null clears the default telecaller; for the rest null / undefined mean "not sent".
    const sent = k === 'defaultTelecallerUserId' ? r[k] !== undefined : r[k] !== undefined && r[k] !== null;
    if (sent) (out as Record<string, unknown>)[k] = full[k];
  }
  return out;
}

export type MilestoneKey = 'first_step' | 'whatsapp' | 'all_done' | 'trial_ending';
export type WatchTaskReason = 'stuck' | 'trial_ending';

export type OnboardingSnapshot = {
  stepsDone: number;
  stepsTotal: number;
  requiredDone: number;
  requiredTotal: number;
  /** All required steps done (company, WhatsApp, AI key): the workspace can go live. */
  allRequiredDone: boolean;
  nextStepId: string | null;
  nextStepTitle: string | null;
  whatsappConnected: boolean;
  productCount: number;
  aiKeySet: boolean;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  paid: boolean;
  ownerLastActiveAt: string | null;
  /** Last time stepsDone went up (the sign-up time until then). */
  lastStepAt: string | null;
  /** stepsDone when first seen (sign-up); "first step" = the first step after it. */
  baselineSteps: number;
  milestones: Partial<Record<MilestoneKey, string>>;
  /** Last task opened per reason (once per reason; again only after progress / a new trial end). */
  tasks: Partial<Record<WatchTaskReason, { at: string; taskId: string; steps: number; trialEndsAt: string | null }>>;
  /** The "Leadhood – Your Business" pop-up: asked at sign-up, and answered. */
  popupRequired?: boolean;
  popupDone?: boolean;
  signedUpAt?: string | null;
  /** Step rules (see signup-stuck.util.ts): the step the owner is stuck on now, and tasks per step. */
  stepRules?: boolean;
  stuckStep?: StuckStep | null;
  stepTasks?: Partial<Record<StuckStep, { at: string; taskId: string; trialEndsAt: string | null }>>;
  updatedAt: string;
};

export type StuckStep = 'popup' | 'whatsapp' | 'products' | 'trial_end';

export type StepLike = { id: string; title: string; done: boolean; required: boolean };

export type LiveState = {
  steps: StepLike[];
  productCount: number;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  paid: boolean;
  ownerLastActiveAt: string | null;
  signedUpAt: string | null;
  popupRequired?: boolean;
  popupDone?: boolean;
};

/** The next thing to do: the first open required step, else the first open optional one. */
export function nextStep(steps: StepLike[]): StepLike | null {
  return steps.find((s) => s.required && !s.done) ?? steps.find((s) => !s.done) ?? null;
}

/** Fold the live onboarding state into the previous snapshot. */
export function buildSnapshot(prev: Partial<OnboardingSnapshot> | null | undefined, live: LiveState, now: Date): OnboardingSnapshot {
  const done = live.steps.filter((s) => s.done).length;
  const required = live.steps.filter((s) => s.required);
  const requiredDone = required.filter((s) => s.done).length;
  const next = nextStep(live.steps);
  const firstSeen = !prev || typeof prev.stepsDone !== 'number';
  const prevDone = firstSeen ? done : Number(prev?.stepsDone);
  const lastStepAt =
    !firstSeen && done > prevDone ? now.toISOString() : (prev?.lastStepAt ?? live.signedUpAt ?? now.toISOString());
  return {
    stepsDone: done,
    stepsTotal: live.steps.length,
    requiredDone,
    requiredTotal: required.length,
    allRequiredDone: required.length > 0 && requiredDone === required.length,
    nextStepId: next?.id ?? null,
    nextStepTitle: next?.title ?? null,
    whatsappConnected: Boolean(live.steps.find((s) => s.id === 'whatsapp_connected')?.done),
    productCount: live.productCount,
    aiKeySet: Boolean(live.steps.find((s) => s.id === 'ai_key')?.done),
    subscriptionStatus: live.subscriptionStatus,
    trialEndsAt: live.trialEndsAt,
    paid: live.paid,
    ownerLastActiveAt: live.ownerLastActiveAt,
    lastStepAt,
    baselineSteps: firstSeen ? done : Number(prev?.baselineSteps ?? prevDone),
    milestones: { ...(prev?.milestones ?? {}) },
    tasks: { ...(prev?.tasks ?? {}) },
    popupRequired: Boolean(live.popupRequired),
    popupDone: Boolean(live.popupDone),
    signedUpAt: live.signedUpAt,
    ...(prev?.stepRules !== undefined && { stepRules: prev.stepRules }),
    ...(prev?.stuckStep !== undefined && { stuckStep: prev.stuckStep }),
    ...(prev?.stepTasks && { stepTasks: { ...prev.stepTasks } }),
    updatedAt: now.toISOString(),
  };
}

const hoursLeft = (iso: string | null, now: Date) => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? (t - now.getTime()) / 3_600_000 : null;
};

export function trialRunning(s: OnboardingSnapshot, now: Date): boolean {
  const left = hoursLeft(s.trialEndsAt, now);
  return !s.paid && s.subscriptionStatus === 'trial' && left !== null && left > 0;
}

/**
 * Milestones reached now and not noted before. The first snapshot (sign-up, or the first pass
 * over an older lead) only baselines: nothing that happened before the watch started gets a note.
 */
export function newMilestones(
  prev: Partial<OnboardingSnapshot> | null | undefined,
  next: OnboardingSnapshot,
  settings: SignupWatchSettings,
  now: Date,
): MilestoneKey[] {
  if (!prev || typeof prev.stepsDone !== 'number') return [];
  const seen = next.milestones;
  const out: MilestoneKey[] = [];
  if (!seen.first_step && next.stepsDone > next.baselineSteps) out.push('first_step');
  if (!seen.whatsapp && next.whatsappConnected && !prev.whatsappConnected) out.push('whatsapp');
  if (!seen.all_done && next.allRequiredDone && !prev.allRequiredDone) out.push('all_done');
  const left = hoursLeft(next.trialEndsAt, now);
  if (!seen.trial_ending && trialRunning(next, now) && left !== null && left <= settings.trialEndingHours) {
    out.push('trial_ending');
  }
  return out;
}

/** Baseline: milestones already true on the first snapshot count as seen (no late notes). */
export function baselineMilestones(next: OnboardingSnapshot, now: Date): Partial<Record<MilestoneKey, string>> {
  const at = now.toISOString();
  const m: Partial<Record<MilestoneKey, string>> = {};
  if (next.whatsappConnected) m.whatsapp = at;
  if (next.allRequiredDone) m.all_done = at;
  return m;
}

/** Why a follow-up task is due now, or null. "Trial ending" wins over "stuck". */
export function watchTaskReason(s: OnboardingSnapshot, settings: SignupWatchSettings, now: Date): WatchTaskReason | null {
  if (!settings.stuckTaskEnabled || !trialRunning(s, now)) return null;
  const left = hoursLeft(s.trialEndsAt, now)!;
  if (left <= settings.trialEndingHours) {
    const last = s.tasks.trial_ending;
    if (!last || last.trialEndsAt !== s.trialEndsAt) return 'trial_ending';
  }
  if (!s.allRequiredDone && s.lastStepAt) {
    const idle = (now.getTime() - new Date(s.lastStepAt).getTime()) / 3_600_000;
    const last = s.tasks.stuck;
    if (idle >= settings.stuckHours && (!last || last.steps !== s.stepsDone)) return 'stuck';
  }
  return null;
}

export function milestoneNote(key: MilestoneKey, s: OnboardingSnapshot): string {
  const progress = `${s.stepsDone}/${s.stepsTotal} setup steps done`;
  switch (key) {
    case 'first_step':
      return `Onboarding: first setup step done (${progress}).`;
    case 'whatsapp':
      return `Onboarding: WhatsApp connected (${progress}).`;
    case 'all_done':
      return `Onboarding: all required steps done — the workspace can go live (${progress}).`;
    case 'trial_ending':
      return `Onboarding: trial ends ${s.trialEndsAt ? new Date(s.trialEndsAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'soon'} and no plan is paid yet (${progress}).`;
  }
}

export function watchTaskText(reason: WatchTaskReason, business: string, s: OnboardingSnapshot) {
  const next = s.nextStepTitle ? ` Next step: ${s.nextStepTitle}.` : '';
  const progress = `${s.stepsDone}/${s.stepsTotal} setup steps done${s.whatsappConnected ? ', WhatsApp connected' : ', WhatsApp not connected'}.`;
  if (reason === 'trial_ending') {
    return {
      title: `Trial ending soon: call ${business}`.slice(0, 255),
      description: `The free trial ends soon and no plan is paid yet. ${progress}${next} Call to help them finish setup and choose a plan.`.slice(0, 2000),
    };
  }
  return {
    title: `Sign-up stuck in setup: call ${business}`.slice(0, 255),
    description: `No new setup step for a while during the trial. ${progress}${next} Call and guide them through it.`.slice(0, 2000),
  };
}
