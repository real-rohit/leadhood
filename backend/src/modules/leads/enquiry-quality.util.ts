/**
 * Enquiry quality gate for AI-drafted enquiry lines.
 *
 * Problem this solves: the AI drafter was creating a new `needs_review` enquiry for almost every
 * customer message — "Photo enquiry", "Video shared", "Price", "ok thanks", "[Image]\n[Image]",
 * system strings like "CLIP dist=0.143" / "__VIDEO_ANALYSIS__" / "[System] …", and many re-phrasings
 * of the same request ("White marble similar to image", "Customer sent an image of white marble,
 * similar to Venatino White…"). One Instagram lead had 30 enquiry rows for one photo.
 *
 * Rules:
 *  - A line is a real enquiry only if, after removing filler words and media/system placeholders,
 *    at least one informative word is left (a material, colour, variety, finish…) OR it has a quantity.
 *  - Two lines for the same lead are the same enquiry when one's informative words are a subset of
 *    the other's (so re-phrasings collapse, but "Lava Gold Alaska" vs "Titanium Gold Alaska" stay apart).
 */

/** Strings the pipeline itself injects — never customer demand. */
const SYSTEM_PATTERNS: RegExp[] = [
  /\bclip\s*dist\s*=/i,
  /__[a-z_]+__/i,
  /^\s*\[system\]/i,
];

/** Media placeholders that appear in message text. */
const MEDIA_PLACEHOLDER =
  /\[(image|video|album|audio|sticker|document|file|gif)\]/gi;

/**
 * Filler words that never identify WHAT the customer wants. Material/colour/variety words
 * (marble, granite, white, beige, statuario, onyx…) are deliberately NOT here.
 */
const FILLER_WORDS = new Set<string>([
  // media / meta
  'photo',
  'photos',
  'image',
  'images',
  'img',
  'pic',
  'pics',
  'picture',
  'video',
  'videos',
  'clip',
  'reel',
  'link',
  'url',
  'instagram',
  'reference',
  'ref',
  'screenshot',
  'album',
  'enquiry',
  'enquiries',
  'inquiry',
  'inquiries',
  'enquire',
  'query',
  'requirement',
  'requirements',
  'request',
  'shared',
  'share',
  'sent',
  'send',
  'provided',
  'based',
  'match',
  'matched',
  'matching',
  'customer',
  'customers',
  'client',
  "customer's",
  'analysis',
  'content',
  'search',
  'results',
  // generic product words
  'product',
  'products',
  'material',
  'materials',
  'stone',
  'stones',
  'item',
  'items',
  'lot',
  'type',
  'kind',
  'sample',
  'design',
  'designs',
  'pattern',
  // conversational filler (EN)
  'the',
  'a',
  'an',
  'of',
  'for',
  'from',
  'by',
  'at',
  'as',
  'be',
  'to',
  'in',
  'on',
  'with',
  'and',
  'or',
  'is',
  'are',
  'was',
  'this',
  'that',
  'these',
  'those',
  'it',
  'its',
  'one',
  'ones',
  'some',
  'any',
  'similar',
  'like',
  'likely',
  'possibly',
  'probably',
  'looking',
  'look',
  'need',
  'needed',
  'want',
  'wants',
  'required',
  'require',
  'please',
  'pls',
  'plz',
  'kindly',
  'sir',
  'madam',
  'ji',
  'ok',
  'okay',
  'thanks',
  'thank',
  'you',
  'yes',
  'no',
  'not',
  'sorry',
  'your',
  'my',
  'me',
  'i',
  'we',
  'us',
  'our',
  'can',
  'could',
  'do',
  'does',
  'have',
  'has',
  'available',
  'avlable',
  'avail',
  'price',
  'pricr',
  'rate',
  'rates',
  'cost',
  'quote',
  'quotation',
  'cash',
  'call',
  'tomorrow',
  'morning',
  'today',
  'hi',
  'hello',
  'show',
  'see',
  'tell',
  'details',
  'info',
  'which',
  'what',
  'how',
  'much',
  'many',
  'only',
  'same',
  // Hinglish filler
  'haan',
  'han',
  'ha',
  'hai',
  'hain',
  'h',
  'nahi',
  'nahin',
  'kya',
  'ye',
  'yeh',
  'wo',
  'woh',
  'ka',
  'ki',
  'ke',
  'ko',
  'se',
  'me',
  'mein',
  'liye',
  'karke',
  'kar',
  'karo',
  'dikhao',
  'dikhavo',
  'bhejo',
  'bhej',
  'chahiye',
  'chaiye',
  'padega',
  'kitna',
  'kaisa',
  'dono',
  'bhi',
  'aur',
  // seen on the board 17 Oct — replies/greetings and context words with no material in them
  'shown',
  'nice',
  'hii',
  'hey',
  'kk',
  'ma', // ma'am → ma + am
  'am',
  'maam',
  'yah',
  'wala',
  'wali',
  'isme',
  'he',
  'something',
  'kijiye',
  'pik',
  'list',
  'dimensions',
  'days',
  'company',
  // where it goes, not what it is ("Marble for terrace" keeps marble + terrace)
  'ghar',
  'project',
  'flooring',
  'duplex',
  'bunglow',
  'bungalow',
  'exterior',
]);

function tokenize(name: string): string[] {
  return (
    name
      .toLowerCase()
      .replace(MEDIA_PLACEHOLDER, ' ')
      .replace(
        /https?:\/\/\S+/g,
        (url) => ` ${url.replace(/[^a-z0-9]+/g, ' ')} `,
      )
      // eslint-disable-next-line no-misleading-character-class -- whole Devanagari block (incl. matras) on purpose
      .split(/[^a-z0-9\u0900-\u097f]+/i)
      .map((t) => t.trim())
      .filter(Boolean)
  );
}

/** Informative words left after dropping filler, media placeholders and bare numbers. */
export function informativeTokens(name: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tokenize(name)) {
    if (FILLER_WORDS.has(t)) continue;
    if (/^\d+$/.test(t)) continue; // bare numbers (block nos. are kept via neighbours)
    if (t.length < 2) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function isSystemString(name: string): boolean {
  return SYSTEM_PATTERNS.some((re) => re.test(name));
}

/**
 * True when the line says nothing about WHAT the customer wants and carries no quantity —
 * e.g. "Photo enquiry", "Video shared", "Price", "[Image]\n[Image]", "ok. thanks", "CLIP dist=0.1".
 */
export function isJunkEnquiryLine(line: {
  requestedName: string;
  quantity?: string | null;
}): boolean {
  const name = (line.requestedName || '').trim();
  if (!name) return true;
  if (isSystemString(name)) return true;
  // parseFloat so "500 sqft" / "2.5 ton" count as a quantity (Number() gives NaN for those).
  const hasQty = line.quantity != null && parseFloat(String(line.quantity)) > 0;
  if (hasQty) return false;
  return informativeTokens(name).length === 0;
}

/**
 * Same enquiry if one's informative words are fully contained in the other's.
 * Empty sets never match (those lines are junk and handled separately).
 */
function isSubset(small: Set<string>, big: Set<string>): boolean {
  for (const t of small) if (!big.has(t)) return false;
  return true;
}

/** Block / lot numbers in the line ("KS-676/7" → 676, 7). */
function numberTokens(name: string): Set<string> {
  return new Set(tokenize(name).filter((t) => /^\d+$/.test(t)));
}

export function isSameEnquiry(a: string, b: string): boolean {
  const ta = new Set(informativeTokens(a));
  const tb = new Set(informativeTokens(b));
  if (ta.size === 0 || tb.size === 0) return false;
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  if (!isSubset(small, big)) return false;
  // Different block numbers are different stock ("Block KS 41/62" vs "Block KS-676/7").
  const na = numberTokens(a);
  const nb = numberTokens(b);
  if (na.size && nb.size && !isSubset(na, nb) && !isSubset(nb, na)) {
    return false;
  }
  return true;
}

/**
 * Vendor / supplier leads sell TO us — their messages are offers, not buyer enquiries.
 */
export function isVendorLead(lead: {
  segmentSlug?: string | null;
  segmentLabel?: string | null;
  tags?: string[] | null;
  aiMemory?: Record<string, unknown> | null;
}): boolean {
  const re = /vendor|suppl|supl/i;
  if (lead.segmentSlug && re.test(lead.segmentSlug)) return true;
  if (lead.segmentLabel && re.test(lead.segmentLabel)) return true;
  if (
    Array.isArray(lead.tags) &&
    lead.tags.some((t) => /type:\s*vendor/i.test(String(t)))
  ) {
    return true;
  }
  const leadType = lead.aiMemory?.lead_type ?? lead.aiMemory?.leadType;
  if (typeof leadType === 'string' && re.test(leadType)) return true;
  return false;
}
