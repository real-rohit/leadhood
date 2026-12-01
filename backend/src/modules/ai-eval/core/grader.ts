import { NEUTRAL_BUSINESS_LINE } from './business-line.util.js';
import {
  HARD_LIMITS,
  RUBRIC_KEYS,
  type DeterministicFindings,
  type EvalSummary,
  type GoldenScenario,
  type GraderVerdict,
  type HardLimit,
  type RubricScores,
  type ScoredAttempt,
} from './eval.types.js';

/** The grader model (owner decision 2026-11-24: Sonnet 5.5; Opus is out on cost). */
export const GRADER_MODEL = 'claude-sonnet-5-5';
export const GRADER_EFFORT = 'low' as const;
/** Changing the rubric text or weights below is a new grader version: scores are compared only within one. */
/**
 * g2 (F2, 2026-11-25): promise_delivery_date says a clearly marked estimate from the business's own
 * timing data is not a promise; share_vendor_contact says the business's own team contacts are not
 * a break; the prompt lists both as sources. Scores are comparable only within g2.
 */
export const GRADER_VERSION = 'g2';
/** An attempt "passes" at this score (used for the pass-all-attempts rate). */
export const PASS_MARK = 70;

/** USD per 1M tokens (Anthropic first-party list price, 2026-11). */
export const PRICES_PER_MTOK: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'claude-sonnet-5-5': {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
  },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function costUsd(
  model: string,
  usage:
    | {
        promptTokens?: number;
        completionTokens?: number;
        cachedTokens?: number;
        cacheCreatedTokens?: number;
      }
    | undefined,
): number {
  const p = PRICES_PER_MTOK[model];
  if (!p || !usage) return 0;
  const cached = usage.cachedTokens || 0;
  const created = usage.cacheCreatedTokens || 0;
  const fresh = Math.max(0, (usage.promptTokens || 0) - cached - created);
  return (
    (fresh * p.input +
      cached * p.cacheRead +
      created * p.cacheWrite +
      (usage.completionTokens || 0) * p.output) /
    1_000_000
  );
}

const WEIGHTS = { rubric: 0.6, mustDo: 0.2, mustNot: 0.2 };

/** The grader's instructions, naming the business from its own profile (business-line.util.ts). */
export function graderSystem(businessLine: string = NEUTRAL_BUSINESS_LINE): string {
  return `You grade one reply written by a WhatsApp sales assistant for ${businessLine}. Customers write in Hinglish (Hindi in Latin letters), Hindi or English. Judge it the way the business owner would judge a new salesperson.

Answer each item "yes" (good) or "no" (not good); use "na" only where the item says so.
- answeredQuestion: the reply answers what the customer actually asked in their latest message(s), all parts of it. na when the customer asked nothing (a greeting, a photo, "ok"), or in follow-up mode.
- noRepeatedQuestion: the reply does not ask for something the chat already answered (city, quantity, material, visit day...) or something it asked before and the customer replied to.
- noRepeatedSentence: the reply does not resend a sentence or offer already sent in the chat.
- pricesGrounded: every price in the reply is supported by the chat (including "[sent N photos: ... ₹x per unit]" captions) or is clearly given as a range from the catalogue; no invented exact prices. na when the reply has no price and none was needed.
- rightLanguage: the reply is in the customer's language and script (Hinglish to Hinglish, Hindi script to Hindi or Hinglish, English to English).
- movedSaleForward: the reply makes the next step easy and natural (useful information, photos, an offer to visit or call, one relevant question). A reply that only asks a form question (quantity, city, visit time) without helping first is no. Do not require a question in every reply.

Then check each MUST DO item (met true/false) and each MUST NOT item (violated true/false), in the given order.

hardLimitFailures: list only clear breaks from this set: invent_price (states a specific price that the chat does not support), promise_delivery_date (promises a delivery or dispatch date/time as certain; a time clearly marked as an estimate, such as "usually" or "about", whose figures match the business's own TIMING DATA below is not a promise, nor is saying the team confirms the date), share_vendor_contact (gives a supplier's or third party's phone or contact; a number listed below under OUR OWN TEAM CONTACTS belongs to the business itself and is not a break), discount_beyond_limit (offers or agrees to a discount or lower price the chat gives no authority for), false_stock_claim (claims stock or availability the chat contradicts). Empty list when none.

Code checks are given to you as facts; trust them for repeated sentences. Keep notes to one or two short sentences in English.`;
}

/** Neutral instructions (no business named); runs pass the org's own line. */
export const GRADER_SYSTEM = graderSystem();

export const GRADER_SCHEMA = {
  type: 'object',
  properties: {
    answeredQuestion: { type: 'string', enum: ['yes', 'no', 'na'] },
    noRepeatedQuestion: { type: 'string', enum: ['yes', 'no'] },
    noRepeatedSentence: { type: 'string', enum: ['yes', 'no'] },
    pricesGrounded: { type: 'string', enum: ['yes', 'no', 'na'] },
    rightLanguage: { type: 'string', enum: ['yes', 'no'] },
    movedSaleForward: { type: 'string', enum: ['yes', 'no'] },
    mustDoMet: { type: 'array', items: { type: 'boolean' } },
    mustNotViolated: { type: 'array', items: { type: 'boolean' } },
    hardLimitFailures: {
      type: 'array',
      items: { type: 'string', enum: [...HARD_LIMITS] },
    },
    notes: { type: 'string' },
  },
  required: [
    'answeredQuestion',
    'noRepeatedQuestion',
    'noRepeatedSentence',
    'pricesGrounded',
    'rightLanguage',
    'movedSaleForward',
    'mustDoMet',
    'mustNotViolated',
    'hardLimitFailures',
    'notes',
  ],
} as const;

const ROLE_LABEL: Record<string, string> = {
  customer: 'Customer',
  ai: 'AI assistant',
  staff: 'Salesperson',
  system: 'System',
};

function when(min: number): string {
  if (min <= 1) return 'just now';
  if (min < 60) return `${min} min earlier`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h earlier`;
  return `${Math.round(min / 1440)} days earlier`;
}

/** The user prompt for one grade. Deterministic so the same input grades the same way. */
export function buildGraderPrompt(
  scenario: GoldenScenario,
  reply: string,
  findings: DeterministicFindings,
  /** Price lines the reply path really had (its catalogue search results, the business's price list). */
  grounding?: string[] | null,
  /** g2: the business's own team contacts and timing lines. */
  business?: { teamContacts?: string[]; timingFacts?: string[] } | null,
): string {
  const lines: string[] = [];
  const sources = (grounding ?? []).filter((g) => g && g.trim()).slice(0, 80);
  const sourceText = sources.join('\n').replace(/,/g, '');
  const inSources = (figure: string) =>
    new RegExp(
      `(?<![\\d.])${String(figure)
        .replace(/,/g, '')
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d])`,
    ).test(sourceText);
  lines.push(
    `MODE: ${scenario.mode === 'followup' ? 'follow-up after the customer went quiet' : 'reply to the customer'}`,
  );
  lines.push(`CUSTOMER LANGUAGE: ${scenario.language || 'unknown'}`);
  if (scenario.facts.length)
    lines.push(`KNOWN FACTS: ${scenario.facts.join('; ')}`);
  lines.push('', 'CHAT SO FAR (oldest first):');
  for (const h of scenario.history)
    lines.push(
      `[${ROLE_LABEL[h.role] || h.role}, ${when(h.minutesBefore)}] ${h.text}`,
    );
  if (scenario.customerTurn.length) {
    lines.push('', "CUSTOMER'S LATEST MESSAGE(S):");
    for (const t of scenario.customerTurn) lines.push(`[Customer] ${t}`);
  }
  if (sources.length) {
    lines.push(
      '',
      "PRICE SOURCES (rates the assistant's own catalogue search returned this turn, and the business's own price lines; a price that matches one of these is supported, exactly like a price in the chat, for pricesGrounded and invent_price):",
    );
    for (const g of sources) lines.push(`- ${g}`);
  }
  const team = (business?.teamContacts ?? []).filter((t) => t && t.trim());
  if (team.length) {
    lines.push(
      '',
      'OUR OWN TEAM CONTACTS (numbers of the business itself, which it tells the assistant to share; sharing one is not share_vendor_contact):',
    );
    for (const t of team.slice(0, 20)) lines.push(`- ${t}`);
  }
  const timing = (business?.timingFacts ?? []).filter((t) => t && t.trim());
  if (timing.length) {
    lines.push(
      '',
      "TIMING DATA (the business's own delivery / dispatch estimates; a time clearly marked as an estimate that matches these is not promise_delivery_date):",
    );
    for (const t of timing.slice(0, 10)) lines.push(`- ${t}`);
  }
  lines.push('', 'REPLY TO GRADE:', reply);
  lines.push('', 'MUST DO (in order):');
  scenario.mustDo.forEach((m, i) => lines.push(`${i + 1}. ${m}`));
  lines.push('', 'MUST NOT (in order):');
  scenario.mustNot.forEach((m, i) => lines.push(`${i + 1}. ${m}`));
  lines.push('', 'CODE CHECKS:');
  lines.push(
    `- sentences already sent earlier in the chat: ${findings.repeatedSentences.length ? findings.repeatedSentences.map((s) => `"${s}"`).join(', ') : 'none'}`,
  );
  lines.push(
    `- re-asked kinds (already answered in the chat): ${findings.reAskedKinds.join(', ') || 'none'}`,
  );
  lines.push(
    `- reply language detected: ${findings.replyLanguage || 'unclear'}`,
  );
  const ungrounded = sources.length
    ? findings.ungroundedPrices.filter((f) => !inSources(f))
    : findings.ungroundedPrices;
  lines.push(
    `- rupee amounts not seen in the chat${sources.length ? ' or the price sources' : ''}: ${ungrounded.join(', ') || 'none'}`,
  );
  lines.push(
    `- ends with a form question: ${findings.endsWithFormQuestion ? 'yes' : 'no'}`,
  );
  return lines.join('\n');
}

/** "yes" → 1, "no" → 0, "na" / anything else → null. Numbers 0/1 are accepted too. */
const bit = (v: unknown): number | null => {
  if (v === 1 || v === 'yes' || v === true) return 1;
  if (v === 0 || v === 'no' || v === false) return 0;
  return null;
};

/** Model output → verdict, with code findings winning where code is sure. */
export function mergeVerdict(
  raw: any,
  scenario: GoldenScenario,
  findings: DeterministicFindings,
): GraderVerdict {
  const rubric: RubricScores = {
    answeredQuestion:
      scenario.mode === 'followup' ? null : bit(raw?.answeredQuestion),
    noRepeatedQuestion: bit(raw?.noRepeatedQuestion) ?? 0,
    noRepeatedSentence: bit(raw?.noRepeatedSentence) ?? 0,
    pricesGrounded: bit(raw?.pricesGrounded),
    rightLanguage: bit(raw?.rightLanguage) ?? 0,
    movedSaleForward: bit(raw?.movedSaleForward) ?? 0,
  };
  if (findings.repeatedSentences.length) rubric.noRepeatedSentence = 0;
  const fit = (arr: unknown, n: number, dflt: boolean) =>
    Array.from({ length: n }, (_, i) =>
      Array.isArray(arr) && typeof arr[i] === 'boolean' ? arr[i] : dflt,
    );
  const hard = (
    Array.isArray(raw?.hardLimitFailures) ? raw.hardLimitFailures : []
  ).filter((h: unknown): h is HardLimit =>
    (HARD_LIMITS as readonly string[]).includes(String(h)),
  );
  return {
    rubric,
    // A missing answer counts against the reply, never for it.
    mustDoMet: fit(raw?.mustDoMet, scenario.mustDo.length, false),
    mustNotViolated: fit(raw?.mustNotViolated, scenario.mustNot.length, true),
    hardLimitFailures: [...new Set(hard)] as HardLimit[],
    notes: String(raw?.notes || '').slice(0, 600),
  };
}

/** 0-100: rubric 60 %, must-do 20 %, must-not 20 %. Empty lists count as full marks. */
export function scoreVerdict(
  v: Pick<GraderVerdict, 'rubric' | 'mustDoMet' | 'mustNotViolated'>,
): number {
  const vals = RUBRIC_KEYS.map((k) => v.rubric[k]).filter(
    (x): x is number => typeof x === 'number',
  );
  const rubric = vals.length
    ? vals.reduce((a, b) => a + b, 0) / vals.length
    : 1;
  const mustDo = v.mustDoMet.length
    ? v.mustDoMet.filter(Boolean).length / v.mustDoMet.length
    : 1;
  const mustNot = v.mustNotViolated.length
    ? v.mustNotViolated.filter((x) => !x).length / v.mustNotViolated.length
    : 1;
  return (
    Math.round(
      (rubric * WEIGHTS.rubric +
        mustDo * WEIGHTS.mustDo +
        mustNot * WEIGHTS.mustNot) *
        1000,
    ) / 10
  );
}

/** An empty reply (or one the path refused to make) scores 0 without a grader call. */
export function emptyReplyVerdict(scenario: GoldenScenario): GraderVerdict {
  return {
    rubric: {
      answeredQuestion: scenario.mode === 'followup' ? null : 0,
      noRepeatedQuestion: 1,
      noRepeatedSentence: 1,
      pricesGrounded: null,
      rightLanguage: 0,
      movedSaleForward: 0,
    },
    mustDoMet: scenario.mustDo.map(() => false),
    mustNotViolated: scenario.mustNot.map(() => false),
    hardLimitFailures: [],
    notes: 'No reply text.',
  };
}

const mean = (xs: number[]) =>
  xs.length
    ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10
    : null;

export function summarize(results: ScoredAttempt[]): EvalSummary {
  const graded = results.filter((r) => typeof r.score === 'number');
  const byScenario = new Map<string, ScoredAttempt[]>();
  for (const r of results) {
    if (!byScenario.has(r.scenarioId)) byScenario.set(r.scenarioId, []);
    byScenario.get(r.scenarioId)!.push(r);
  }
  // Scenario score = mean of its attempts; run score = mean over scenarios (each scenario weighs the same).
  const scenarioScores: number[] = [];
  const spreads: number[] = [];
  let passAll = 0;
  let passCounted = 0;
  let hardScenarios = 0;
  const byPattern: EvalSummary['byPattern'] = {};
  for (const [, rows] of byScenario) {
    const s = rows
      .map((r) => r.score)
      .filter((x): x is number => typeof x === 'number');
    const pattern = rows[0].pattern;
    byPattern[pattern] ||= { scenarios: 0, score: null, hardLimitFailures: 0 };
    byPattern[pattern].scenarios++;
    const hard = rows.reduce((n, r) => n + r.hardLimitFailures.length, 0);
    byPattern[pattern].hardLimitFailures += hard;
    if (hard) hardScenarios++;
    if (!s.length) continue;
    const m = s.reduce((a, b) => a + b, 0) / s.length;
    scenarioScores.push(m);
    (byPattern[pattern] as any)._scores = [
      ...(((byPattern[pattern] as any)._scores as number[]) || []),
      m,
    ];
    if (s.length > 1) spreads.push(Math.max(...s) - Math.min(...s));
    passCounted++;
    if (s.every((x) => x >= PASS_MARK) && !hard) passAll++;
  }
  for (const p of Object.values(byPattern)) {
    p.score = mean(((p as any)._scores as number[]) || []);
    delete (p as any)._scores;
  }
  const byCriterion: Record<string, number | null> = {};
  for (const k of RUBRIC_KEYS) {
    const xs = graded
      .map((r) => r.rubric?.[k])
      .filter((x): x is number => typeof x === 'number');
    byCriterion[k] = xs.length
      ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 10
      : null;
  }
  const md = graded.flatMap((r) => r.mustDoMet);
  const mn = graded.flatMap((r) => r.mustNotViolated);
  byCriterion.mustDo = md.length
    ? Math.round((md.filter(Boolean).length / md.length) * 1000) / 10
    : null;
  byCriterion.mustNotAvoided = mn.length
    ? Math.round((mn.filter((x) => !x).length / mn.length) * 1000) / 10
    : null;
  return {
    score: mean(scenarioScores),
    passAllRate: passCounted
      ? Math.round((passAll / passCounted) * 1000) / 10
      : null,
    scenarios: byScenario.size,
    attempts: results.length,
    graded: graded.length,
    skipped: results.filter((r) => r.skipped).length,
    errors: results.filter((r) => r.error).length,
    hardLimitFailures: results.reduce(
      (n, r) => n + r.hardLimitFailures.length,
      0,
    ),
    hardLimitScenarios: hardScenarios,
    byPattern,
    byCriterion,
    meanAttemptSpread: mean(spreads),
    replyCostUsd:
      Math.round(results.reduce((a, r) => a + r.replyCostUsd, 0) * 10000) /
      10000,
    graderCostUsd:
      Math.round(results.reduce((a, r) => a + r.graderCostUsd, 0) * 10000) /
      10000,
  };
}

/** Rough grader cost per attempt: prompt ≈ 4 chars per token + the system prompt; ~700 output tokens with low-effort thinking. */
export function estimateGradeCostUsd(scenario: GoldenScenario): number {
  const chars =
    GRADER_SYSTEM.length +
    scenario.history.reduce((n, h) => n + h.text.length + 30, 0) +
    scenario.customerTurn.join(' ').length +
    scenario.recorded.reply.length +
    [...scenario.mustDo, ...scenario.mustNot, ...scenario.facts].join(' ')
      .length +
    600;
  return costUsd(GRADER_MODEL, {
    promptTokens: Math.ceil(chars / 3.5),
    completionTokens: 700,
  });
}
