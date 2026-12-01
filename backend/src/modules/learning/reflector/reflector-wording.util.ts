import type { Comparison, Segment, SideCounts } from './reflector.types.js';

/**
 * Wording guard: a reflector finding is a correlation with its sample size, never a cause. Every
 * statement the reflector writes (candidate input, report line, lesson-test note) goes through
 * `assertCorrelationWording`; a statement that claims a cause throws, so it can never be saved.
 */
const CAUSAL_PATTERNS: RegExp[] = [
  /\bcaus(e|es|ed|ing)\b/i,
  /\bleads? to\b/i,
  /\bled to\b/i,
  /\bresult(s|ed)? in\b/i,
  /\bdrives?\b/i,
  /\bboosts?\b/i,
  /\bincreases? (sales|wins|conversion|the chance)/i,
  /\bmakes? (customers|people|buyers)\b/i,
  /\bguarantee(s|d)?\b/i,
  /\bprove[sd]?\b/i,
  /\bproof\b/i,
  /\bwill (win|close|convert|sell)\b/i,
  /\bbecause of\b/i,
  /\bthanks to\b/i,
  /\bworks\b/i,
  /\beffect of\b/i,
  /\bimpact of\b/i,
];

/** Sentences that are allowed to mention cause, because they deny it. */
const DISCLAIMER =
  'This is a correlation in past chats, not proof that it causes wins.';

export function causalPhrases(text: string): string[] {
  const t = String(text ?? '').replace(DISCLAIMER, '');
  return CAUSAL_PATTERNS.filter((re) => re.test(t)).map((re) =>
    String(t.match(re)?.[0] ?? re.source),
  );
}

export class CausalWordingError extends Error {
  constructor(readonly phrases: string[]) {
    super(
      `A reflector finding must be worded as a correlation, not a cause (found: ${phrases.join(', ')})`,
    );
  }
}

/** Throws when the text claims a cause or does not say it is a correlation with counts. */
export function assertCorrelationWording(text: string): string {
  const phrases = causalPhrases(text);
  if (phrases.length) throw new CausalWordingError(phrases);
  if (!/correlation/i.test(text))
    throw new CausalWordingError(['missing the word "correlation"']);
  if (!/\d+ of \d+/.test(text))
    throw new CausalWordingError(['missing the counts ("N of M")']);
  return text;
}

export function segmentLabel(s: Segment): string {
  const parts: string[] = [];
  if (s.customerType) parts.push(s.customerType);
  if (s.productFamily) parts.push(s.productFamily);
  if (s.sourceGroup) parts.push(`from ${s.sourceGroup}`);
  return parts.length ? parts.join(' · ') : 'all customers';
}

function pctText(c: SideCounts): string {
  return c.total ? `${Math.round((100 * c.withBehaviour) / c.total)}%` : '–';
}

/**
 * The one sentence a candidate carries. Example:
 * "In chats with Home Buyer · Granite customers (last 90 days), the seller sent a photo or video in
 *  14 of 31 won chats (45%) versus 3 of 29 lost chats (10%). Sample: 60 conversations. This is a
 *  correlation in past chats, not proof that it causes wins."
 */
export function correlationStatement(input: {
  segment: Segment;
  label: string;
  comparison: Pick<Comparison, 'won' | 'lost'>;
  windowDays: number;
}): string {
  const { won, lost } = input.comparison;
  const s = input.segment;
  const who = [s.customerType, s.productFamily].filter(Boolean).join(' · ');
  const where =
    !who && !s.sourceGroup
      ? 'In all chats'
      : `In chats with ${who || 'all'} customers${s.sourceGroup ? ` from ${s.sourceGroup}` : ''}`;
  const text =
    `${where} (last ${input.windowDays} days), ` +
    `${input.label} in ${won.withBehaviour} of ${won.total} won chats (${pctText(won)}) ` +
    `versus ${lost.withBehaviour} of ${lost.total} lost chats (${pctText(lost)}). ` +
    `Sample: ${won.total + lost.total} conversations. ${DISCLAIMER}`;
  return assertCorrelationWording(text);
}
