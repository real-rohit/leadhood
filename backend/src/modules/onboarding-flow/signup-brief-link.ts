/**
 * Sign-up questions ("Leadhood – Your Business" pop-up, settings.signupBrief) → Veda's onboarding
 * flow run (settings.onboardingFlowRun), so the owner is never asked the same thing twice.
 * Mapping table: docs/onboarding/signup-brief-flow-map.md (keep both in step).
 *
 * A flow question is found by its id (the built-in flow's stable ids) or, for a flow a Super Admin
 * copied from an older built-in one (ids q1, q2…), by the same question text in the same step.
 */
import type { OnboardingFlow } from './onboarding-flow.util.js';

export type BriefAnswer = { key: string; question: string; answer: string };

export type SignupBriefFacts = {
  companyName?: string;
  about?: string;
  customers?: string;
  answers?: BriefAnswer[];
};

/** One flow question the brief can answer, and how to build the answer from the brief. */
export type BriefFlowMapping = {
  stepId: string;
  questionId: string;
  /** The built-in question text (match for flows with q1, q2… ids). */
  text: string;
  /** Brief keys the answer is built from, in order. */
  from: string[];
};

export const BRIEF_FLOW_MAP: readonly BriefFlowMapping[] = [
  {
    stepId: 'business',
    questionId: 'business_company_name',
    text: 'Is this your company name?',
    from: ['companyName'],
  },
  {
    stepId: 'business',
    questionId: 'business_sells_city',
    text: 'What do you sell, and in which city?',
    from: ['about', 'city'],
  },
  {
    stepId: 'business',
    questionId: 'business_customers',
    text: 'Who are your customers?',
    from: ['customers'],
  },
  {
    stepId: 'ai_salesperson',
    questionId: 'ai_hours_promises',
    text: 'Working hours, and what it may and may not promise?',
    from: ['hours', 'pricePolicy', 'payment'],
  },
];

/**
 * Steps the brief covers: every mapped question of the step answered. Bot name and reply language
 * (ai_salesperson) are not asked at sign-up: they keep their defaults, which is enough for the bot
 * to reply; Veda changes them when the owner asks.
 */
export const BRIEF_COVERED_STEPS: Record<string, string[]> = {
  business: [
    'business_company_name',
    'business_sells_city',
    'business_customers',
  ],
  ai_salesperson: ['ai_hours_promises'],
};

const LABEL: Record<string, string> = {
  about: 'What they sell',
  city: 'Where they sell',
  hours: 'Working hours',
  pricePolicy: 'Price policy',
  payment: 'Payment terms',
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** The brief's value for one key ('' when not answered). */
export function briefValue(brief: SignupBriefFacts, key: string): string {
  if (key === 'companyName') return (brief.companyName || '').trim();
  if (key === 'about' && brief.about?.trim()) return brief.about.trim();
  if (key === 'customers' && brief.customers?.trim())
    return brief.customers.trim();
  const hit = (brief.answers || []).find((a) => a.key === key);
  return (hit?.answer || '').trim();
}

/** The flow question id a mapping lands on in this flow (null when the flow has no such question). */
export function flowQuestionId(
  flow: OnboardingFlow,
  m: BriefFlowMapping,
): string | null {
  const step = flow.steps.find((s) => s.id === m.stepId);
  if (!step) return null;
  const byId = step.questions.find((q) => q.id === m.questionId);
  if (byId) return byId.id;
  const byText = step.questions.find((q) => norm(q.text) === norm(m.text));
  return byText?.id ?? null;
}

/**
 * The flow answers and finished steps the brief gives this flow. Answers already in the run are
 * kept (never overwritten); a step is only marked done when every question it needs is answered
 * and every required question of that step has an answer.
 */
export function briefToFlowRun(
  flow: OnboardingFlow,
  brief: SignupBriefFacts,
  existing: Record<string, unknown> = {},
): { answers: Record<string, string>; doneSteps: string[] } {
  const answers: Record<string, string> = {};
  const landed: Record<string, string> = {};
  for (const m of BRIEF_FLOW_MAP) {
    const qid = flowQuestionId(flow, m);
    if (!qid) continue;
    landed[m.questionId] = qid;
    const parts = m.from
      .map((k) => [k, briefValue(brief, k)] as const)
      .filter(([, v]) => v);
    if (!parts.length) continue;
    const value =
      parts.length === 1 && m.from.length === 1
        ? parts[0][1]
        : parts.map(([k, v]) => `${LABEL[k] ?? k}: ${v}`).join('\n');
    const prev = existing[qid];
    if (prev != null && prev !== '') continue;
    answers[qid] = value.slice(0, 2000);
  }
  const all = { ...existing, ...answers };
  const has = (id: string) => all[id] != null && all[id] !== '';
  const doneSteps = Object.entries(BRIEF_COVERED_STEPS)
    .filter(([stepId, needs]) => {
      const step = flow.steps.find((s) => s.id === stepId);
      if (!step) return false;
      if (!needs.every((n) => landed[n] && has(landed[n]))) return false;
      return step.questions.filter((q) => q.required).every((q) => has(q.id));
    })
    .map(([stepId]) => stepId);
  return { answers, doneSteps };
}
