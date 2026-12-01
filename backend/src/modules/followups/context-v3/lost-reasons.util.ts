/**
 * P14: lost reasons. A fixed list (with "other" + text). Free text staff typed when they marked a lead lost
 * (the activity description) is read by code first; one cheap model call is used only when the code cannot
 * tell. Pure.
 */
import { LOST_REASONS, type LostReasonCode } from './contracts.js';

const RULES: Array<{ code: LostReasonCode; re: RegExp }> = [
  {
    code: 'bought_elsewhere',
    re: /\b(bought|purchased|kharid|le\s+liya|le\s+li|le\s+lia|liya\s+(kahi|dusre|aur)|other\s+(vendor|supplier|dealer|shop)|competitor|dusri\s+jagah|elsewhere|already\s+(bought|purchased|finali[sz]ed)|order\s+(de\s+diya|kar\s+diya)\s+(kahi|dusre))\b/i,
  },
  {
    code: 'price_too_high',
    re: /\b(price|rate|cost|mehenga|mehnga|mahenga|costly|expensive|budget\s+(se\s+)?(bahar|zyada|high)|high\s+(price|rate)|rate\s+(high|zyada|jyada)|sasta|cheaper|low\s+budget)\b/i,
  },
  {
    code: 'not_stocked',
    re: /\b(not\s+(available|in\s+stock|stocked)|out\s+of\s+stock|no\s+stock|stock\s+(nahi|nhi|khatam)|available\s+nahi|hamare\s+paas\s+nahi|we\s+don'?t\s+have|nahi\s+hai\s+humare|did\s+not\s+have)\b/i,
  },
  {
    code: 'shade_or_design',
    re: /\b(shade|colou?r|design|pattern|texture|finish|look)\b.*\b(not|nahi|nhi|pasand|like|match)\b|\b(pasand\s+nahi|not\s+liked|didn'?t\s+like)\b/i,
  },
  {
    code: 'freight_or_distance',
    re: /\b(freight|transport|delivery\s+(charge|cost)|bhada|bhaada|kiraya|distance|door|far|location\s+(issue|far)|shipping)\b/i,
  },
  {
    code: 'not_now',
    re: /\b(later|not\s+now|abhi\s+nahi|baad\s+mein|next\s+(month|year)|after\s+(diwali|holi)|diwali\s+ke\s+baad|postpone|hold|future|time\s+lagega|construction\s+(not|nahi)\s+started)\b/i,
  },
  {
    code: 'budget_or_project_cancelled',
    re: /\b(cancel|cancelled|canceled|drop(ped)?\s+(the\s+)?plan|project\s+(band|stop|cancel)|plan\s+(change|cancel)|no\s+requirement|requirement\s+(nahi|khatam|closed))\b/i,
  },
  {
    code: 'quality_or_trust',
    re: /\b(quality|trust|fake|fraud|crack|damage|broken|defect|bharosa)\b/i,
  },
  {
    code: 'just_browsing',
    re: /\b(just\s+(checking|browsing|asking)|enquiry\s+only|time\s*pass|timepass|student|job\s+seeker|wrong\s+(number|lead)|not\s+a\s+buyer|spam|vendor|supplier\s+hai)\b/i,
  },
  {
    code: 'no_response',
    re: /\b(no\s+(response|reply|answer)|not\s+(responding|picking|answering|reachable)|call\s+(not|nahi)\s+(pick|receive|utha)|switched\s+off|unreachable|ring(ing)?\s+but|ghost|reply\s+nahi|phone\s+nahi\s+utha|did\s+not\s+respond)\b/i,
  },
];

/** Code first: a reason from free text, with how sure the code is. */
export function lostReasonFromText(
  text: string | null | undefined,
): { code: LostReasonCode; sure: boolean } | null {
  const t = String(text || '').trim();
  if (!t) return null;
  const hits = RULES.filter((r) => r.re.test(t)).map((r) => r.code);
  if (!hits.length) return null;
  // Two different reasons in one note → not sure (the model or staff decides).
  const uniq = [...new Set(hits)];
  return { code: uniq[0], sure: uniq.length === 1 };
}

export function isLostReason(x: unknown): x is LostReasonCode {
  return (
    typeof x === 'string' && (LOST_REASONS as readonly string[]).includes(x)
  );
}

/** JSON schema for the one model call. */
export const LOST_REASON_SCHEMA = {
  type: 'object',
  properties: {
    reason: { type: 'string', enum: [...LOST_REASONS] },
    detail: {
      type: 'string',
      description:
        'One short English line in our words: what exactly (the price they wanted, the product or shade we did not have, their city). Empty when unknown.',
    },
    wanted: {
      type: 'string',
      description:
        'Only for not_stocked or shade_or_design: the product / shade / size they asked for, else empty.',
    },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: ['reason', 'detail', 'wanted', 'confidence'],
  additionalProperties: false,
} as const;

export const LOST_REASON_SYSTEM = `You read why a sales lead was lost. Pick exactly one reason from the list:
price_too_high, bought_elsewhere, not_stocked (we did not have what they wanted), shade_or_design (we had the product but not the look they wanted), freight_or_distance, not_now (later / after a festival / project not started), no_response (they stopped replying or picking up), budget_or_project_cancelled, quality_or_trust, just_browsing (not a real buyer, wrong number, a vendor), other.
Use only what the text says. If it does not say, answer no_response when the customer simply went silent, else other with low confidence. Never guess a price or a product that is not in the text.`;

export function lostReasonPrompt(input: {
  staffNote: string | null;
  chat: string;
  callNotes: string | null;
}): string {
  return `STAFF NOTE WHEN MARKED LOST:
${input.staffNote?.trim() || '(none)'}

LAST CALL NOTES:
${input.callNotes?.trim() || '(none)'}

LAST MESSAGES (newest last):
${input.chat.trim() || '(none)'}`;
}
