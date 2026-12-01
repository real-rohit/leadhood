/**
 * G11.2: link helpers for the blog editor — rank the business's own pages, posts and products for
 * the selected words, find words in a post that should link somewhere, and spot weak links.
 * Pure functions; tested by `npm run test:links` (scripts/check-blog-links.ts).
 */

export type Target = { kind: 'page' | 'post' | 'product'; title: string; path: string; keyphrase?: string | null };

const STOP = new Set([
  'the', 'and', 'for', 'with', 'your', 'you', 'our', 'are', 'how', 'what', 'which', 'why', 'from', 'that', 'this', 'into',
  'about', 'many', 'people', 'ask', 'also', 'more', 'very', 'have', 'will', 'can', 'all', 'any', 'some', 'when', 'than', 'then',
  'they', 'them', 'their', 'there', 'here', 'just', 'like', 'get', 'got', 'use', 'used', 'one', 'two', 'too', 'yes',
  'aur', 'hai', 'kya', 'ke', 'ki', 'ka', 'mein', 'se', 'ko', 'bhi', 'nahi', 'liye',
]);

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/** Targets that share words with the selection, best first (keyphrase words count double). */
export function rankTargets(targets: Target[], selection: string): (Target & { score: number })[] {
  const sel = new Set(words(selection));
  if (!sel.size) return [];
  return targets
    .map((t) => {
      const title = new Set(words(t.title));
      const kp = new Set(words(t.keyphrase ?? ''));
      let score = 0;
      for (const w of sel) {
        if (kp.has(w)) score += 2;
        else if (title.has(w)) score += 1;
      }
      return { ...t, score: score / Math.max(1, sel.size) };
    })
    .filter((t) => t.score > 0)
    .sort((a, b) => b.score - a.score);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A phrase as a whole-word, any-case pattern (Hindi letters too). */
export function phrasePattern(phrase: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase.trim()).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu');
}

/** The words a target is linked from: its keyphrase, and its title when it is short. */
export function targetPhrases(t: Target): string[] {
  const out: string[] = [];
  const count = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
  if (t.keyphrase && count(t.keyphrase) >= 2) out.push(t.keyphrase.trim());
  if (count(t.title) >= 2 && count(t.title) <= 5) out.push(t.title.trim());
  return out;
}

/** Link words that tell the reader nothing ("click here"). */
const GENERIC = /^(click here|here|read more|more|this|this link|link|learn more|details|yahan|yahan click karein|यहाँ|यहां|और पढ़ें)$/i;

export function isGenericAnchor(text: string): boolean {
  return GENERIC.test(text.replace(/[.!:]+$/, '').trim());
}
