export type SubscriptionPlan =
  'trial' | 'starter' | 'growth' | 'business' | 'custom';
/** pending_payment = signed up on the website, locked until the first plan payment. */
export type SubscriptionStatus =
  'trial' | 'active' | 'expired' | 'suspended' | 'pending_payment';

export interface OrgSubscription {
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  trialEndsAt: string | null;
  /** Paid plans (online billing): access runs to this date, then BILLING_GRACE_DAYS more. */
  paidUntil?: string | null;
  notes?: string;
  daysRemaining: number | null;
  hoursRemaining: number | null;
  /**
   * New sign-ups: the trial clock waits for the first WhatsApp number to connect (status trial,
   * trialEndsAt null until then). Always false for older orgs and for every non-trial status.
   */
  trialStartsOnWhatsApp: boolean;
  /** When the first WhatsApp number connected and the trial clock started (null while waiting). */
  trialStartedAt: string | null;
  /** Trial length given at sign-up (days); null for older orgs. */
  trialDays: number | null;
}

export interface OrgOnboardingState {
  skippedAt?: string;
  completedAt?: string;
  dismissedSteps?: string[];
}

export interface UserOnboardingState {
  completedAt?: string;
  dismissedSteps?: string[];
  completedSteps?: string[];
}

const PLANS: SubscriptionPlan[] = [
  'trial',
  'starter',
  'growth',
  'business',
  'custom',
];

/** Days a paid plan keeps working after paidUntil while a renewal is retried. */
export const BILLING_GRACE_DAYS = 3;
const STATUSES: SubscriptionStatus[] = [
  'trial',
  'active',
  'expired',
  'suspended',
  'pending_payment',
];

function asPlan(raw: unknown): SubscriptionPlan {
  return PLANS.includes(raw as SubscriptionPlan)
    ? (raw as SubscriptionPlan)
    : 'custom';
}

function asStatus(raw: unknown): SubscriptionStatus {
  return STATUSES.includes(raw as SubscriptionStatus)
    ? (raw as SubscriptionStatus)
    : 'active';
}

export function daysRemainingUntil(
  iso: string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!iso) return null;
  const end = new Date(iso);
  if (Number.isNaN(end.getTime())) return null;
  const ms = end.getTime() - now.getTime();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

export function hoursRemainingUntil(
  iso: string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!iso) return null;
  const end = new Date(iso);
  if (Number.isNaN(end.getTime())) return null;
  const ms = end.getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / (60 * 60 * 1000)));
}

/** Human label for trial countdown (prefers hours when under 48h). */
export function formatTrialRemaining(sub: OrgSubscription): string | null {
  if (sub.status !== 'trial') return null;
  if (sub.trialStartsOnWhatsApp)
    return 'Trial starts when you connect WhatsApp or Instagram';
  const hours = sub.hoursRemaining;
  const days = sub.daysRemaining;
  if (hours === null && days === null) return null;
  if (hours !== null && hours <= 48) {
    return hours <= 1 ? 'Less than 1 hour left' : `${hours} hours left`;
  }
  if (days === null) return null;
  return days === 1 ? '1 day left' : `${days} days left`;
}

/**
 * Existing orgs with no subscription block are treated as active (grandfathered).
 * Trial orgs past trialEndsAt resolve to expired.
 */
export function resolveSubscription(
  settings: Record<string, any> | null | undefined,
  now: Date = new Date(),
): OrgSubscription {
  const raw = settings?.subscription;
  if (!raw || typeof raw !== 'object') {
    return {
      plan: 'custom',
      status: 'active',
      trialEndsAt: null,
      daysRemaining: null,
      hoursRemaining: null,
      trialStartsOnWhatsApp: false,
      trialStartedAt: null,
      trialDays: null,
    };
  }

  const trialEndsAt =
    typeof raw.trialEndsAt === 'string' && raw.trialEndsAt
      ? raw.trialEndsAt
      : null;
  let status = asStatus(raw.status);
  const remaining = daysRemainingUntil(trialEndsAt, now);
  const hoursRemaining = hoursRemainingUntil(trialEndsAt, now);

  if (status === 'trial' && remaining !== null && remaining <= 0) {
    status = 'expired';
  }

  const paidUntil =
    typeof raw.paidUntil === 'string' && raw.paidUntil ? raw.paidUntil : null;
  if (status === 'active' && paidUntil) {
    const graceEnds =
      new Date(paidUntil).getTime() + BILLING_GRACE_DAYS * 24 * 60 * 60 * 1000;
    if (Number.isFinite(graceEnds) && graceEnds < now.getTime())
      status = 'expired';
  }

  return {
    plan: asPlan(raw.plan) || (status === 'trial' ? 'trial' : 'custom'),
    status,
    trialEndsAt,
    paidUntil,
    notes: typeof raw.notes === 'string' ? raw.notes : undefined,
    daysRemaining: status === 'trial' ? remaining : remaining,
    hoursRemaining: status === 'trial' ? hoursRemaining : hoursRemaining,
    trialStartsOnWhatsApp:
      status === 'trial' && !trialEndsAt && raw.trialStartsOnWhatsApp === true,
    trialStartedAt:
      typeof raw.trialStartedAt === 'string' && raw.trialStartedAt
        ? raw.trialStartedAt
        : null,
    trialDays: cleanTrialDays(raw.trialDays),
  };
}

function cleanTrialDays(raw: unknown): number | null {
  const n = Number(raw);
  return raw != null && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

export function isSubscriptionLocked(sub: OrgSubscription): boolean {
  return (
    sub.status === 'expired' ||
    sub.status === 'suspended' ||
    sub.status === 'pending_payment'
  );
}

export function parseOrgOnboarding(
  settings: Record<string, any> | null | undefined,
): OrgOnboardingState {
  const raw = settings?.onboarding;
  if (!raw || typeof raw !== 'object') return {};
  return {
    skippedAt: typeof raw.skippedAt === 'string' ? raw.skippedAt : undefined,
    completedAt:
      typeof raw.completedAt === 'string' ? raw.completedAt : undefined,
    dismissedSteps: Array.isArray(raw.dismissedSteps)
      ? raw.dismissedSteps.map(String)
      : undefined,
  };
}

export function parseUserOnboarding(
  profile: Record<string, any> | null | undefined,
): UserOnboardingState {
  const raw = profile?.onboarding;
  if (!raw || typeof raw !== 'object') return {};
  return {
    completedAt:
      typeof raw.completedAt === 'string' ? raw.completedAt : undefined,
    dismissedSteps: Array.isArray(raw.dismissedSteps)
      ? raw.dismissedSteps.map(String)
      : undefined,
    completedSteps: Array.isArray(raw.completedSteps)
      ? raw.completedSteps.map(String)
      : undefined,
  };
}

/**
 * Sign-ups before Nov 2026 got a 24-hour trial from the sign-up moment (still used by tools that
 * build a trial by hand). New sign-ups use the platform setting `signup_trial.trialDays`
 * (DEFAULT_SIGNUP_TRIAL_DAYS), counted from the first WhatsApp connect (buildWaitingTrialSettings).
 */
export const SIGNUP_TRIAL_DAYS = 1;

/** Default trial length for new sign-ups, counted from the first WhatsApp connect. */
export const DEFAULT_SIGNUP_TRIAL_DAYS = 7;
export const MIN_SIGNUP_TRIAL_DAYS = 1;
export const MAX_SIGNUP_TRIAL_DAYS = 60;

/** Days after sign-up when a waiting trial starts anyway (no chat channel connected yet). 0 = never. */
export const DEFAULT_TRIAL_START_AFTER_DAYS = 3;
export const MAX_TRIAL_START_AFTER_DAYS = 30;

/** Platform setting value → whole days 0-30 (default 3). */
export function clampTrialStartAfterDays(raw: unknown): number {
  const n = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(n))
    return DEFAULT_TRIAL_START_AFTER_DAYS;
  return Math.min(MAX_TRIAL_START_AFTER_DAYS, Math.max(0, Math.floor(n)));
}

/** Platform setting value → a whole number of days in range (default 7). */
export function clampSignupTrialDays(raw: unknown): number {
  const n = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(n))
    return DEFAULT_SIGNUP_TRIAL_DAYS;
  return Math.min(
    MAX_SIGNUP_TRIAL_DAYS,
    Math.max(MIN_SIGNUP_TRIAL_DAYS, Math.floor(n)),
  );
}

/**
 * New sign-up: a trial whose clock has not started. It runs (unlocked) until the first WhatsApp
 * number connects; then startWaitingTrial sets trialEndsAt = connect time + trialDays.
 */
export function buildWaitingTrialSettings(opts: {
  trialDays: number;
  existing?: Record<string, any>;
}): Record<string, any> {
  return {
    ...(opts.existing || {}),
    subscription: {
      plan: 'trial',
      status: 'trial',
      trialEndsAt: null,
      trialStartsOnWhatsApp: true,
      trialDays: clampSignupTrialDays(opts.trialDays),
    },
  };
}

/** True when this org's trial still waits for its first WhatsApp connect. */
export function isWaitingTrial(
  settings: Record<string, any> | null | undefined,
): boolean {
  const raw = settings?.subscription;
  return Boolean(
    raw &&
    typeof raw === 'object' &&
    raw.trialStartsOnWhatsApp === true &&
    raw.status === 'trial' &&
    !raw.trialEndsAt,
  );
}

/**
 * The subscription block once the first WhatsApp number connected: the clock starts at `startedAt`.
 * Null when the org is not waiting (older orgs, paid, already started: never touched).
 */
export function startWaitingTrial(
  raw: Record<string, any> | null | undefined,
  startedAt: Date,
  fallbackDays: number = DEFAULT_SIGNUP_TRIAL_DAYS,
): Record<string, any> | null {
  if (!raw || !isWaitingTrial({ subscription: raw })) return null;
  const days =
    cleanTrialDays(raw.trialDays) ?? clampSignupTrialDays(fallbackDays);
  return {
    ...raw,
    trialDays: days,
    trialStartedAt: startedAt.toISOString(),
    trialEndsAt: new Date(
      startedAt.getTime() + days * 24 * 60 * 60 * 1000,
    ).toISOString(),
  };
}

export function buildTrialSettings(opts: {
  trialDays?: number;
  plan?: SubscriptionPlan;
  notes?: string;
  existing?: Record<string, any>;
}): Record<string, any> {
  const days =
    typeof opts.trialDays === 'number' && opts.trialDays > 0
      ? Math.floor(opts.trialDays)
      : 1;
  const trialEndsAt = new Date(
    Date.now() + days * 24 * 60 * 60 * 1000,
  ).toISOString();
  const plan = opts.plan || 'trial';
  return {
    ...(opts.existing || {}),
    subscription: {
      plan,
      status: plan === 'trial' ? 'trial' : 'active',
      trialEndsAt: plan === 'trial' ? trialEndsAt : null,
      notes: opts.notes,
    },
  };
}

export interface AdminSubscriptionChange {
  plan?: SubscriptionPlan;
  status?: SubscriptionStatus;
  /** Adds this many days of trial, counted from the current trial end when it is still ahead. */
  trialDays?: number;
  notes?: string;
}

/**
 * Super admin change to settings.subscription. Keeps fields it does not touch (billing's
 * paidUntil and the like). Throws an Error with a readable message on a change that
 * would leave the workspace in a broken state.
 */
export function applyAdminSubscriptionChange(
  raw: Record<string, any> | null | undefined,
  change: AdminSubscriptionChange,
  now: Date = new Date(),
): Record<string, any> {
  const prev = raw && typeof raw === 'object' ? raw : {};
  // The same clock as the change itself (a trial ending today is still running until it ends).
  const current = resolveSubscription({ subscription: prev }, now);
  const next: Record<string, any> = { ...prev };
  if (change.notes !== undefined) next.notes = change.notes;

  if (change.trialDays && change.trialDays > 0) {
    const currentEnd = current.trialEndsAt
      ? new Date(current.trialEndsAt).getTime()
      : NaN;
    const base =
      current.status === 'trial' &&
      Number.isFinite(currentEnd) &&
      currentEnd > now.getTime()
        ? currentEnd
        : now.getTime();
    next.plan = 'trial';
    next.status = 'trial';
    next.trialEndsAt = new Date(
      base + change.trialDays * 24 * 60 * 60 * 1000,
    ).toISOString();
    return next;
  }

  const status = change.status ?? current.status;
  if (status === 'trial') {
    const end = current.trialEndsAt
      ? new Date(current.trialEndsAt).getTime()
      : NaN;
    if (!(Number.isFinite(end) && end > now.getTime())) {
      throw new Error('Pick how many days of trial to give.');
    }
    next.plan = 'trial';
    next.status = 'trial';
    return next;
  }

  if (status === 'active') {
    const plan = change.plan ?? current.plan;
    if (plan === 'trial') throw new Error('Pick a paid plan to activate.');
    // Switched on by hand: no trial clock and no old paid-until date that would lock it again.
    if (current.status !== 'active') next.paidUntil = null;
    next.plan = plan;
    next.status = 'active';
    next.trialEndsAt = null;
    return next;
  }

  if (change.plan) next.plan = change.plan;
  if (status === 'expired') {
    // Ended by hand: a trial end still ahead would keep showing days left.
    const end =
      typeof prev.trialEndsAt === 'string'
        ? new Date(prev.trialEndsAt).getTime()
        : NaN;
    if (
      current.status === 'trial' ||
      (Number.isFinite(end) && end > now.getTime())
    ) {
      next.trialEndsAt = now.toISOString();
      next.trialStartsOnWhatsApp = false;
    }
  }
  next.status = status;
  return next;
}

/** Website sign-up: the workspace exists but stays locked until the owner pays for a plan. */
export function buildAwaitingPaymentSettings(
  existing?: Record<string, any>,
): Record<string, any> {
  return {
    ...(existing || {}),
    subscription: {
      plan: 'trial',
      status: 'pending_payment',
      trialEndsAt: null,
    },
  };
}

export function timezoneFromSettings(
  settings: Record<string, any> | null | undefined,
): string {
  const tz = settings?.timezone || settings?.businessHours?.timezone || '';
  return typeof tz === 'string' ? tz.trim() : '';
}

export type OnboardingSummary = {
  orgComplete: boolean;
  orgSkipped: boolean;
  userComplete: boolean;
  needsOrgSetup: boolean;
  needsUserTour: boolean;
  /** New sign-up: the owner has not filled the "Your Business" form yet (shown first, cannot be skipped). */
  needsBusinessBrief: boolean;
  locked: boolean;
};

export function buildOnboardingSummary(opts: {
  role: string | null | undefined;
  orgOnboarding: OrgOnboardingState;
  userOnboarding: UserOnboardingState;
  orgCompleteComputed: boolean;
  subscription: OrgSubscription;
  /** organizations.settings.signupBrief: `required` is set when the org signs up. */
  signupBrief?: { required?: boolean; submittedAt?: string } | null;
}): OnboardingSummary {
  const role = (opts.role || '').toLowerCase();
  const isOwnerAdmin = role === 'owner' || role === 'admin';
  const orgSkipped = Boolean(opts.orgOnboarding.skippedAt);
  const orgComplete =
    Boolean(opts.orgOnboarding.completedAt) || opts.orgCompleteComputed;
  const completedSteps = new Set([
    ...(opts.userOnboarding.completedSteps || []),
    ...(opts.userOnboarding.dismissedSteps || []),
  ]);
  const coreTourDone = [
    'welcome',
    'notifications',
    'inbox_tour',
    'agent_profile',
  ].every((id) => completedSteps.has(id));
  const userComplete = Boolean(opts.userOnboarding.completedAt) || coreTourDone;
  return {
    orgComplete,
    orgSkipped,
    userComplete,
    needsOrgSetup: isOwnerAdmin && !orgComplete && !orgSkipped,
    needsUserTour:
      !isOwnerAdmin &&
      role !== '' &&
      !userComplete &&
      !orgComplete &&
      !orgSkipped,
    needsBusinessBrief:
      isOwnerAdmin &&
      opts.signupBrief?.required === true &&
      !opts.signupBrief?.submittedAt,
    locked: isSubscriptionLocked(opts.subscription),
  };
}
