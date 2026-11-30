/**
 * Anti-slop rules for AI-drafted social posts (plan §8). Pure functions: format rotation,
 * stock-phrase lint, grounding checks and text similarity. Business-agnostic — nothing here
 * knows what the org sells; org-specific words come from its own data.
 */

export type ContentFormat =
  | 'product_spotlight'
  | 'customer_story'
  | 'project_showcase'
  | 'behind_the_scenes'
  | 'how_to_tip'
  | 'myth_vs_fact'
  | 'faq_answer'
  | 'offer'
  | 'team_intro'
  | 'before_after';

export type FactKind =
  'business' | 'product' | 'testimonial' | 'case_study' | 'material' | 'offer';

export interface ContentFormatDef {
  id: ContentFormat;
  label: string;
  /** Instruction for the writer model. */
  brief: string;
  /** At least one fact of one of these kinds must exist for the format to be usable. */
  needs: FactKind[];
}

export const CONTENT_FORMATS: ContentFormatDef[] = [
  {
    id: 'product_spotlight',
    label: 'Product spotlight',
    brief:
      'One product or service: what it is, one concrete detail (spec, size, finish, price band) and who it suits.',
    needs: ['product'],
  },
  {
    id: 'customer_story',
    label: 'Customer story',
    brief:
      'Retell a real customer testimonial in the customer’s words; name the outcome they got.',
    needs: ['testimonial'],
  },
  {
    id: 'project_showcase',
    label: 'Project showcase',
    brief:
      'A real completed project or case study: where, what was done, one specific result.',
    needs: ['case_study'],
  },
  {
    id: 'before_after',
    label: 'Before / after',
    brief: 'A real job described as before → after, with the concrete change.',
    needs: ['case_study', 'material'],
  },
  {
    id: 'behind_the_scenes',
    label: 'Behind the scenes',
    brief:
      'Show how the business works day to day, using a real photo/video from the library.',
    needs: ['material'],
  },
  {
    id: 'how_to_tip',
    label: 'How-to tip',
    brief:
      'One practical tip a customer can use, tied to a product or service the business offers.',
    needs: ['product'],
  },
  {
    id: 'myth_vs_fact',
    label: 'Myth vs fact',
    brief:
      'A common misconception in this trade and the plain fact, tied to what the business offers.',
    needs: ['product', 'business'],
  },
  {
    id: 'faq_answer',
    label: 'FAQ answer',
    brief:
      'Answer one question customers really ask before buying, plainly and specifically.',
    needs: ['product', 'business'],
  },
  {
    id: 'offer',
    label: 'Offer',
    brief:
      'Announce one current offer exactly as the owner described it — never invent discounts or dates.',
    needs: ['offer'],
  },
  {
    id: 'team_intro',
    label: 'Team / about us',
    brief:
      'Introduce the business or its people using real details from the business profile.',
    needs: ['business'],
  },
];

const FORMAT_BY_ID = new Map(CONTENT_FORMATS.map((f) => [f.id, f]));

export function formatDef(id: string): ContentFormatDef | undefined {
  return FORMAT_BY_ID.get(id as ContentFormat);
}

/**
 * Pick a format for each slot. Rotates through the allowed formats the org has data for,
 * weighted by the org's mix, never repeating the previous slot's format and preferring the
 * formats used least recently.
 */
export function planFormats(
  count: number,
  opts: {
    allowed: ContentFormat[];
    available: Set<FactKind>;
    weights?: Partial<Record<ContentFormat, number>>;
    recent?: ContentFormat[];
  },
): ContentFormat[] {
  const weight = (id: ContentFormat) => Math.max(0, opts.weights?.[id] ?? 1);
  const usable = opts.allowed.filter((id) => {
    const def = FORMAT_BY_ID.get(id);
    return (
      def && weight(id) > 0 && def.needs.some((k) => opts.available.has(k))
    );
  });
  if (!usable.length) return [];

  const usedCount = new Map<ContentFormat, number>();
  for (const f of opts.recent ?? [])
    usedCount.set(f, (usedCount.get(f) ?? 0) + 1);

  const out: ContentFormat[] = [];
  let last = opts.recent?.[opts.recent.length - 1];
  for (let i = 0; i < count; i += 1) {
    const others = usable.filter((id) => id !== last);
    const pool = others.length ? others : usable;
    // Lowest "uses per unit of weight" goes next; ties keep the org's listed order.
    let best = pool[0];
    let bestScore = Infinity;
    for (const id of pool) {
      const score = (usedCount.get(id) ?? 0) / (weight(id) || 1);
      if (score < bestScore) {
        best = id;
        bestScore = score;
      }
    }
    out.push(best);
    usedCount.set(best, (usedCount.get(best) ?? 0) + 1);
    last = best;
  }
  return out;
}

/** Stock phrases that make posts read as generic AI copy. Matched case-insensitively. */
export const STOCK_PHRASES = [
  "in today's fast-paced world",
  'in today’s fast-paced world',
  'look no further',
  'elevate your',
  'unlock the',
  'unlock your',
  'game-changer',
  'game changer',
  'take it to the next level',
  'next level',
  'seamless experience',
  'seamlessly',
  'delve into',
  'dive into',
  'embark on',
  'revolutionize',
  'revolutionise',
  'cutting-edge',
  'unleash',
  'world-class',
  'one-stop solution',
  'one stop solution',
  'second to none',
  'best-in-class',
  'best in class',
  "we're thrilled",
  'we are thrilled',
  "we're excited to announce",
  'we are excited to announce',
  'transform your space',
  'testament to',
  'in the realm of',
  'tapestry',
  'boasts',
  'nestled',
  'whether you’re looking',
  "whether you're looking",
  'something for everyone',
  'look and feel',
  'stay tuned',
];

const EMOJI_RE = /\p{Extended_Pictographic}/gu;

export interface LintOptions {
  bannedPhrases?: string[];
  maxHashtags?: number;
  maxEmoji?: number;
}

export interface LintResult {
  issues: string[];
  phraseHits: string[];
}

export function lintCaption(
  caption: string,
  opts: LintOptions = {},
): LintResult {
  const text = caption.toLowerCase();
  const phraseHits = [...STOCK_PHRASES, ...(opts.bannedPhrases ?? [])]
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p && text.includes(p));
  const issues: string[] = [];
  if (phraseHits.length) {
    issues.push(
      `Uses stock phrases: ${[...new Set(phraseHits)].map((p) => `"${p}"`).join(', ')}`,
    );
  }
  const hashtags = (caption.match(/(^|\s)#[^\s#]+/g) || []).length;
  const maxHashtags = opts.maxHashtags ?? 5;
  if (hashtags > maxHashtags)
    issues.push(`Too many hashtags (${hashtags}, max ${maxHashtags})`);
  const emoji = (caption.match(EMOJI_RE) || []).length;
  const maxEmoji = opts.maxEmoji ?? 3;
  if (emoji > maxEmoji)
    issues.push(`Too many emoji (${emoji}, max ${maxEmoji})`);
  if ((caption.match(/!/g) || []).length > 2)
    issues.push('Too many exclamation marks');
  if (caption.trim().length < 40)
    issues.push('Too short to say anything specific');
  return { issues, phraseHits: [...new Set(phraseHits)] };
}

/** A fact the writer may cite, with the words that prove it was actually used. */
export interface GroundingFact {
  id: string;
  kind: FactKind;
  /** Short human label, e.g. product or project name. */
  label: string;
  text: string;
}

const STOPWORDS = new Set(
  'the and for with from that this your our you are was were have has into about over more most very just also than then them they their there what when where which while will would been being shop store best great good new our ours ltd pvt private limited company'.split(
    ' ',
  ),
);

/** Distinctive words of a fact label (lower-case, ≥4 chars, not filler). */
export function distinctiveWords(label: string): string[] {
  return [
    ...new Set(
      label
        .toLowerCase()
        .normalize('NFKD')
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 4 && !STOPWORDS.has(w) && !/^\d+$/.test(w)),
    ),
  ];
}

/** Numbers with 2+ digits in a text ("18mm" → "18", "2,400 sq ft" → "2400"). */
export function distinctiveNumbers(text: string): string[] {
  return [
    ...new Set(
      (text.match(/\d[\d,.]*\d|\d{2,}/g) || [])
        .map((n) => n.replace(/[,.](?=\d{3}\b)/g, '').replace(/[.,]$/, ''))
        .filter((n) => n.replace(/\D/g, '').length >= 2),
    ),
  ];
}

/**
 * The cited facts that actually show up in the caption. A citation counts when a distinctive
 * word of the fact's label (for business/offer facts, also of its text) appears, or one of the
 * fact's numbers does — so captions in other languages or scripts that keep the names or
 * figures still count as grounded.
 */
export function groundedFacts(
  caption: string,
  cited: GroundingFact[],
): GroundingFact[] {
  const text = ` ${caption.toLowerCase().normalize('NFKD')} `;
  const captionNumbers = new Set(distinctiveNumbers(caption));
  return cited.filter((fact) => {
    const source =
      fact.kind === 'business' || fact.kind === 'offer'
        ? `${fact.label} ${fact.text}`
        : fact.label;
    if (distinctiveWords(source).some((w) => text.includes(w))) return true;
    return distinctiveNumbers(`${fact.label} ${fact.text}`).some((n) =>
      captionNumbers.has(n),
    );
  });
}

/** Character-trigram Jaccard similarity, 0..1 — cheap repetition check without embeddings. */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const t = ` ${s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()} `;
    const set = new Set<string>();
    for (let i = 0; i < t.length - 2; i += 1) set.add(t.slice(i, i + 3));
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter += 1;
  return inter / (ga.size + gb.size - inter);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** Dimensions kept for repetition checks (see migration 0154). */
export const REPEAT_EMBEDDING_DIMS = 256;

/**
 * The first `dims` values of an embedding, re-normalised to unit length. Matryoshka-trained
 * models (OpenAI text-embedding-3, Gemini embeddings) keep meaning in the prefix, so this is a
 * valid compact embedding. Null when the vector is missing or too short.
 */
export function embeddingPrefix(
  vector: number[] | null | undefined,
  dims = REPEAT_EMBEDDING_DIMS,
): number[] | null {
  if (!Array.isArray(vector) || vector.length < dims) return null;
  const head = vector.slice(0, dims);
  const norm = Math.sqrt(head.reduce((sum, x) => sum + x * x, 0));
  if (!norm || !Number.isFinite(norm)) return null;
  return head.map((x) => x / norm);
}

/** Thresholds above which a draft counts as a repeat. */
export const OWN_REPEAT_TRIGRAM = 0.55;
export const OWN_REPEAT_COSINE = 0.92;
export const CROSS_ORG_REPEAT_COSINE = 0.9;

/** Weekday + "HH:mm" posting slot in the org's timezone. */
export interface PostingTime {
  /** 0 = Sunday … 6 = Saturday; omit for any day. */
  weekday?: number;
  time: string;
}

/**
 * Concrete publish times for `count` posts between `from` and `from + days`, spread evenly
 * over the days, on the org's preferred times (local time in `timeZone`).
 */
export function planSlots(
  count: number,
  opts: { from: Date; days: number; times: PostingTime[]; timeZone: string },
): Date[] {
  const times = opts.times.length ? opts.times : [{ time: '10:00' }];
  const candidates: Date[] = [];
  for (let d = 0; d < opts.days; d += 1) {
    const day = new Date(opts.from.getTime() + d * 86_400_000);
    const { year, month, dayOfMonth, weekday } = localParts(day, opts.timeZone);
    for (const t of times) {
      if (t.weekday !== undefined && t.weekday !== weekday) continue;
      const [hh, mm] = t.time.split(':').map((n) => Number(n));
      const at = zonedTimeToUtc(
        year,
        month,
        dayOfMonth,
        hh || 0,
        mm || 0,
        opts.timeZone,
      );
      if (at.getTime() > opts.from.getTime() + 30 * 60_000) candidates.push(at);
    }
  }
  candidates.sort((a, b) => a.getTime() - b.getTime());
  if (!candidates.length || count <= 0) return [];
  if (count >= candidates.length) return candidates.slice(0, count);
  // Even spread across the window.
  const out: Date[] = [];
  const step = candidates.length / count;
  for (let i = 0; i < count; i += 1) out.push(candidates[Math.floor(i * step)]);
  return out;
}

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    dayOfMonth: Number(get('day')),
    weekday: weekdays.indexOf(get('weekday')),
  };
}

/** UTC instant of a wall-clock time in `timeZone` (two-pass offset correction handles DST). */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset = (t: number) => {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date(t));
    const g = (type: string) => Number(p.find((x) => x.type === type)?.value);
    return (
      Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - t
    );
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
