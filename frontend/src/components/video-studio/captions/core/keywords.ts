/**
 * Keyword emphasis: product names, prices and numbers light up in the emphasis colour.
 * The AI passes `captions.keywords` (words or multi-word phrases); numbers and prices are found
 * automatically unless `autoEmphasis: false`.
 */

/** Lowercase, strip punctuation at the edges (keeps ₹, %, digits, Devanagari). */
export function normalizeToken(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFC')
    // Hindi full stops (danda \u0964 / \u0965) too, so "\u0939\u094B\u0902\u0917\u0947\u0964" matches the keyword "\u0939\u094B\u0902\u0917\u0947".
    .replace(/^[\s"'\u201C\u201D\u2018\u2019()[\]{}<>.,!?;:\u00A1\u00BF\u2026\u2014\u2013\u0964\u0965-]+|[\s"'\u201C\u201D\u2018\u2019()[\]{}<>.,!?;:\u00A1\u00BF\u2026\u2014\u2013\u0964\u0965-]+$/g, '');
}

const CURRENCY = /^(\u20B9|rs\.?|inr|\$|usd|\u20AC|\u00A3)/i;
const NUMBERISH = /^[\u20B9$\u20AC\u00A3]?\d[\d,.]*(k|l|lakh|lac|cr|crore|m|%|\/-|x|sqft|ft|mm)?$/i;
/** Devanagari digits too. */
const DEVANAGARI_NUM = /^[\u20B9]?[\u0966-\u096F][\u0966-\u096F,.]*$/;

/** True for 1,250 / ₹999 / 50% / 2x / 12mm / ३०० … */
export function isNumberish(text: string): boolean {
  const t = normalizeToken(text).replace(CURRENCY, '').trim() || normalizeToken(text);
  return NUMBERISH.test(t) || DEVANAGARI_NUM.test(t) || /^[\u20B9$\u20AC\u00A3]\d/.test(normalizeToken(text));
}

export function isCurrencyWord(text: string): boolean {
  const t = normalizeToken(text);
  return t === '₹' || t === 'rs' || t === 'rupees' || t === 'rupaye' || t === 'inr' || t === 'रुपये';
}

/**
 * Marks which word indexes are emphasised. Multi-word keywords ("Italian marble") match a run
 * of consecutive words. A currency word next to a number ("Rs 999") is emphasised with it.
 */
export function emphasisMask(words: { text: string }[], keywords: string[] = [], auto = true): boolean[] {
  const norm = words.map((w) => normalizeToken(w.text));
  const mask = norm.map(() => false);
  const phrases = keywords
    .filter((k) => typeof k === 'string')
    .map((k) => k.split(/\s+/).map(normalizeToken).filter(Boolean))
    .filter((p) => p.length > 0 && p.length <= 6)
    // Longest phrases first so "italian marble" wins over "marble".
    .sort((a, b) => b.length - a.length);

  for (const phrase of phrases) {
    for (let i = 0; i + phrase.length <= norm.length; i++) {
      let ok = true;
      for (let j = 0; j < phrase.length; j++) {
        if (norm[i + j] !== phrase[j]) {
          ok = false;
          break;
        }
      }
      if (ok) for (let j = 0; j < phrase.length; j++) mask[i + j] = true;
    }
  }

  if (auto) {
    norm.forEach((t, i) => {
      if (!t) return;
      if (isNumberish(words[i].text)) {
        mask[i] = true;
        if (i > 0 && isCurrencyWord(words[i - 1].text)) mask[i - 1] = true;
        if (i + 1 < words.length && isCurrencyWord(words[i + 1].text)) mask[i + 1] = true;
      }
    });
  }
  return mask;
}

/** A small emoji map for the emoji_emphasis preset (marble/granite sales + common hooks). */
const EMOJI: [RegExp, string][] = [
  [/^(price|prices|rate|rates|offer|discount|sale|deal|\u20B9.*|rs.*|\d.*%)$/, '💰'],
  [/^(free|bonus|gift)$/, '🎁'],
  [/^(new|launch|latest|arrival|arrivals)$/, '✨'],
  [/^(best|top|premium|luxury|royal)$/, '👑'],
  [/^(fast|quick|today|now|instant)$/, '⚡'],
  [/^(home|house|villa|flat|kitchen|floor|flooring)$/, '🏠'],
  [/^(love|beautiful|stunning)$/, '😍'],
  [/^(call|whatsapp|message|dm)$/, '📲'],
  [/^(quality|strong|guarantee|warranty)$/, '💪'],
  [/^(marble|granite|stone|onyx|quartz|tiles?)$/, '💎'],
  [/^(hot|fire|trending)$/, '🔥'],
];

export function emojiFor(text: string): string | undefined {
  const t = normalizeToken(text);
  if (!t) return undefined;
  for (const [re, emoji] of EMOJI) if (re.test(t)) return emoji;
  if (isNumberish(text)) return '🔥';
  return undefined;
}
