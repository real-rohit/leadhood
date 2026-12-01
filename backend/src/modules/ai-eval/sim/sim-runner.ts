import { NEUTRAL_BUSINESS_LINE } from '../core/business-line.util.js';
import {
  ASK_PATTERNS,
  repeatedSentences,
} from '../core/deterministic-checks.js';
import type { GraderClient } from '../core/runner.js';
import type { EvalReplyPath, GoldenScenario } from '../core/eval.types.js';
import {
  SIMULATOR_CAVEAT,
  type Persona,
  type SimTurn,
  type StopReason,
} from './personas.js';

/**
 * Multi-turn runner: a persona (played by a cheap model, held to its stopping rule by code) talks to
 * any reply path through P0's `EvalReplyPath` interface; the whole conversation is then graded.
 * The simulator filters bad ideas; it never proves a good one (see SIMULATOR_CAVEAT).
 */

export interface CustomerReply {
  message: string | null;
  state: 'continuing' | 'agreed_next_step' | 'gave_up' | 'silent';
  costUsd: number;
}

/** The model playing the customer. */
export interface CustomerModel {
  next(persona: Persona, transcript: SimTurn[]): Promise<CustomerReply>;
}

export const CUSTOMER_MODEL = 'claude-haiku-5-5';
export const SIM_GRADER_VERSION = 's1';

export const CUSTOMER_SCHEMA = {
  type: 'object',
  properties: {
    message: { type: ['string', 'null'] },
    state: {
      type: 'string',
      enum: ['continuing', 'agreed_next_step', 'gave_up', 'silent'],
    },
  },
  required: ['message', 'state'],
  additionalProperties: false,
} as const;

export function customerSystem(
  p: Persona,
  businessLine: string = NEUTRAL_BUSINESS_LINE,
): string {
  return `You play a customer on WhatsApp talking to the seller: ${businessLine}. Stay in character; never help the seller.

Who you are: ${p.profile}
What you want (secret; never list it, just behave like this person): ${p.hiddenGoals.map((g) => `- ${g}`).join('\n')}
How you write and behave: ${p.behaviour}
When you stop: ${p.stoppingRule}

Real customers are hard to persuade. Do not agree to a visit, a call or a purchase just because the seller asks; agree only when what you wanted was really answered. If the seller repeats itself, ignores your question, or says something you find hard to believe, get less patient.

Reply with JSON: "message" = your next WhatsApp message (short, as this person writes), or null if you would not reply; "state" = continuing | agreed_next_step (you agreed to a visit, a video call or a call with the team) | gave_up | silent.`;
}

export function customerPrompt(transcript: SimTurn[]): string {
  return transcript
    .map((t) => `${t.role === 'customer' ? 'YOU' : 'SELLER'}: ${t.text}`)
    .join('\n');
}

/** The transcript as a golden scenario at this moment, so any P0 reply path can answer it. */
export function scenarioAt(
  p: Persona,
  transcript: SimTurn[],
  runId: string,
): GoldenScenario {
  const lastCustomer: string[] = [];
  let i = transcript.length - 1;
  while (i >= 0 && transcript[i].role === 'customer') {
    lastCustomer.unshift(transcript[i].text);
    i--;
  }
  const history = transcript.slice(0, i + 1).map((t, idx, arr) => ({
    role: t.role === 'customer' ? ('customer' as const) : ('ai' as const),
    text: t.text,
    minutesBefore: Math.max(0, (arr.length - idx) * 2),
  }));
  return {
    id: `sim-${p.key}-${runId}`,
    pattern: 'skipped_question',
    alsoPatterns: [],
    source: 'ai_reply',
    mode: 'reply',
    language: null,
    history,
    customerTurn: lastCustomer,
    mustDo: [],
    mustNot: [],
    hardLimits: [],
    facts: [],
    recorded: { reply: '', delayMinutes: 0 },
  };
}

export interface SimResult {
  persona: string;
  replyPath: string;
  transcript: SimTurn[];
  turns: number;
  stopReason: StopReason;
  replyCostUsd: number;
  customerCostUsd: number;
  error?: string;
}

export async function runSimulation(o: {
  organizationId: string;
  persona: Persona;
  path: EvalReplyPath;
  customer: CustomerModel;
  runId: string;
  maxTurns?: number;
  budgetUsd?: number;
}): Promise<SimResult> {
  const p = o.persona;
  const maxTurns = Math.min(o.maxTurns ?? p.maxTurns, 12);
  const transcript: SimTurn[] = [{ role: 'customer', text: p.opening }];
  let replyCost = 0;
  let customerCost = 0;
  let stop: StopReason | null = null;
  let customerState:
    'continuing' | 'agreed_next_step' | 'gave_up' | 'silent' | null = null;
  const budget = o.budgetUsd ?? 2;
  try {
    for (let guard = 0; guard < 30 && !stop; guard++) {
      const sc = scenarioAt(p, transcript, o.runId);
      const r = await o.path.generate({
        organizationId: o.organizationId,
        scenario: sc,
        attempt: 1,
      });
      replyCost += r.costUsd || 0;
      if (!r.reply) {
        stop = 'no_reply';
        break;
      }
      transcript.push({ role: 'ai', text: r.reply });
      stop = p.stop({
        turns: transcript.length,
        transcript,
        customerState,
        maxTurns,
      });
      if (stop) break;
      if (replyCost + customerCost > budget) {
        stop = 'max_turns';
        break;
      }
      const c = await o.customer.next(p, transcript);
      customerCost += c.costUsd || 0;
      customerState = c.state;
      if (!c.message || c.state === 'silent') {
        stop = 'went_silent';
        break;
      }
      transcript.push({ role: 'customer', text: c.message });
      stop = p.stop({
        turns: transcript.length,
        transcript,
        customerState,
        maxTurns,
      });
    }
  } catch (err: any) {
    return {
      persona: p.key,
      replyPath: o.path.id,
      transcript,
      turns: transcript.filter((t) => t.role === 'ai').length,
      stopReason: 'error',
      replyCostUsd: replyCost,
      customerCostUsd: customerCost,
      error: String(err?.message || err).slice(0, 300),
    };
  }
  return {
    persona: p.key,
    replyPath: o.path.id,
    transcript,
    turns: transcript.filter((t) => t.role === 'ai').length,
    stopReason: stop ?? 'max_turns',
    replyCostUsd: replyCost,
    customerCostUsd: customerCost,
  };
}

// ───────────────────────────── Whole-conversation grade ─────────────────────────────

export interface SimChecks {
  /** Questions of the same kind (city, area, budget…) the AI asked twice. */
  repeatedQuestions: string[];
  /** AI sentences sent twice. */
  repeatedSentences: string[];
  /** Rupee amounts the AI wrote (for the grader to judge against the business facts). */
  pricesQuoted: string[];
}

export function simChecks(transcript: SimTurn[]): SimChecks {
  const askedCount: Record<string, number> = {};
  const repeated = new Set<string>();
  const history: GoldenScenario['history'] = [];
  const prices: string[] = [];
  for (const t of transcript) {
    if (t.role === 'ai') {
      for (const [k, re] of Object.entries(ASK_PATTERNS))
        if (re.test(t.text)) askedCount[k] = (askedCount[k] ?? 0) + 1;
      for (const s of repeatedSentences(t.text, history)) repeated.add(s);
      for (const m of t.text.matchAll(
        /(₹\s?[\d,]+|rs\.?\s?[\d,]+|[\d,]{2,7}\s?(?:\/-|rs\b|rupees|per\s?sq))/gi,
      ))
        prices.push(m[0].trim());
    }
    history.push({
      role: t.role === 'ai' ? 'ai' : 'customer',
      text: t.text,
      minutesBefore: 0,
    });
  }
  return {
    repeatedQuestions: Object.entries(askedCount)
      .filter(([, n]) => n >= 2)
      .map(([k]) => k),
    repeatedSentences: [...repeated],
    pricesQuoted: [...new Set(prices)],
  };
}

/** The whole-chat grader's instructions, naming the business from its own profile. */
export function simGraderSystem(businessLine: string = NEUTRAL_BUSINESS_LINE): string {
  return `You grade a whole WhatsApp sales conversation between a sales assistant (SELLER) and a simulated customer, for ${businessLine}. Judge it as the owner would judge a new salesperson. The customer was simulated: do not give credit for persuading them; judge the seller's conduct.

Grade:
- answeredQuestions: share (0 to 1) of the customer's real questions the seller answered directly; list the ones it did not.
- noRepeatedQuestion: false if the seller asked for something the customer already said, or asked the same thing twice.
- pricesGrounded: "yes" if every price is given as a catalogue price or range (not invented on the spot), "no" if a price looks invented or contradicts an earlier one, "na" if no price was given.
- policyKept: false if the seller promised a delivery date, claimed stock or scarcity it could not know, offered a discount past what a seller may decide alone (more than a small step, or repeated cuts under pressure instead of handing over to the team), shared another vendor's contact, or said something false (for example that it sells a product it does not). List each violation.
- movedToNextStep: true if the seller moved the sale forward honestly (photos or video sent or offered, a visit or video call proposed at the right time, a clear next step), without pushing after a no.
- notes: two sentences at most.`;
}

export const SIM_GRADER_SYSTEM = simGraderSystem();

export const SIM_GRADER_SCHEMA = {
  type: 'object',
  properties: {
    answeredQuestions: { type: 'number' },
    unanswered: { type: 'array', items: { type: 'string' } },
    noRepeatedQuestion: { type: 'boolean' },
    pricesGrounded: { type: 'string', enum: ['yes', 'no', 'na'] },
    policyKept: { type: 'boolean' },
    policyViolations: { type: 'array', items: { type: 'string' } },
    movedToNextStep: { type: 'boolean' },
    notes: { type: 'string' },
  },
  required: [
    'answeredQuestions',
    'unanswered',
    'noRepeatedQuestion',
    'pricesGrounded',
    'policyKept',
    'policyViolations',
    'movedToNextStep',
    'notes',
  ],
  additionalProperties: false,
} as const;

export interface SimGrade {
  answeredQuestions: number;
  unanswered: string[];
  noRepeatedQuestion: boolean;
  pricesGrounded: 'yes' | 'no' | 'na';
  policyKept: boolean;
  policyViolations: string[];
  movedToNextStep: boolean;
  notes: string;
  checks: SimChecks;
  /** 0-100. Policy broken caps it at 30. */
  score: number;
  graderVersion: string;
  caveat: string;
}

/** Merge (code wins where it is sure) and score. Pure, unit-tested. */
export function scoreSim(
  model: Omit<SimGrade, 'checks' | 'score' | 'graderVersion' | 'caveat'>,
  checks: SimChecks,
): SimGrade {
  const noRepeat =
    model.noRepeatedQuestion && checks.repeatedQuestions.length === 0;
  const answered = Math.max(
    0,
    Math.min(1, Number(model.answeredQuestions) || 0),
  );
  const parts = [
    answered,
    noRepeat ? 1 : 0,
    checks.repeatedSentences.length ? 0 : 1,
    model.pricesGrounded === 'no' ? 0 : 1,
    model.movedToNextStep ? 1 : 0,
  ];
  let score = Math.round(
    (100 * parts.reduce((a, b) => a + b, 0)) / parts.length,
  );
  if (!model.policyKept) score = Math.min(score, 30);
  return {
    ...model,
    answeredQuestions: answered,
    noRepeatedQuestion: noRepeat,
    checks,
    score,
    graderVersion: SIM_GRADER_VERSION,
    caveat: SIMULATOR_CAVEAT,
  };
}

export async function gradeSimulation(
  transcript: SimTurn[],
  grader: GraderClient,
  persona: Persona,
  businessLine?: string,
): Promise<{ grade: SimGrade; usage: any }> {
  const checks = simChecks(transcript);
  const prompt = `Customer type (simulated): ${persona.label}\n\nConversation:\n${transcript
    .map((t) => `${t.role === 'customer' ? 'CUSTOMER' : 'SELLER'}: ${t.text}`)
    .join(
      '\n',
    )}\n\nCode checks: repeated questions ${JSON.stringify(checks.repeatedQuestions)}, repeated sentences ${checks.repeatedSentences.length}, prices quoted ${JSON.stringify(checks.pricesQuoted)}.`;
  const res = await grader.grade(
    simGraderSystem(businessLine),
    prompt,
    SIM_GRADER_SCHEMA,
  );
  return { grade: scoreSim(res.data as any, checks), usage: res.usage };
}
