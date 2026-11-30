/**
 * Request keys (package D5): the words of a product request with filler removed, sorted, so the
 * same request typed a little differently ("white marble rate pls" / "rate of white marble") gets the
 * same key. Generic: only everyday words of English and common chat Hinglish are dropped, never a
 * product word. Numbers stay (18 mm and 20 mm are different requests).
 */
const FILLER = new Set([
  // English
  'a',
  'an',
  'the',
  'is',
  'are',
  'am',
  'be',
  'do',
  'does',
  'have',
  'has',
  'i',
  'me',
  'my',
  'we',
  'you',
  'your',
  'it',
  'this',
  'that',
  'these',
  'those',
  'of',
  'for',
  'to',
  'in',
  'on',
  'at',
  'with',
  'and',
  'or',
  'any',
  'some',
  'please',
  'pls',
  'plz',
  'kindly',
  'want',
  'need',
  'looking',
  'show',
  'send',
  'share',
  'give',
  'tell',
  'can',
  'could',
  'would',
  'what',
  'which',
  'how',
  'much',
  'price',
  'prices',
  'rate',
  'rates',
  'cost',
  'available',
  'availability',
  'stock',
  'photo',
  'photos',
  'pic',
  'pics',
  'picture',
  'pictures',
  'image',
  'images',
  'details',
  'detail',
  'sir',
  'madam',
  'ji',
  'hi',
  'hello',
  'ok',
  'okay',
  'yes',
  'also',
  'more',
  'like',
  'about',
  'get',
  'got',
  'one',
  'ones',
  // Common chat Hinglish
  'ka',
  'ki',
  'ke',
  'ko',
  'hai',
  'hain',
  'h',
  'kya',
  'kitna',
  'kitne',
  'kitni',
  'bhai',
  'bhaiya',
  'bhejo',
  'bhej',
  'dikhao',
  'dikha',
  'do',
  'de',
  'dijiye',
  'chahiye',
  'chaiye',
  'mujhe',
  'humko',
  'aap',
  'apke',
  'aapke',
  'wala',
  'wali',
  'wale',
  'mein',
  'me',
  'se',
  'aur',
  'bhi',
  'koi',
  'kuch',
]);

/** Lower case, accents removed, letters and digits only. */
export function normaliseText(text: string): string {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // business-words: ok (measure units)
    .replace(/(\d)\s*(mm|cm|ft|sqft|in|m)\b/g, '$1$2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function requestWords(text: string): string[] {
  const out: string[] = [];
  for (const w of normaliseText(text).split(/\s+/)) {
    if (!w || FILLER.has(w)) continue;
    if (w.length < 2 && !/\d/.test(w)) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

/** The key pairs are stored and matched on. '' when nothing is left. */
export function requestKey(text: string): string {
  return requestWords(text).sort().join(' ').slice(0, 300);
}

const numbers = (words: string[]) =>
  words
    .filter((w) => /\d/.test(w))
    .sort()
    .join(' ');

/** 0–1: how alike two keys are (word overlap). Different numbers = 0. */
export function keySimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const wa = a.split(' ');
  const wb = b.split(' ');
  if (numbers(wa) !== numbers(wb)) return 0;
  const sa = new Set(wa);
  const sb = new Set(wb);
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / (sa.size + sb.size - inter);
}

/**
 * Exact or near-exact repeat. Short keys (one or two words) must be equal: a near match on two words
 * is a different request ("white marble" vs "white granite").
 */
export function keyMatches(a: string, b: string, minSimilarity = 0.8): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const short = Math.min(a.split(' ').length, b.split(' ').length);
  if (short < 3) return false;
  return keySimilarity(a, b) >= minSimilarity;
}
