import { topicWords } from './site-blog-ai.util.js';

/**
 * G9.5 local pages ("Statuario marble in Jaipur"). They help only when each says something true
 * and specific about that city; copies with the city name swapped are doorway pages, which
 * Google penalises. So a page goes into Google only when it passes these checks, and a business
 * can add only a few a month.
 */

/** New local pages a business can make per calendar month. */
export const LOCAL_PAGES_PER_MONTH = 4;
/** Cities a business can list as served. */
export const MAX_CITIES = 30;
/** The owner's own words a page needs (intro + local work + delivery + answers). */
export const MIN_OWN_WORDS = 80;
/** Shared-word share above which two local pages count as copies of each other. */
export const MAX_OVERLAP = 0.6;

const slugPart = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 70);

/** "/in/jaipur" or "/in/jaipur/statuario-marble". */
export function localSlug(city: string, product: string | null): string {
  const c = slugPart(city);
  return product ? `${c}/${slugPart(product)}` : c;
}

/** "jaipur" → "Jaipur"; trims and collapses spaces. Null when it isn't a usable city name. */
export function cleanCity(input: string): string | null {
  const city = String(input ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!city || !/[\p{L}]/u.test(city) || /[<>{}\\/|]/.test(city)) return null;
  return city
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** /in routes: the list of areas, or one local page. Null for anything else. */
export function localRoute(
  path: string,
): { kind: 'list' } | { kind: 'page'; slug: string } | null {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'in') return null;
  if (parts.length === 1) return { kind: 'list' };
  if (parts.length > 3) return null;
  return { kind: 'page', slug: parts.slice(1).join('/') };
}

export interface LocalProof {
  /** Enquiries from people in this city. */
  enquiries: number;
  /** Of those, how many bought. */
  customers: number;
}

export interface LocalText {
  intro: string;
  localWork: string;
  deliveryNote: string;
  faqs: { q: string; a: string }[];
}

const words = (text: string) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;

export const ownText = (p: LocalText) =>
  [
    p.intro,
    p.localWork,
    p.deliveryNote,
    ...p.faqs.flatMap((f) => [f.q, f.a]),
  ].join(' ');

/** Shared-word share between two texts (shared distinctive words over the smaller set). */
export function textOverlap(a: string, b: string): number {
  const x = topicWords(a);
  const y = topicWords(b);
  if (x.size < 5 || y.size < 5) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size);
}

export type QualityIssue =
  | { kind: 'few_words'; words: number; need: number }
  | { kind: 'no_local_proof' }
  | { kind: 'copy_of'; title: string; overlap: number };

/**
 * Whether a local page may go into Google. It needs enough of the owner's own words, something
 * real about this city (customers there, or local work and answers written by the owner), and it
 * must not be a copy of another local page with the city swapped.
 */
export function localQuality(
  page: LocalText & { city: string },
  proof: LocalProof,
  others: (LocalText & { title: string; city: string })[],
): { indexable: boolean; issues: QualityIssue[]; ownWords: number } {
  const issues: QualityIssue[] = [];
  const text = ownText(page);
  const ownWords = words(text);
  if (ownWords < MIN_OWN_WORDS) {
    issues.push({ kind: 'few_words', words: ownWords, need: MIN_OWN_WORDS });
  }
  const answered = page.faqs.filter((f) => f.q.trim() && f.a.trim()).length;
  if (proof.customers < 1 && !(words(page.localWork) >= 20 || answered >= 2)) {
    issues.push({ kind: 'no_local_proof' });
  }
  // City names would make every page look different; compare without them.
  const strip = (t: string, city: string) =>
    t.replace(
      new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      ' ',
    );
  const mine = strip(text, page.city);
  for (const o of others) {
    const overlap = textOverlap(mine, strip(ownText(o), o.city));
    if (overlap >= MAX_OVERLAP) {
      issues.push({
        kind: 'copy_of',
        title: o.title,
        overlap: Math.round(overlap * 100) / 100,
      });
      break;
    }
  }
  return { indexable: issues.length === 0, issues, ownWords };
}

/** Cleans the owner's answers: both parts, max 8, sensible lengths. */
export function cleanFaqs(input: unknown): { q: string; a: string }[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((f: { q?: unknown; a?: unknown }) => ({
      q: (typeof f?.q === 'string' ? f.q : '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200),
      a: (typeof f?.a === 'string' ? f.a : '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1000),
    }))
    .filter((f) => f.q && f.a)
    .slice(0, 8);
}
