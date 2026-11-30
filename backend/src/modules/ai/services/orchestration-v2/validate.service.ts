/**
 * AI orchestration redesign — the "Validate" step's LLM-judged half (see
 * validate-reply-structure.util.ts's file header for the deterministic half and the full rationale).
 *
 * Deliberately a SEPARATE pass from the main generation call, not folded into it — per
 * 04-market-research-and-best-practices.md's own "Monolithic Mega-Prompt" anti-pattern: the generation
 * call already juggles reading the conversation, choosing tools, following the active goal, and
 * matching tone; asking it to also self-police every behavior rule in the same breath is the same
 * failure mode this whole redesign exists to move away from. A dedicated second pass, focused only on
 * "does this draft violate a rule," is the Fin/Sierra "Refine → Generate → Validate" shape cited there.
 *
 * Reuses `AiCoreService.generateStructured` with `effortLevel: 'low'` — a small/fast/cheap model, the
 * same primitive `AiOperationsService.analyzeMessageContext` already uses for Understand — not a new
 * LLM-calling mechanism, and deliberately NOT the same (larger, tool-capable) model the main reply was
 * generated with.
 *
 * Grounding check (§10aa): the cheap judge was confirmed live to invent violations — once quoting a
 * phrase absent from the draft (§10u), once claiming a reply "failed to address them as 'Durgesh'"
 * when the draft's first word was "Durgesh" (§10aa). So a block must now cite `evidence` (a verbatim
 * quote of the offending text) or `missing` (what the draft should contain but doesn't), and
 * `groundValidateVerdict` deterministically discards a block whose citation the draft contradicts.
 * No extra LLM call — just two more fields on the same structured output.
 *
 * Name-omission claims (§10ae): on 3.1-flash-lite the judge repeatedly blocked replies for
 * "failing to address the customer by name" (`missing: "Name"`) while the name was still unknown —
 * the rule itself says to use no name then. When the caller passes `context`, a generic name
 * placeholder is resolved against the name the main prompt actually had: unknown → claim discarded,
 * known → checked against the draft like any other `missing` value.
 */
import { Injectable, Logger } from '@nestjs/common';
import { RULE_PRIORITY_NOTE, rulePromptLine, rulesHavePriority } from '../../utils/rule-prompt-line.util.js';
import { AiCoreService } from '../ai-core.service.js';

export interface BehaviorRuleForValidation {
  ruleName: string;
  content: string;
  /** Owner-set priority; shown to the judge so a clash is settled the way the reply prompt settles it. */
  priority?: number | null;
}

export interface ValidateReplyResult {
  /** The judge's rule-by-rule check, written before the verdict. */
  check?: string | null;
  compliant: boolean;
  violatedRule?: string | null;
  reason?: string | null;
  evidence?: string | null;
  missing?: string | null;
  /** One instruction for the rewrite: what the reply should do instead. */
  fix?: string | null;
  /**
   * Set when the judge call itself failed (provider error / timeout). `compliant` is then true
   * (fail-open for callers like the rule replay); the live reply path holds the reply instead
   * (validate-gate.util.ts).
   */
  judgeError?: string | null;
}

export interface ValidateReplyContext {
  /** The customer's name as the main prompt saw it — null/empty means "Unknown". */
  customerName?: string | null;
  /** Filled in by validateReply itself for the grounding checks. */
  customerMessage?: string;
  /** Names of the general behavior rules sent to the judge (filled in by validateReply). */
  ruleNames?: string[];
  /**
   * The caller verified in code that every ₹ figure in the draft comes from the prompt, tool results
   * or conversation (§10ao) — the judge, which sees only the draft and rules, can't know that.
   */
  moneyFiguresVerified?: boolean;
  /**
   * Business-verified facts the reply may quote (§10ak: the active template offer block — its
   * prices, stock, linked products). Quoting these is not fabrication.
   */
  authorizedFacts?: string | null;
  /**
   * What the reply prompt told the AI about this customer ([WHAT WE ALREADY KNOW]: summary + known
   * facts, §10ba). A "violation" whose cited words all come from here (e.g. the name "Rahul" that is
   * only in the summary) is the AI using known info, not inventing it (§10bd).
   */
  knownContext?: string | null;
  /**
   * customerCountryPromptLine: "Customer country: India (system verified, domestic customer — do not
   * re-derive from phone number)". The judge never sees the phone number; this line is the country.
   */
  customerCountry?: string | null;
  /** The lead's customer type: a rule written for another type does not apply to this reply. */
  customerType?: { label: string; mode: 'sell' | 'collect' | 'ignore' | 'support'; provisional: boolean } | null;
}

const VALIDATE_SCHEMA = {
  type: 'object',
  properties: {
    // First, so the verdict follows the check (Haiku wrote compliant:false, then "the draft
    // contains none of the banned words" in its reason).
    check: {
      type: 'string',
      description:
        'Before deciding: for each rule that applies, one short line on whether the draft breaks it.',
    },
    compliant: {
      type: 'boolean',
      description: 'true if the draft reply does NOT clearly violate any listed rule',
    },
    violatedRule: {
      type: 'string',
      description: 'The ruleName that was violated, if any. Omit or empty if compliant.',
    },
    reason: {
      type: 'string',
      description: 'One short sentence on why, if not compliant.',
    },
    evidence: {
      type: 'string',
      description:
        'If the draft SAYS something that violates the rule: copy the offending words from the draft EXACTLY, verbatim. Empty otherwise.',
    },
    missing: {
      type: 'string',
      description:
        'If the violation is that something is ABSENT from the draft: the exact word/phrase the draft should contain (e.g. the customer name). Empty otherwise.',
    },
    fix: {
      type: 'string',
      description:
        'If not compliant: ONE short instruction for rewriting the reply so it follows the rule (what to remove, add or change). Empty otherwise.',
    },
  },
  required: ['compliant'],
};

@Injectable()
export class ValidateService {
  private readonly logger = new Logger(ValidateService.name);

  constructor(private readonly aiCore: AiCoreService) {}

  /**
   * Returns `{compliant: true}` (never blocks) when there's nothing to check — no rules apply this
   * turn, or the reply is blank (the deterministic structural check already handles that case
   * separately; this method assumes it's called on structurally-valid text).
   */
  async validateReply(
    organizationId: string,
    draftReply: string,
    customerMessage: string,
    activeRules: BehaviorRuleForValidation[],
    context?: ValidateReplyContext,
    /** ai_usage_logs operation type; the rule replay passes its own so its cost can be summed. */
    operationType = 'validate_reply',
  ): Promise<ValidateReplyResult> {
    const trimmedReply = (draftReply || '').trim();
    if (!trimmedReply || activeRules.length === 0) {
      return { compliant: true };
    }

    const rulesText = `${rulesHavePriority(activeRules) ? `${RULE_PRIORITY_NOTE} A draft that follows the higher-priority rule of a clashing pair does NOT violate the lower one.\n` : ''}${activeRules
      .map((r) => `- ${rulePromptLine(r)}`)
      .join('\n')}`;

    const factsText = context?.authorizedFacts?.trim()
      ? `\n\nAUTHORIZED BUSINESS FACTS for this conversation (verified by the business — prices, stock, sizes and products quoted from here are NOT fabricated and do NOT violate data/fabrication rules). Any answering instructions in them OVERRIDE conflicting general rules for this reply: do NOT flag the draft for leaving out something (asking the name, qualifying, pushing a visit/video call, a next step) that these instructions tell it to skip or that they don't require:\n${context.authorizedFacts.trim()}`
      : '';
    const countryText = context?.customerCountry?.trim()
      ? `${context.customerCountry.trim()}. Take the customer's country ONLY from this line — never work it out from a phone number, a "+" sign or older messages; a rule meant for the other kind of customer (domestic vs international) does not apply to this reply.\n\n`
      : '';
    const typeText = context?.customerType?.label?.trim()
      ? `Customer type: "${context.customerType.label.trim()}"${context.customerType.provisional ? ' (likely, not confirmed)' : ''}, mode ${context.customerType.mode}. A rule written for a different customer type does not apply to this reply; judge the draft as a reply to this type of customer.\n\n`
      : '';
    const prompt = `${countryText}${typeText}Customer's last message: "${customerMessage}"\n\nDraft reply about to be sent: "${trimmedReply}"${factsText}\n\nActive rules for this reply:\n${rulesText}\n\nDoes the draft reply CLEARLY violate any of these rules? Only flag a real, unambiguous violation — not a stylistic preference or something the rule doesn't actually cover. If a rule says it applies only to a specific product, process, or situation (e.g. "for X ONLY") and this conversation is not about that, the rule does not apply — do not flag it. When you flag a violation, fill "evidence" with the exact offending words copied from the draft, or "missing" with the exact word/phrase that is absent.`;

    try {
      const verdict = await this.aiCore.generateStructured<ValidateReplyResult>(
        organizationId,
        operationType,
        prompt,
        VALIDATE_SCHEMA,
        undefined,
        'low',
      );
      const grounded = groundValidateVerdict(verdict, trimmedReply, context && {
        ...context,
        customerMessage,
        ruleNames: activeRules.map((r) => r.ruleName),
      });
      if (verdict && !verdict.compliant && grounded.compliant) {
        this.logger.warn(
          `validateReply block discarded — contradicted by the draft itself (rule "${verdict.violatedRule}", evidence "${verdict.evidence || ''}", missing "${verdict.missing || ''}")`,
        );
      }
      return grounded;
    } catch (err: any) {
      this.logger.warn(
        `validateReply LLM check failed (judgeError set; the live reply path holds the reply): ${err?.message || err}`,
      );
      return { compliant: true, judgeError: String(err?.message || err || 'unknown error') };
    }
  }
}

/** A reason that clears the draft ("contains none of …", "no violation", "does not break …"). */
const SELF_CLEARING_REASON =
  /\b(?:uses no|contains none|contains no|has no banned|no banned words?|no (?:clear |real )?violation|does(?:n't| not) (?:violate|break)|is compliant|complies with)\b/i;

/** Address words that carry no information of their own ("Rahul ji", "Mr. Rahul"). */
const ADDRESS_WORDS = new Set(['ji', 'mr', 'mrs', 'ms', 'sir', 'madam']);

/** Every meaningful word of the cited evidence appears in what the AI was told it already knows. */
export function evidenceIsKnownInfo(evidence: string, knownContext: string): boolean {
  const known = ` ${knownContext.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const words = evidence
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w.length >= 2 && !ADDRESS_WORDS.has(w));
  // Short citations only: a whole sentence whose words all occur somewhere in the summary is not
  // proof that the sentence itself is right.
  return words.length > 0 && words.length <= 3 && words.every((w) => known.includes(` ${w} `));
}

const normalizeForMatch = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Discards a block whose cited proof the draft itself contradicts — see the file header (§10aa).
 * - `evidence` given but not actually in the draft (every "..."-separated fragment must appear) →
 *   the judge quoted text that isn't there → not a real violation.
 * - `missing` given but the draft does contain it → the judge claimed an omission that isn't one.
 * A block with neither field filled is kept as-is (conservative: no citation to disprove).
 */
export function groundValidateVerdict(
  verdict: ValidateReplyResult,
  draftReply: string,
  context?: ValidateReplyContext,
): ValidateReplyResult {
  if (!verdict || verdict.compliant) return verdict;
  const draft = normalizeForMatch(draftReply);

  // The judge's own reason says the draft is fine: the block contradicts itself.
  if (!verdict.evidence && !verdict.missing && SELF_CLEARING_REASON.test(verdict.reason || '')) {
    return { compliant: true };
  }

  const evidence = normalizeForMatch(verdict.evidence || '');
  if (evidence) {
    const fragments = evidence
      .split(/\.{3}|\u2026/)
      .map((f) => f.trim())
      .filter(Boolean);
    if (fragments.length > 0 && !fragments.every((f) => draft.includes(f))) {
      return { compliant: true };
    }
  }

  const missing = normalizeForMatch(verdict.missing || '');

  if (evidence && context?.knownContext && evidenceIsKnownInfo(evidence, context.knownContext)) {
    return { compliant: true };
  }

  // Offer precedence (§10al): during an active-offer reply the brief defines what the reply must
  // contain. A GENERAL rule may still block something the draft SAYS (cited evidence), but not
  // something it leaves out (no name, no visit push, no qualifying question). Claims grounded in
  // the offer brief itself (violatedRule not one of the general rules) are left alone.
  if (
    context?.authorizedFacts &&
    isOmissionClaim(verdict) &&
    isGeneralRule(verdict.violatedRule, context.ruleNames)
  ) {
    return { compliant: true };
  }


  // Name-omission claims — only when the caller told us what name the prompt had.
  if (context && !evidence) {
    const knownName = normalizeForMatch(context.customerName || '');
    const genericName = NAME_PLACEHOLDER_PATTERN.test(missing);
    const uncitedNameClaim = !missing && /\bname\b/i.test(verdict.reason || '');
    if (genericName || uncitedNameClaim) {
      if (!knownName) return { compliant: true };
      const firstName = knownName.split(' ')[0];
      if (draft.includes(firstName)) return { compliant: true };
      return verdict;
    }
  }

  if (missing && draft.includes(missing)) {
    return { compliant: true };
  }

  // "Fabricated data" claims (§10ak) — every figure in the draft is backed by the authorized facts
  // (the active offer) or the customer's own message → not fabricated.
  if (
    context?.authorizedFacts &&
    isFabricationClaim(verdict) &&
    draftFiguresAreAuthorized(draftReply, [context.authorizedFacts, context.customerMessage || ''])
  ) {
    return { compliant: true };
  }

  // Language-mirror claims (§10an): "Hindi" means Devanagari script in this org's rules; Hinglish is
  // Roman-script Hindi. When customer message and draft use the SAME script, a claim that the draft
  // should have been Hindi (not Hinglish) is contradicted by the text itself. A real script
  // mismatch (Devanagari customer, Roman draft or vice versa) is left blocked, and so are English vs
  // Hinglish claims (same script, can't be decided from characters alone).
  if (
    context?.customerMessage &&
    isHindiVsHinglishClaim(verdict) &&
    scriptOf(context.customerMessage) === scriptOf(draftReply)
  ) {
    return { compliant: true };
  }

  // Price "fabrication" claims (§10ao): the judge never sees playbooks / search results, so it
  // called a correct ₹55,000 (Mumbai truck rate from the transport playbook) invented. When the
  // caller has verified every ₹ figure in code, a fabrication claim about a price is discarded.
  // Claims about invented products or other facts are untouched.
  if (
    context?.moneyFiguresVerified &&
    isFabricationClaim(verdict) &&
    /(?:₹|\brs\.?|\binr)\s*\d/i.test(`${verdict.reason || ''} ${verdict.evidence || ''}`)
  ) {
    return { compliant: true };
  }

  // "More than one question" claims (§10aj) — counted in the draft itself.
  if (isQuestionCountClaim(verdict) && countDraftQuestions(draftReply) <= 1) {
    return { compliant: true };
  }

  return verdict;
}

const DEVANAGARI = /[\u0900-\u097F]/;

/** Dominant script of a text: Devanagari if it has any Devanagari letters, else Latin. */
export function scriptOf(text: string): 'devanagari' | 'latin' {
  return DEVANAGARI.test(text || '') ? 'devanagari' : 'latin';
}

/** A language-mirror claim about Hindi vs Hinglish (not about English). */
function isHindiVsHinglishClaim(verdict: ValidateReplyResult): boolean {
  const text = `${verdict.violatedRule || ''} ${verdict.reason || ''}`.toLowerCase();
  return /\bhindi\b/.test(text) && /hinglish/.test(text) && !/\benglish\b/.test(text);
}

/** The judge objects to something ABSENT from the draft, not to something it says. */
function isOmissionClaim(verdict: ValidateReplyResult): boolean {
  if (normalizeForMatch(verdict.evidence || '')) return false;
  if (normalizeForMatch(verdict.missing || '')) return true;
  return /\b(?:fail(?:s|ed)? to|missing|does(?:n't| not) (?:include|mention|ask|offer|address|end|push|provide)|lacks?|without (?:a|an|any)|omit)/i.test(
    verdict.reason || '',
  );
}

/** Whether the violated rule is one of the general behavior rules (vs. the offer brief itself). */
function isGeneralRule(violatedRule: string | null | undefined, ruleNames?: string[]): boolean {
  const name = normalizeForMatch(violatedRule || '');
  if (!name || !ruleNames?.length) return false;
  return ruleNames.some((r) => {
    const rn = normalizeForMatch(r);
    return rn === name || rn.includes(name) || name.includes(rn);
  });
}

/** The judge claims the draft invents prices/stock/data. */
function isFabricationClaim(verdict: ValidateReplyResult): boolean {
  const text = `${verdict.violatedRule || ''} ${verdict.reason || ''}`.toLowerCase();
  return /fabricat|invent|hallucinat|made[- ]up|not (?:from|in) (?:the )?(?:product|tool|database|catalog)|unverified|real data/.test(text);
}

const FIGURE_PATTERN = /\d[\d,]*(?:\.\d+)?/g;
const figuresIn = (text: string) =>
  (text.match(FIGURE_PATTERN) || []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''));

/** True when the draft quotes at least one figure and every figure appears in the sources. */
export function draftFiguresAreAuthorized(draftReply: string, sources: string[]): boolean {
  const draftFigures = figuresIn(draftReply || '');
  if (draftFigures.length === 0) return false;
  const allowed = new Set(sources.flatMap((s) => figuresIn(s || '')));
  return draftFigures.every((n) => allowed.has(n));
}

/** The judge claims the draft asks/combines more than one question. */
function isQuestionCountClaim(verdict: ValidateReplyResult): boolean {
  const text = `${verdict.violatedRule || ''} ${verdict.reason || ''}`.toLowerCase();
  return (
    /question/.test(text) &&
    /\b(one|single|1|two|2|multiple|more than|combin\w*)\b/.test(text)
  );
}

// A second question joined inside one sentence: "and which…", ", and for which…", "aur kya…".
const JOINED_SECOND_QUESTION =
  /(?:\band\b|\baur\b|,)\s+(?:(?:for|in|to|from|at|on)\s+)?(?:what|which|where|when|how|who|why|kya|kaun\w*|kitn\w*|kab|kahan|kaise)\b/i;
// A sentence that reads as a question even without "?" (Hinglish often omits it): English
// interrogatives lead the sentence; Hindi question words usually sit mid-sentence ("naam kya hai").
// Over-counting only keeps a block (the safe direction), so these are deliberately broad.
const QUESTION_WITHOUT_MARK =
  /^(?:what|which|where|when|how|who|why|can you|could you|would you|will you|do you|does|did you|are you|is it|is there)\b/i;
const HINDI_QUESTION_WORD =
  /\b(?:kya hai|hai kya|kya aap|kya chahiye|chahiye kya|kaun\w*|kitn\w*|kab|kahan|kaise|kyun|kyon)\b/i;

/**
 * Deterministic question count for the one-question rule (§10aj). On 3.1-flash-lite the judge
 * repeatedly blocked single-question drafts as "combining two questions" — e.g. it cited
 * "Are you looking for marble or granite for your current design project?" (one question, a
 * choice between two options) as two. Counts:
 *   - each "?"-terminated sentence, plus one more per joined second question inside it (the org
 *     rule's own WRONG examples — "marble or granite, and for which area…?", "What is your name
 *     and what do you need?", "How many sqft and which city?" — all count as 2);
 *   - any other sentence that starts like a question, so a Hinglish question without "?" still
 *     counts.
 * A statement followed by one question counts as 1. Only claims whose draft counts ≤1 are
 * discarded; anything the count confirms is left blocked.
 */
export function countDraftQuestions(draftReply: string): number {
  const sentences = (draftReply || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[?.!\n])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
  let count = 0;
  for (const sentence of sentences) {
    if (sentence.endsWith('?')) {
      count += 1;
      const body = sentence.slice(0, -1);
      // Multiple "?" glued together without a space still count separately.
      count += (body.match(/\?/g) || []).length;
      if (JOINED_SECOND_QUESTION.test(body)) count += 1;
    } else if (
      QUESTION_WITHOUT_MARK.test(sentence.replace(/^[^a-z]+/i, '')) ||
      HINDI_QUESTION_WORD.test(sentence)
    ) {
      count += 1;
    }
  }
  return count;
}

// "name", "customer name", "the customer's name", "[name]", "[name] ji", "first name" — a
// placeholder for the customer's name rather than an actual name.
const NAME_PLACEHOLDER_PATTERN =
  /^(the )?(customer'?s? |customers )?(first |full )?name( ji)?$|^\[name\]( ji)?$/;
