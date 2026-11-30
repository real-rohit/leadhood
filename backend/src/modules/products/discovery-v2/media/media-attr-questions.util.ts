/**
 * Reading the photo's attributes as questions of the same Decisions API call that gives the lot
 * verdicts (one call, about 3 s, instead of a separate 5-9 s vision call). One choice question per
 * select / multi attribute of the org's truth-card list (allowed values + "unknown"); the answer's
 * probability is the confidence. Pure functions.
 */
import type { AttrDef } from '../../truth-card/truth-card.types.js';
import type { MediaAttr } from './contracts.js';
import type { DecisionAnswer, DecisionQuestion } from './media-gemini.util.js';

const UNKNOWN = 'unknown';
const MAX_OPTIONS = 254;
/** Answers below this probability are dropped (a guess is not an attribute). */
export const MIN_ATTR_PROBABILITY = 0.4;

export const attrQuestionKey = (key: string) => `attr_${key}`;

/** Defs that can be asked as one choice question. */
export function askableDefs(defs: AttrDef[]): AttrDef[] {
  return defs.filter(
    (d) =>
      (d.type === 'select' || d.type === 'multi') &&
      d.allowedValues.length >= 2 &&
      d.allowedValues.length <= MAX_OPTIONS,
  );
}

export function attributeQuestions(
  defs: AttrDef[],
): Record<string, DecisionQuestion> {
  const out: Record<string, DecisionQuestion> = {};
  for (const d of askableDefs(defs)) {
    const criteria: Record<string, string> = {};
    for (const v of d.allowedValues) criteria[v] = `${d.label}: ${v}`;
    criteria[UNKNOWN] = 'Not visible in the customer photo, or none of these.';
    out[attrQuestionKey(d.key)] = {
      type: 'choice',
      instructions: `Look ONLY at the customer's photo (the first image, not the lots). ${d.label} of the item in it?${d.visionHint ? ` ${d.visionHint}` : ''}`,
      criteria,
    };
  }
  return out;
}

export function parseAttributeAnswers(
  defs: AttrDef[],
  answers: Record<string, DecisionAnswer>,
): MediaAttr[] {
  const out: MediaAttr[] = [];
  for (const d of askableDefs(defs)) {
    const a = answers[attrQuestionKey(d.key)];
    const choice = a?.choice;
    if (!choice || choice === UNKNOWN || !d.allowedValues.includes(choice))
      continue;
    const p =
      typeof a.probabilities?.[choice] === 'number'
        ? a.probabilities[choice]
        : typeof a.confidence === 'number'
          ? a.confidence
          : 0;
    if (p < MIN_ATTR_PROBABILITY) continue;
    out.push({
      key: d.key,
      label: d.label,
      value: d.type === 'multi' ? [choice] : choice,
      confidence: Math.round(p * 100) / 100,
      source: 'photo',
    });
  }
  return out;
}
