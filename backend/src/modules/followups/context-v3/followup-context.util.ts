/**
 * P14 pure helpers: the customer's real name, their language, what they already answered, and the code
 * checks every follow-up draft and every window-closed template must pass. No Nest, no DB.
 */
import {
  EMPTY_BUSINESS_VOCABULARY,
  kindWordsPattern,
  mentionsUse,
  namesUnit,
  productTermsInText,
  type BusinessVocabulary,
} from '../../products/business-vocabulary/business-vocabulary.util.js';
import {
  KNOWN_SLOTS,
  type CustomerLanguage,
  type DraftHit,
  type DraftTurn,
  type KnownSlot,
} from './contracts.js';

// ───────────────────────── Names ─────────────────────────

const PLACEHOLDER_NAMES =
  /^(unknown|customer|client|lead|contact|user|guest|n\/?a|na|null|undefined|none|test|sir|madam|mam|ma'am|ji|bhai|bhaiya|dear|friend)$/i;

/**
 * A name we may write to the customer, or null. Stricter than the template filler: a social handle
 * ("Mr_Rishav_Thakur_027", "rishav.thakur", "@rishav", "rishav027") is not a name, so the follow-up
 * uses no name instead of "Mr_Rishav_Thakur_027 ji".
 */
export function realCustomerName(
  raw: string | null | undefined,
): string | null {
  const s = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length > 40) return null;
  if (!/\p{L}/u.test(s)) return null;
  if (/[_@#/\\|<>{}[\]=+*~^$%]/.test(s)) return null;
  if (/\d/.test(s)) return null;
  if (/\.\S/.test(s) && !/^(mr|mrs|ms|dr|er|shri|smt)\.\s/i.test(s))
    return null; // rishav.thakur
  if (/^(whatsapp|wa|fb|facebook|instagram|ig|indiamart|meta)\b/i.test(s))
    return null;
  if (/\b(lead|contact|enquiry|inquiry|customer|user)\b/i.test(s)) return null;
  const words = s.split(' ');
  if (words.length > 4) return null;
  // One long lowercase word is usually two names glued into a handle ("saeedsamir", "rishavthakur").
  if (
    words.length === 1 &&
    s.length > 8 &&
    s === s.toLowerCase() &&
    /^[a-z]+$/.test(s)
  )
    return null;
  if (PLACEHOLDER_NAMES.test(s)) return null;
  // One letter, or a word without a vowel-ish sound (random letters like "Xyzq") is not a name.
  if (words.every((w) => w.replace(/[^\p{L}]/gu, '').length <= 1)) return null;
  return s;
}

/** First word of a real name, without a title ("Mr Rishav Thakur" → "Rishav"). */
export function firstName(name: string | null): string | null {
  if (!name) return null;
  const words = name
    .split(' ')
    .filter((w) => !/^(mr|mrs|ms|dr|er|shri|smt|sri)\.?$/i.test(w));
  return words[0] || null;
}

/** "[Audio]", "[Image] caption-less", "[sent 5 photos: …]": not words the customer said. */
export function isMediaPlaceholder(text: string): boolean {
  return /^\s*(\[[^\]]{1,80}\]\s*[/|,]?\s*)+$/.test(String(text || ''));
}

// ───────────────────────── Language ─────────────────────────

const HINGLISH_WORDS = new Set(
  (
    'hai hain hu hoon kya kyu kyun kab kaha kahan kaise kitna kitni kitne ji aap aapka apka aapko apko mera meri mujhe ' +
    ' hame humein chahiye chaiye bhai bhaiya nahi nhi nahin haan han theek thik accha acha achha karna karo kar kariye ' +
    'karenge ke ka ki ko se mein bhejo bhej bhejiye batao bataye bataiye dikhao dijiye lena dena wala wali wale abhi ' +
    'kal parso aaj bahut bohot jaldi thoda zyada sasta mehenga bata dena hoga hogi raha rahe rahi tha thi ' +
    'lagana lagwana ghar dukaan dukan paas shaam subah baje baad pehle pahle teen'
  ).split(' '),
);

/** english / hinglish / hindi of one text, or null when too short to tell. */
export function languageOfText(text: string): CustomerLanguage | null {
  const t = String(text || '');
  const deva = (t.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (deva > 0 && deva >= latin) return 'hindi';
  const words = t.toLowerCase().match(/[a-z']+/g) || [];
  if (!words.length) return null;
  const hits = words.filter((w) => HINGLISH_WORDS.has(w)).length;
  // Enough Hindi words for the length (an English sentence may hold one stray word).
  if (
    (hits >= 2 && hits / words.length >= 0.15) ||
    (words.length <= 3 && hits >= 1)
  )
    return 'hinglish';
  if (words.length >= 3) return 'english';
  return null;
}

/** The customer's language from their own messages (newest weigh most); english when unknown. */
export function customerLanguage(
  chat: DraftTurn[],
  fallback?: string | null,
): CustomerLanguage {
  const votes: Record<CustomerLanguage, number> = {
    english: 0,
    hinglish: 0,
    hindi: 0,
  };
  const mine = chat.filter((m) => m.role === 'customer').slice(-8);
  mine.forEach((m, i) => {
    const l = languageOfText(m.text);
    if (l) votes[l] += 1 + i / mine.length;
  });
  const best = (Object.keys(votes) as CustomerLanguage[]).sort(
    (a, b) => votes[b] - votes[a],
  )[0];
  if (votes[best] > 0) return best;
  const f = String(fallback || '').toLowerCase();
  if (f.startsWith('hi') && f.includes('ng')) return 'hinglish';
  if (f === 'hi' || f.startsWith('hindi')) return 'hindi';
  return 'english';
}

// ───────────────────────── Questions about a slot ─────────────────────────

/** How a seller asks for each slot (English, Hinglish, Hindi). */
const ASK: Record<KnownSlot, RegExp> = {
  use: /(kis|kaun\s?s[ae]|konsa|konse)\s+(kaam|jagah|area|room|purpose)|kaha?n?\s+(lag|use|lagwa)|what\s+(is\s+it\s+|will\s+it\s+be\s+|do\s+you\s+need\s+it\s+)?(for|used)|which\s+(area|room|application|purpose)|(for\s+)?what\s+purpose|application\s+kya|use\s+kya|किस\s+काम|कहाँ\s+लग|कहां\s+लग/i,
  city: /(kis|kaun\s?sa|konsa|kon\s?sa)\s+(city|shehar|sheher|jagah\s+se)|kaha?n?\s+se\s+(hai|ho|hain|bol|baat)|which\s+(city|location|place)|your\s+(city|location)|location\s+(kya|bata|share)|where\s+(are\s+you\s+(from|located)|is\s+(the\s+)?site)|किस\s+शहर|कहाँ\s+से|कहां\s+से/i,
  quantity:
    /kitn[aei]\s+(square|feet|foot|quantity|maal|area|kaam)|how\s+(much|many)\s+(square|quantity|area|feet)|quantity\s+(kitni|kya|batao|bata)|kitna\s+(area|chahiye)|(required|total)\s+(quantity|area)|कितन[ाेी]\s+(स्क्वायर|फीट|माल|एरिया)/i,
  budget:
    /budget|kitne\s+(tak|range)|price\s+range|range\s+(kya|batao|bata)|बजट/i,
  timeline:
    /kab\s+(tak|se|chahiye|start|shuru|lagana|lagwana)|when\s+(do\s+you\s+need|will\s+you\s+start|is\s+the|are\s+you\s+planning)|timeline|delivery\s+kab|कब\s+तक|कब\s+चाहिए/i,
  name: /(aapka|apka|your)\s+(shubh\s+)?(naam|name)|naam\s+(kya|bata)|may\s+i\s+know\s+your\s+name|आपका\s+नाम/i,
  product:
    /(kaun\s?sa|konsa|which)\s+(product|material|item|cheez|colou?r|shade|design|model|variety)/i,
  visit:
    /kab\s+aa(yenge|oge|sakte|na)|visit\s+(kab|karenge|plan)|when\s+(can|will)\s+you\s+(visit|come)|कब\s+आ/i,
};

/** Sentences of a text that ask something. */
export function questionSentences(text: string): string[] {
  const parts = String(text || '')
    .split(/(?<=[?？।!.\n])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.filter(
    (p) =>
      p.includes('?') ||
      /\b(kya|kitna|kitni|kitne|kab|kahan|kaha|kaun|konsa|batayein|bataiye|batao|bata\s+dijiye|bata\s+dena)\b/i.test(
        p,
      ),
  );
}

/** Asks with the business's own words: its kind words and units (business-vocabulary.util.ts). */
const productAskCache = new WeakMap<BusinessVocabulary, RegExp | null>();
function productAsk(vocab: BusinessVocabulary): RegExp | null {
  if (productAskCache.has(vocab)) return productAskCache.get(vocab)!;
  const kinds = kindWordsPattern(vocab);
  const re = kinds
    ? new RegExp(
        `(kaun\\s?sa|konsa|which)\\s+(${kinds})(?![\\p{L}])|(?<![\\p{L}])(${kinds})\\s+(ya|or)\\s+(${kinds})(?![\\p{L}])`,
        'iu',
      )
    : null;
  productAskCache.set(vocab, re);
  return re;
}
const HOW_MUCH = /(kitn[aei]|how\s+(much|many)|कितन[ाेी])/i;

function asksSlot(
  s: KnownSlot,
  qs: string,
  vocab: BusinessVocabulary,
): boolean {
  if (ASK[s].test(qs)) return true;
  if (s === 'product') return !!productAsk(vocab)?.test(qs);
  if (s === 'quantity') return HOW_MUCH.test(qs) && namesUnit(qs, vocab);
  return false;
}

/** The slots a text asks about. `vocab` adds the business's own kind words and units. */
export function slotsAsked(
  text: string,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): KnownSlot[] {
  const qs = questionSentences(text).join(' \n ');
  if (!qs) return [];
  return KNOWN_SLOTS.filter((s) => asksSlot(s, qs, vocab));
}

/**
 * Slots the chat itself answered: a seller asked for a slot and the customer's next message (within two
 * turns) was a real answer, not a question back.
 */
export function slotsAnsweredInChat(
  chat: DraftTurn[],
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): Partial<Record<KnownSlot, string>> {
  const out: Partial<Record<KnownSlot, string>> = {};
  for (let i = 0; i < chat.length; i++) {
    const m = chat[i];
    if (m.role === 'customer') continue;
    const asked = slotsAsked(m.text, vocab);
    if (!asked.length) continue;
    const reply = chat.slice(i + 1, i + 3).find((x) => x.role === 'customer');
    const t = reply?.text?.trim() || '';
    if (!t || t.endsWith('?') || t.length > 300) continue;
    for (const s of asked) if (!out[s]) out[s] = t.slice(0, 80);
  }
  return out;
}

/**
 * Slots a customer-file fact answers (from its slot key and text). Language words are built in; the
 * business's uses, units, kind words and product names come from `vocab`.
 */
export function slotOfFact(
  slotKey: string | null | undefined,
  text: string,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): KnownSlot | null {
  const k = `${slotKey || ''} ${text}`.toLowerCase();
  if (/\b(city|location|town|district|state|shehar)\b/.test(k)) return 'city';
  if (
    /\b(use|usage|application|purpose|room)\b/.test(k) ||
    mentionsUse(k, vocab)
  )
    return 'use';
  if (
    /\b(square|quantity|qty|area size|job size)\b/.test(k) ||
    namesUnit(k, vocab)
  )
    return 'quantity';
  if (/\b(budget|price range)\b/.test(k)) return 'budget';
  if (/\b(timeline|when|start date|deadline|by (next|this))\b/.test(k))
    return 'timeline';
  if (/\b(visit)\b/.test(k)) return 'visit';
  if (/\b(name)\b/.test(k)) return 'name';
  if (
    /\b(product|item|shade|colou?r|material|design|model|variety|lot)\b/.test(k) ||
    productTermsInText(k, vocab).length > 0
  )
    return 'product';
  return null;
}

/** Profile labels (org lead fields) → slot. */
export function slotOfLabel(
  label: string,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): KnownSlot | null {
  return slotOfFact(label, '', vocab);
}

// ───────────────────────── Draft checks ─────────────────────────

const NO_REASON =
  /^(hi|hello|hey|namaste|namaskar|dear)?[\s,!.\p{L}]{0,25}?(just\s+)?(checking\s+in|following\s+up|follow\s+up|any\s+update|koi\s+update|kuch\s+update|bas\s+puchna\s+tha|yaad\s+dila)/iu;

function tokens(t: string): Set<string> {
  return new Set(
    (t.toLowerCase().match(/[\p{L}\d]+/gu) || []).filter((w) => w.length > 2),
  );
}

export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
}

/** Handle-looking word next to an address word ("Mr_Rishav_Thakur_027 ji", "Hi rishav027,"). */
const HANDLE_IN_TEXT =
  /(?:^|\s)(?:\S*[_@]\S*|[a-z]+\d+[a-z\d]*)(?=\s*(?:ji|sir|madam|,|!))/i;

export const FOLLOWUP_MAX_CHARS = 450;

/** Every code check on a follow-up draft. Empty = clean. */
export function checkFollowupDraft(input: {
  text: string;
  known: Partial<Record<KnownSlot, string>>;
  rawName: string | null;
  cleanName: string | null;
  language: CustomerLanguage;
  unanswered: string[];
  /** The business's own words (kind words, units) for spotting re-asked questions. */
  vocab?: BusinessVocabulary;
}): DraftHit[] {
  const vocab = input.vocab ?? EMPTY_BUSINESS_VOCABULARY;
  const hits: DraftHit[] = [];
  const text = String(input.text || '').trim();
  if (!text) return [{ kind: 'no_reason', detail: 'empty' }];

  for (const s of slotsAsked(text, vocab)) {
    if (input.known[s])
      hits.push({
        kind: 'asks_known',
        detail: `${s} (already: ${input.known[s]})`,
      });
  }
  const raw = String(input.rawName || '').trim();
  if (
    raw &&
    !input.cleanName &&
    raw.length >= 3 &&
    text.toLowerCase().includes(raw.toLowerCase())
  ) {
    hits.push({ kind: 'raw_handle', detail: raw });
  } else if (HANDLE_IN_TEXT.test(text)) {
    hits.push({
      kind: 'raw_handle',
      detail: (text.match(HANDLE_IN_TEXT)?.[0] || '').trim(),
    });
  }
  const got = languageOfText(text);
  if (got && got !== input.language) {
    // Hinglish and English mix often; only clear flips count.
    const clear =
      got === 'hindi' ||
      input.language === 'hindi' ||
      (input.language === 'english' &&
        got === 'hinglish' &&
        (text.toLowerCase().match(/[a-z']+/g) || []).length >= 4) ||
      (input.language === 'hinglish' &&
        got === 'english' &&
        (text.match(/\s+/g) || []).length >= 7);
    if (clear)
      hits.push({
        kind: 'wrong_language',
        detail: `${got}, customer writes ${input.language}`,
      });
  }
  const firstLine = text.split(/[.!?\n]/)[0] || '';
  if (text.length < 25 || (NO_REASON.test(firstLine) && text.length < 90)) {
    hits.push({ kind: 'no_reason', detail: 'only checks in' });
  }
  for (const u of input.unanswered) {
    if (u && similarity(text, u) >= 0.7) {
      hits.push({ kind: 'repeats_unanswered', detail: u.slice(0, 80) });
      break;
    }
  }
  // A question the customer already ignored is not asked again in other words (golden set: "how many
  // <unit>?" re-asked after three unanswered asks).
  const ignored = new Set(input.unanswered.flatMap((u) => slotsAsked(u, vocab)));
  const reAsked = slotsAsked(text, vocab).filter(
    (s) => ignored.has(s) && !input.known[s],
  );
  if (reAsked.length && !hits.some((h) => h.kind === 'repeats_unanswered')) {
    hits.push({
      kind: 'repeats_unanswered',
      detail: `asks ${reAsked.join(', ')} again after no answer`,
    });
  }
  if (text.length > FOLLOWUP_MAX_CHARS)
    hits.push({ kind: 'too_long', detail: `${text.length} characters` });
  return hits;
}

/** Plain-English fix notes for one rewrite. */
export function fixNotes(hits: DraftHit[], language: CustomerLanguage): string {
  const lines = hits.map((h) => {
    switch (h.kind) {
      case 'asks_known':
        return `- You asked about ${h.detail}. Do not ask it again; use the answer.`;
      case 'raw_handle':
        return `- "${h.detail}" is a handle, not a name. Use no name.`;
      case 'wrong_language':
        return `- Write in ${language} (the customer's language).`;
      case 'no_reason':
        return '- Give one real, specific reason to reply (from the facts), not a check-in.';
      case 'repeats_unanswered':
        return `- It repeats what the customer did not answer (${h.detail}). Do not ask that again; give something useful instead (a price range, photos, a call slot).`;
      case 'too_long':
        return `- Keep it under ${FOLLOWUP_MAX_CHARS} characters.`;
      case 'policy':
        return `- Policy: ${h.detail}`;
    }
  });
  return lines.join('\n');
}

// ───────────────────────── Window-closed templates ─────────────────────────

export type TemplatePreviewLite = {
  id: string;
  name: string;
  bodyText: string;
  values: string[];
  bodyVariables: string[];
  fallbacks: string[];
  missing: string[];
  blockedReason: string | null;
  text: string;
};

/**
 * Can this template go to this customer without saying anything untrue? Not when a value had to be made
 * up (a stand-in product, an unfilled date), when the text asks what the customer already answered, or
 * when it would address a handle. A dropped name is fine ("Namaste ji").
 */
export function templateFitsTruthfully(
  p: TemplatePreviewLite,
  known: Partial<Record<KnownSlot, string>>,
  dropped: string,
): { ok: true } | { ok: false; reason: string } {
  if (p.missing.length)
    return { ok: false, reason: `no value for ${p.missing.join(', ')}` };
  if (p.blockedReason) return { ok: false, reason: p.blockedReason };
  const madeUp = p.fallbacks.filter((v) => {
    const i = p.bodyVariables.indexOf(v);
    return (
      i >= 0 && p.values[i] !== dropped && !!String(p.values[i] || '').trim()
    );
  });
  if (madeUp.length)
    return { ok: false, reason: `stand-in value for ${madeUp.join(', ')}` };
  const asked = slotsAsked(p.text).filter((s) => known[s]);
  if (asked.length)
    return {
      ok: false,
      reason: `asks what the customer answered (${asked.join(', ')})`,
    };
  if (HANDLE_IN_TEXT.test(p.text))
    return { ok: false, reason: 'would address a handle' };
  return { ok: true };
}
