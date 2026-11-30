/**
 * Audit R6 (sales task quality, 2026-11-10): two drafted-reply mistakes that are never sent and
 * never "fixed" by the AI rewrite. They go straight to a person (Validate hold, AI paused, a
 * "Flagged reply" task with the draft and the reason):
 *
 *  - Wrong name: the reply addresses the customer by a name that is not theirs. Prod: Kamlesh
 *    Kumar Goyal got "Ji Dinesh ji" because a second lead on the same chat ("Dinesh") had leaked
 *    into his lead state as `contact_name`, so the rule judge thought "Dinesh" was right.
 *    Only trusted sources count: the lead's own name and what the customer typed in the chat.
 *  - Rate conflict: the reply quotes a rate for a product that does not match a rate we already
 *    gave for it in this chat (or a second rate for it in the same reply). Prod: Lella was told
 *    "white range ₹95 se ₹150 per sqft", then "Venatino White ₹185 per sqft".
 *
 * Both are code checks (no model). They only look at addressed names ("Dinesh ji, …", "Hi Dinesh,")
 * and at ₹ figures tied to a product phrase, so ordinary replies pass.
 */

import { rupeeFiguresIn } from '../../utils/sales-guards.util.js';

// ---------------------------------------------------------------------------------------------
// Wrong name
// ---------------------------------------------------------------------------------------------

/** Words that may stand where a name stands but are not a name (titles, greetings, fillers). */
const NOT_A_NAME = new Set([
  'ji',
  'jee',
  'sir',
  'sirji',
  'madam',
  'mam',
  'maam',
  'ma',
  'bhai',
  'bhaiya',
  'bhaisahab',
  'didi',
  'saheb',
  'sahab',
  'sahib',
  'seth',
  'sethji',
  'sardar',
  'sarpanch',
  'babuji',
  'uncle',
  'aunty',
  'dear',
  'hi',
  'hii',
  'hello',
  'hey',
  'namaste',
  'namaskar',
  'namaskaar',
  'pranam',
  'ram',
  'jai',
  'shri',
  'shree',
  'mr',
  'mrs',
  'ms',
  'dr',
  'haan',
  'han',
  'ha',
  'haanji',
  'hanji',
  'ok',
  'okay',
  'thank',
  'thanks',
  'thankyou',
  'dhanyavaad',
  'dhanyawad',
  'shukriya',
  'sure',
  'bilkul',
  'zaroor',
  'jaroor',
  'theek',
  'thik',
  'achha',
  'accha',
  'acha',
  'great',
  'perfect',
  'good',
  'morning',
  'evening',
  'afternoon',
  'night',
  'welcome',
  'yes',
  'no',
  'sorry',
  'team',
  'customer',
  'friend',
  'aap',
  'aapka',
  'aapko',
  'aapne',
  'apka',
  'apko',
  'please',
  'kripya',
  'nice',
  'wonderful',
  'sahi',
  'bahut',
  'bohot',
  'very',
  'all',
  'everyone',
  'sab',
  'mitra',
  'partner',
  'boss',
  'brother',
  'bro',
]);

const HONORIFIC = "(?:ji|jee|sir|sahab|saheb|bhai|bhaiya|madam|mam|ma'am)";
const GREETING =
  '(?:ji|ji\\s+haan|haan\\s+ji|hi|hii|hello|hey|dear|namaste|namaskar|namaskaar|pranam|thank\\s*you|thanks|dhanyavaad|dhanyawad|shukriya)';
const NAME_WORD = "[A-Z][a-zA-Z']{1,20}";

/**
 * Names the reply addresses the customer with, from the start of the reply or of a line:
 *  "Dinesh ji, …", "Ji Dinesh ji, …", "Hi Dinesh, …", "Namaste Ramesh Kumar ji!", "Dear Ravi,".
 * A name not followed by a comma / ! / . / — is not counted ("Rahul ji aapko call karenge" names
 * a team member, it does not address the customer).
 */
export function addressedNamesIn(reply: string): string[] {
  const out: string[] = [];
  const re = new RegExp(
    `(?:^|\\n)\\s*(?:${GREETING}[\\s,!]+)?(${NAME_WORD}(?:\\s+${NAME_WORD})?)(?:\\s+${HONORIFIC})?\\s*[,!.—–-]`,
    'gi',
  );
  for (const m of (reply || '').matchAll(re)) {
    // The regex is case-insensitive for the greeting; a name must still start with a capital.
    const words = m[1]
      .split(/\s+/)
      .filter((w) => /^[A-Z]/.test(w) && !NOT_A_NAME.has(w.toLowerCase()));
    if (words.length) out.push(words.join(' '));
  }
  return out;
}

const tokens = (s: string | null | undefined): string[] =>
  String(s || '')
    .toLowerCase()
    .split(/[^a-z']+/)
    .map((t) => t.replace(/'/g, ''))
    .filter((t) => t.length >= 2);

export interface WrongNameInput {
  reply: string;
  /** The lead's own name (leads.name) and any other trusted name fields (form / person set). */
  trustedNames: Array<string | null | undefined>;
  /** Everything the customer typed in this chat that we have at hand. */
  customerText: string;
  /** Our bot's and company's names: "Priya, Stone eXpert" is a sign-off, not a wrong name. */
  ownNames?: Array<string | null | undefined>;
}

export interface WrongNameHit {
  name: string;
  /** For the task: who the reply should have addressed. */
  expected: string | null;
}

/**
 * The first addressed name that is not the customer's. A name word counts as known when it is a
 * word of a trusted name or the customer typed it; the extracted `contact_name` is NOT trusted
 * (that is how "Dinesh" reached Kamlesh). Returns null when every addressed name is known.
 * `confirmTyped` lets the caller check the full chat history for a candidate before blocking.
 */
export function findWrongAddressedName(i: WrongNameInput): WrongNameHit | null {
  const known = new Set<string>();
  for (const n of [...i.trustedNames, ...(i.ownNames || [])])
    for (const t of tokens(n)) known.add(t);
  const typed = new Set(tokens(i.customerText));
  for (const name of addressedNamesIn(i.reply)) {
    const words = tokens(name);
    if (!words.length) continue;
    if (words.some((w) => known.has(w) || typed.has(w))) continue;
    const expected =
      i.trustedNames.map((n) => String(n || '').trim()).find(Boolean) || null;
    return { name, expected };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Rate conflict
// ---------------------------------------------------------------------------------------------

/** Words that do not tell one product from another. */
const RATE_STOP = new Set([
  'marble',
  'granite',
  'stone',
  'quartzite',
  'onyx',
  'sandstone',
  'slab',
  'slabs',
  'tile',
  'tiles',
  'indian',
  'italian',
  'imported',
  'natural',
  'premium',
  'normal',
  'rate',
  'rates',
  'price',
  'prices',
  'range',
  'ka',
  'ki',
  'ke',
  'ko',
  'se',
  'hai',
  'hain',
  'tak',
  'is',
  'are',
  'the',
  'a',
  'an',
  'of',
  'for',
  'at',
  'and',
  'aur',
  'ya',
  'or',
  'with',
  'in',
  'per',
  'sqft',
  'sq',
  'ft',
  'sft',
  'mm',
  'block',
  'lot',
  'lots',
  'ex',
  'factory',
  'kishangarh',
  'from',
  'starts',
  'starting',
  'only',
  'just',
  'about',
  'around',
  'approx',
  'lagbhag',
  'wala',
  'wali',
  'vala',
  'vali',
  'ji',
  'sir',
  'yeh',
  'ye',
  'woh',
  'wo',
  'hamare',
  'paas',
  'apna',
  'aapke',
  'liye',
  'mein',
  'me',
  'par',
  'abhi',
  'currently',
  'our',
  'we',
  'have',
  'has',
  'it',
  'its',
  'this',
  'that',
  'thickness',
  'available',
  'stock',
  'rs',
  'inr',
  'rupees',
  'rupaye',
  'total',
  'gst',
  'extra',
  'plus',
  'including',
  'excluding',
  'delivered',
  'transport',
  'freight',
  'size',
  'feet',
  'x',
]);

export interface RateQuote {
  /** Product words before the figure (stop words, names and numbers removed). */
  terms: string[];
  /** Block / lot id when the text names one ("block 294", "5/1489"). */
  lotId: string | null;
  min: number;
  max: number;
  text: string;
}

const RANGE_GAP = /^\s*(?:se|to|-|–|—|till|tak)\s*$/i;
const LOT_RE =
  /\b(?:block|lot)\s*(?:no\.?|number|#)?\s*([A-Za-z]{0,4}[-\s]?\d[\w/-]*)/i;

/** Rate quotes (single figures and "₹95 se ₹150" ranges) with the product words they belong to. */
export function rateQuotesIn(
  text: string,
  ignoreWords: Iterable<string> = [],
): RateQuote[] {
  const ignore = new Set<string>();
  for (const w of ignoreWords) for (const t of tokens(w)) ignore.add(t);
  const src = text || '';
  const figures = rupeeFiguresIn(src);
  const out: RateQuote[] = [];
  let prevEnd = 0;
  for (let k = 0; k < figures.length; k++) {
    const f = figures[k];
    let min = f.value;
    let max = f.value;
    let end = f.index + f.text.length;
    const next = figures[k + 1];
    if (next && RANGE_GAP.test(src.slice(end, next.index))) {
      min = Math.min(f.value, next.value);
      max = Math.max(f.value, next.value);
      end = next.index + next.text.length;
      k++;
    }
    // The product phrase: from the previous figure (or the sentence start) up to this figure.
    let seg = src.slice(prevEnd, f.index);
    // Sentence start: the last . ! ? or line break that is not inside a number ("18.5 mm").
    let cut = -1;
    for (const m of seg.matchAll(/[.!?\n](?!\d)/g)) cut = m.index ?? cut;
    if (cut >= 0) seg = seg.slice(cut + 1);
    const lot = seg.match(LOT_RE);
    const terms = tokens(seg.replace(/\([^)]*\)/g, ' ')).filter(
      (t) => !RATE_STOP.has(t) && !ignore.has(t) && !/^\d/.test(t),
    );
    out.push({
      terms: [...new Set(terms)],
      lotId: lot ? String(lot[1]).toLowerCase().replace(/\s+/g, '') : null,
      min,
      max,
      text: src.slice(f.index, end).trim(),
    });
    prevEnd = end;
  }
  return out.filter((q) => q.terms.length > 0);
}

const isSubset = (a: string[], b: string[]) =>
  a.length > 0 && a.every((t) => b.includes(t));

/** Two quotes are about the same thing: one's product words all appear in the other's, same lot. */
function sameProduct(a: RateQuote, b: RateQuote): boolean {
  if (a.lotId && b.lotId && a.lotId !== b.lotId) return false;
  return isSubset(a.terms, b.terms) || isSubset(b.terms, a.terms);
}

export interface RateConflictInput {
  reply: string;
  /** Our earlier replies in this chat (oldest first is fine). */
  earlierReplies: string[];
  /** What the customer typed: a figure they named themselves ("185 de do") is negotiation, not a conflict. */
  customerText: string;
  /** Customer / bot / company names, so they never count as product words. */
  ignoreWords?: Array<string | null | undefined>;
}

export interface RateConflictHit {
  product: string;
  earlier: string;
  now: string;
}

const fits = (q: RateQuote, v: number) => v >= q.min - 0.5 && v <= q.max + 0.5;

/**
 * The first rate in the reply that disagrees with a rate already given for the same product:
 *  - a single rate outside an earlier range for a broader phrase ("white ₹95–150" → "Venatino White ₹185");
 *  - a different single rate for the same product and lot ("Burberry Beige ₹285" → "₹270");
 *  - two different single rates for the same product inside the reply itself.
 * Different blocks / lots may have different rates.
 */
export function findRateConflict(i: RateConflictInput): RateConflictHit | null {
  const ignore = (i.ignoreWords || []).filter(Boolean) as string[];
  const now = rateQuotesIn(i.reply, ignore);
  if (!now.length) return null;
  const customerNumbers = new Set(
    rupeeFiguresIn(i.customerText || '')
      .map((f) => f.value)
      .concat(
        [...String(i.customerText || '').matchAll(/\b(\d{2,6})\b/g)].map((m) =>
          Number(m[1]),
        ),
      ),
  );
  const earlier = i.earlierReplies.flatMap((r) => rateQuotesIn(r, ignore));
  for (let n = 0; n < now.length; n++) {
    const q = now[n];
    if (q.min !== q.max) continue; // a range in the reply is not checked against itself
    if (customerNumbers.has(q.min)) continue;
    const before = [...earlier, ...now.slice(0, n)];
    for (const e of before) {
      if (!sameProduct(e, q)) continue;
      const conflict =
        e.min !== e.max
          ? // a range only binds the products it covers: the range's words ⊂ this product's words
            isSubset(e.terms, q.terms) && !fits(e, q.min)
          : // one names a block and the other does not: a block may have its own rate
            !fits(e, q.min) && (e.lotId ?? null) === (q.lotId ?? null);
      if (conflict) {
        return { product: q.terms.join(' '), earlier: e.text, now: q.text };
      }
    }
  }
  return null;
}
