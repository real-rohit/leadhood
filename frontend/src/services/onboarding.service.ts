import { api } from '@/utils/api';

export type SubscriptionPlan = 'trial' | 'starter' | 'growth' | 'business' | 'custom';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended' | 'pending_payment';

export interface OrgSubscription {
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  trialEndsAt: string | null;
  /** Paid online plans: access runs to this date (plus a few grace days). */
  paidUntil?: string | null;
  notes?: string;
  daysRemaining: number | null;
  hoursRemaining?: number | null;
  /** New sign-ups: the trial clock waits for the first WhatsApp connect (trialEndsAt null until then). */
  trialStartsOnWhatsApp?: boolean;
  /** When the first WhatsApp number connected (null while waiting / older workspaces). */
  trialStartedAt?: string | null;
  /** Trial length given at sign-up, in days. */
  trialDays?: number | null;
}

export interface OnboardingSummary {
  orgComplete: boolean;
  orgSkipped: boolean;
  userComplete: boolean;
  needsOrgSetup: boolean;
  needsUserTour: boolean;
  /** New sign-up: the "Your Business" form has not been submitted yet. */
  needsBusinessBrief?: boolean;
  locked: boolean;
}

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  done: boolean;
  required: boolean;
  href: string;
  platform: 'web' | 'mobile' | 'both';
  /** Owner flow: 'connect' unlocks the CRM, 'setup' cards are done through the connected AI. */
  group?: 'connect' | 'setup';
  /** Prompt the owner pastes into their MCP-connected AI. */
  prompt?: string;
  /** i18n keys (`webOnboarding.steps.<id>.title` / `.desc`); title/description are the English fallback. */
  titleKey?: string;
  descKey?: string;
  /** Checklist v2 (new workspaces): when to do it, rough minutes, why it matters, hidden from the list. */
  stage?: ChecklistStage;
  minutes?: number;
  why?: string;
  whyKey?: string;
  hidden?: boolean;
}

export type ChecklistStage = 'basics' | 'today' | 'this_week' | 'later';

export interface ChecklistGroup {
  id: ChecklistStage;
  title: string;
  titleKey: string;
  stepIds: string[];
  done: number;
  total: number;
  minutesLeft: number;
}

/** Trial as the checklist shows it: waiting = starts when WhatsApp connects. */
export interface ChecklistTrial {
  state: 'waiting' | 'running' | 'ended' | 'none';
  endsAt: string | null;
  daysLeft: number | null;
  hoursLeft: number | null;
  days: number | null;
}

export interface OnboardingStatus {
  role: string;
  steps: OnboardingStep[];
  subscription: OrgSubscription;
  orgComplete: boolean;
  orgSkipped: boolean;
  userComplete: boolean;
  needsOrgSetup: boolean;
  needsUserTour: boolean;
  companyName?: string;
  timezone?: string;
  /** 2 = new workspaces: grouped checklist (groups + trial below). Absent = the old checklist. */
  checklistVersion?: 2;
  groups?: ChecklistGroup[];
  trial?: ChecklistTrial;
}

/** Body `features` of POST /onboarding/signup-brief (schema: the onb-p1 note; mobile sends the same). */
export type SignupFeaturesPayload = {
  chosen: ('bot' | 'leads' | 'quotes' | 'work' | 'marketing')[];
  leads?: { sources: string[]; stages: string[]; gap?: string; handlers?: string; handlerNames?: string[]; lost?: string };
  quotes?: { catalog?: string; gst?: string; gstin?: string; quoteBy?: string };
  work?: { steps: string[]; stuck: string[]; updaters: string[]; now?: string; reports: string[]; reportTime?: string };
};

/** What the save did with the chosen features; the work flow waits for the owner's yes. */
export type SignupBriefResult = {
  /** How many questions were left for later ("Finish later"). */
  skipped?: number;
  ok: boolean;
  features?: {
    applied: Record<string, string>;
    workPreview: { forms?: { name: string; fields: string[] }[]; chains?: { name: string; steps: string[] }[] } | null;
  };
};

export const OnboardingService = {
  getStatus: () => api.get<OnboardingStatus>('/onboarding/status'),
  completeStep: (id: string) =>
    api.post<OnboardingStatus>(`/onboarding/steps/${id}/complete`),
  skip: () => api.post<OnboardingStatus>('/onboarding/skip'),
  dismiss: () => api.post<{ ok: boolean }>('/onboarding/dismiss'),
  completeTour: () => api.post<OnboardingStatus>('/onboarding/complete-tour'),
  saveSignupBrief: (body: {
    name: string;
    companyName: string;
    website?: string;
    /** May be empty only when its key is in `skipped`. */
    about?: string;
    customers?: string;
    problem?: string;
    /** Type of business (English label) from the step-by-step questions. */
    industry?: string;
    /** Every other answer: the question in English and the answer as given. */
    answers?: { key: string; question: string; answer: string }[];
    /** "What should Leadhood do for you?": chosen features + their setup answers (codes / English labels). */
    features?: SignupFeaturesPayload;
    /** Questions left for later ("Finish later"): a checklist item, and Veda asks them in the setup chat. */
    skipped?: { key: string; question: string }[];
    /** The browser's time zone; the backend keeps it only while the org has none. */
    timezone?: string;
  }) => api.post<SignupBriefResult>('/onboarding/signup-brief', body),
  /** The owner said yes to the work-flow preview: make the forms and the chain now. */
  applySignupWorkFlow: () => api.post<{ ok: boolean; applied: boolean }>('/onboarding/signup-brief/work-flow', { confirm: true }),
  saveCompanyProfile: (body: { companyName?: string; timezone?: string }) =>
    api.post<{ ok: boolean }>('/onboarding/company-profile', body),
};
