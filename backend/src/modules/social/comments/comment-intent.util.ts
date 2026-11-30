import type {
  SocialCommentFacts,
  SocialCommentIntent,
} from '../../../core/database/schema/social.js';

/**
 * Reads a social comment without any AI call: finds a stated size, budget or contact detail and
 * decides if the comment looks like someone asking to buy / rent / enquire. Cheap enough to run
 * on every comment and predictable; the team can still turn any comment into a lead by hand.
 */

const AREA_UNITS =
  '(sq\\.?\\s*ft\\.?|sqft|sq\\.?\\s*feet|sq\\.?\\s*foot|square\\s*feet|square\\s*foot|sft|sq\\.?\\s*m(?:tr|eter|etre)?s?|sqm|square\\s*met(?:er|re)s?|sq\\.?\\s*y(?:ar)?ds?|sq\\.?\\s*yards?|square\\s*yards?|gaj)';

const AREA_RE = new RegExp(
  `(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|thousand)?\\s*${AREA_UNITS}(?![a-z])`,
  'gi',
);

const SQM_TO_SQFT = 10.7639;
const SQYD_TO_SQFT = 9;

function toNumber(raw: string): number {
  return Number(raw.replace(/,/g, ''));
}

/** The first plausible size in the text, in square feet. */
export function extractAreaSqft(text: string): number | undefined {
  AREA_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = AREA_RE.exec(text))) {
    let value = toNumber(match[1]);
    if (!Number.isFinite(value)) continue;
    if (match[2]) value *= 1000;
    const unit = match[3].toLowerCase().replace(/[\s.]/g, '');
    if (
      /^(sqm|sqmtr|sqmeter|sqmetre|sqmtrs|sqmeters|sqmetres|squaremeter|squaremeters|squaremetre|squaremetres|sqm)/.test(
        unit,
      )
    ) {
      value *= SQM_TO_SQFT;
    } else if (
      /^(sqy|sqyd|sqyds|sqyard|sqyards|squareyard|squareyards|gaj)/.test(unit)
    ) {
      value *= SQYD_TO_SQFT;
    }
    value = Math.round(value);
    // Ignore "5 sq ft" style noise and absurd values.
    if (value >= 50 && value <= 100_000_000) return value;
  }
  return undefined;
}

const BUDGET_UNIT_RE =
  /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr)\b/i;
const BUDGET_CURRENCY_RE =
  /(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?(?![\d,])/i;

/** A budget in rupees when the text says lakh / crore or has a currency sign. */
export function extractBudgetInr(text: string): number | undefined {
  const unit = BUDGET_UNIT_RE.exec(text);
  if (unit) {
    const n = toNumber(unit[1]);
    const word = unit[2].toLowerCase();
    if (Number.isFinite(n)) {
      return Math.round(n * (word.startsWith('cr') ? 10_000_000 : 100_000));
    }
  }
  const cur = BUDGET_CURRENCY_RE.exec(text);
  if (cur) {
    const n = toNumber(cur[1]) * (cur[2] ? 1000 : 1);
    if (Number.isFinite(n) && n >= 1000) return Math.round(n);
  }
  return undefined;
}

const PHONE_RE = /(?<![\d])(?:\+?91[\s-]*)?([6-9](?:[\s-]?\d){9})(?![\d])/;

/** An Indian mobile number written in the comment, digits only. */
export function extractPhone(text: string): string | undefined {
  const m = PHONE_RE.exec(text);
  if (!m) return undefined;
  const digits = m[1].replace(/\D/g, '');
  return digits.length === 10 ? digits : undefined;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

export function extractEmail(text: string): string | undefined {
  return EMAIL_RE.exec(text)?.[0]?.toLowerCase();
}

/**
 * Words that show someone wants to buy / rent / know more. English plus the Hindi words Indian
 * customers commonly type in Latin letters. This is what we match against, not text we show.
 */
const INTENT_PATTERNS: Array<[string, RegExp]> = [
  [
    'looking for',
    /\b(looking\s+for|searching\s+for|in\s+need\s+of|need|needed|require|required|requirement|want|wanted)\b/i,
  ],
  ['interested', /\b(interested|interest|keen)\b/i],
  [
    'price',
    /\b(price|prices|rate|rates|cost|costs|quote|quotation|how\s+much|pricing|charges)\b/i,
  ],
  [
    'details',
    /\b(details|detail|info|information|brochure|catalogue|catalog|more\s+about)\b/i,
  ],
  [
    'contact',
    /\b(contact|call\s+me|call\s+back|callback|whatsapp|dm\s+me|dm|message\s+me|inbox|number|reach\s+me)\b/i,
  ],
  ['availability', /\b(available|availability|in\s+stock|vacant)\b/i],
  [
    'deal',
    /\b(buy|purchase|book|booking|rent|lease|hire|order|visit|site\s+visit|demo)\b/i,
  ],
  [
    'hindi',
    /\b(chahiye|chahie|chaiye|kitna|kitne|kya\s+rate|daam|dam\s+kya|bhav|batao|bataiye|bataye|jaankari|sampark|interested\s+hu|lena\s+hai|dena\s+hai|kiraye|kiraya)\b/i,
  ],
];

export interface CommentClassification {
  intent: SocialCommentIntent;
  facts: SocialCommentFacts;
}

/**
 * Short replies that do mean something: "Hn" / "ha" (yes in Hinglish), "ok", "hi", "dm"… A buyer
 * answering a post's "comment YES for the price" often writes just this. The AI decides if
 * it is worth a reply.
 */
const SHORT_WORDS = new Set(['hn', 'ha', 'haa', 'hm', 'ji', 'ok', 'k', 'hi', 'dm', 'pm', 'yes', 'ya', 'no', 'rs', 'हाँ', 'हां', 'जी']);

/** Comments with no real words (emoji, a tag, "nice") never become leads. */
export function isNoise(text: string): boolean {
  const withoutTags = text.replace(/@[\w.]+/g, ' ');
  const word = withoutTags.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  if (SHORT_WORDS.has(word)) return false;
  const letters = withoutTags.match(/\p{L}/gu)?.length ?? 0;
  const digits = withoutTags.match(/\d/g)?.length ?? 0;
  return letters + digits < 3;
}

export function classifyComment(text: string): CommentClassification {
  const clean = (text || '').trim();
  const facts: SocialCommentFacts = {};
  if (!clean || isNoise(clean)) return { intent: 'other', facts };

  const areaSqft = extractAreaSqft(clean);
  const budgetInr = extractBudgetInr(clean);
  const phone = extractPhone(clean);
  const email = extractEmail(clean);
  if (areaSqft) facts.areaSqft = areaSqft;
  if (budgetInr) facts.budgetInr = budgetInr;
  if (phone) facts.phone = phone;
  if (email) facts.email = email;

  const signals = INTENT_PATTERNS.filter(([, re]) => re.test(clean)).map(
    ([name]) => name,
  );
  if (signals.length) facts.signals = signals;

  const concrete = Boolean(areaSqft || budgetInr || phone || email);
  if (concrete || signals.length) return { intent: 'lead', facts };
  if (clean.includes('?')) return { intent: 'question', facts };
  return { intent: 'other', facts };
}

const INR = new Intl.NumberFormat('en-IN');

/** One line for the lead note / list: "wants 7,000 sq ft · budget ₹50,00,000 · 98xxxxxx". */
export function describeFacts(facts: SocialCommentFacts): string {
  const parts: string[] = [];
  if (facts.areaSqft) parts.push(`${INR.format(facts.areaSqft)} sq ft`);
  if (facts.budgetInr) parts.push(`budget ₹${INR.format(facts.budgetInr)}`);
  if (facts.phone) parts.push(`phone ${facts.phone}`);
  if (facts.email) parts.push(facts.email);
  return parts.join(' · ');
}
