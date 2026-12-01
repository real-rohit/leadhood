/**
 * Stone Gyaan lookup (keyword scoring, no AI call) and Rate Index maths. Pure.
 * `lookup` returns null when it is not sure: the relay then asks the vendor.
 */

export interface KnowledgeEntry {
  material: string;
  aliases: string[];
  approved: boolean;
  usage?: string | null;
  thicknessOptions?: string[];
  finishes?: string[];
  pros?: string | null;
  cons?: string | null;
  care?: string | null;
  faq: { q: string; a: string; approved?: boolean }[];
}

export interface KnowledgeAnswer {
  answer: string;
  confidence: number;
  material: string;
  source: 'faq' | 'field';
}

const STOP = new Set(
  'a an the is are was be of to in on for and or it this that what which how does do can you me my we our your with from at by as please tell about any there have has will would should could i'.split(' '),
);

export function normalizeMaterial(s: string | null | undefined): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(s: string): string[] {
  return normalizeMaterial(s)
    .split(' ')
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map((t) => (t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t));
}

/** Overlap of two token sets (Dice coefficient), 0–1. */
export function tokenScore(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common++;
  return (2 * common) / (A.size + B.size);
}

/** The approved entry for a material, by exact name or alias; else a name contained in the text. */
export function findEntry<T extends KnowledgeEntry>(entries: T[], material: string): T | null {
  const m = normalizeMaterial(material);
  if (!m) return null;
  const approved = entries.filter((e) => e.approved);
  const names = (e: T) => [e.material, ...(e.aliases ?? [])].map(normalizeMaterial).filter(Boolean);
  return (
    approved.find((e) => names(e).includes(m)) ??
    approved
      .map((e) => ({ e, len: Math.max(0, ...names(e).filter((n) => ` ${m} `.includes(` ${n} `)).map((n) => n.length)) }))
      .filter((x) => x.len > 0)
      .sort((a, b) => b.len - a.len)[0]?.e ??
    null
  );
}

const FIELD_INTENTS: { re: RegExp; field: keyof KnowledgeEntry; label: string }[] = [
  { re: /\b(thick|thickness|mm)\b/, field: 'thicknessOptions', label: 'Available thickness' },
  { re: /\b(finish|finishes|polish|polished|honed|leather|flamed)\b/, field: 'finishes', label: 'Available finishes' },
  { re: /\b(use|usage|used|where|flooring|kitchen|wall|outdoor|bathroom)\b/, field: 'usage', label: 'Usage' },
  { re: /\b(care|clean|cleaning|maintain|maintenance|stains?)\b/, field: 'care', label: 'Care' },
  { re: /\b(disadvantage|cons|problem|drawback|weak)\b/, field: 'cons', label: 'Points to note' },
  { re: /\b(advantage|pros|benefit|good|strong|durable)\b/, field: 'pros', label: 'Good points' },
];

/** Minimum FAQ score to answer without the vendor. */
export const FAQ_MIN_SCORE = 0.6;

export function lookupAnswer(entries: KnowledgeEntry[], material: string, question: string): KnowledgeAnswer | null {
  const entry = findEntry(entries, material);
  if (!entry || !question?.trim()) return null;
  // Questions about this lot (rate, stock, photos, delivery) always go to the vendor.
  if (/\b(rate|price|stock|available|availability|photo|picture|video|lot|delivery|dispatch|when|kitne|kitna)\b/i.test(question)) return null;
  let best: { a: string; score: number } | null = null;
  for (const f of entry.faq ?? []) {
    if (!f.approved || !f.q?.trim() || !f.a?.trim()) continue;
    const score = tokenScore(question, f.q);
    if (!best || score > best.score) best = { a: f.a.trim(), score };
  }
  if (best && best.score >= FAQ_MIN_SCORE) return { answer: best.a, confidence: Math.round(best.score * 100) / 100, material: entry.material, source: 'faq' };
  const q = normalizeMaterial(question);
  const hits = FIELD_INTENTS.filter((i) => i.re.test(q));
  if (hits.length !== 1) return null; // none, or a mixed question: not sure
  const { field, label } = hits[0];
  const value = entry[field];
  const text = Array.isArray(value) ? value.filter(Boolean).join(', ') : typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  return { answer: `${label}: ${text}`, confidence: 0.7, material: entry.material, source: 'field' };
}

// ── Rate Index ───────────────────────────────────────────────────────────────────────────────────

export interface RateSample {
  material: string;
  city: string;
  rate: number;
}

export interface RatePoint {
  material: string;
  city: string;
  minRate: number;
  medianRate: number;
  maxRate: number;
  sampleCount: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** One point per material × city, plus a city '' point per material (all cities). */
export function buildRatePoints(samples: RateSample[]): RatePoint[] {
  const groups = new Map<string, { material: string; city: string; rates: number[] }>();
  const add = (material: string, city: string, rate: number) => {
    const key = `${material}\u0000${city}`;
    const g = groups.get(key) ?? { material, city, rates: [] };
    g.rates.push(rate);
    groups.set(key, g);
  };
  for (const s of samples) {
    const material = normalizeMaterial(s.material);
    if (!material || !(s.rate > 0)) continue;
    const city = normalizeMaterial(s.city);
    add(material, '', s.rate);
    if (city) add(material, city, s.rate);
  }
  return [...groups.values()].map((g) => ({
    material: g.material,
    city: g.city,
    minRate: r2(Math.min(...g.rates)),
    medianRate: r2(median(g.rates)),
    maxRate: r2(Math.max(...g.rates)),
    sampleCount: g.rates.length,
  }));
}

/** Range over stored daily points (median weighted by samples). null under `minSamples`. */
export function combineRatePoints(
  points: { minRate: number; medianRate: number; maxRate: number; sampleCount: number }[],
  minSamples = 3,
): { min: number; median: number; max: number; samples: number } | null {
  const ps = points.filter((p) => p.sampleCount > 0 && p.medianRate > 0);
  const samples = ps.reduce((s, p) => s + p.sampleCount, 0);
  if (samples < minSamples) return null;
  return {
    min: r2(Math.min(...ps.map((p) => p.minRate))),
    median: r2(ps.reduce((s, p) => s + p.medianRate * p.sampleCount, 0) / samples),
    max: r2(Math.max(...ps.map((p) => p.maxRate))),
    samples,
  };
}
