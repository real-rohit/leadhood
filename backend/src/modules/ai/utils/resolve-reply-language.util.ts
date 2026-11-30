/** Languages the agent can reliably reply in. */
export const REPLY_LANGUAGES = ['english', 'hindi', 'hinglish'] as const;
export type ReplyLanguage = (typeof REPLY_LANGUAGES)[number];

const REPLY_LANGUAGE_SET = new Set<string>(REPLY_LANGUAGES);

/** Devanagari (Hindi etc.) */
const DEVANAGARI_RE = /[\u0900-\u097F]/;

/**
 * Common Roman-Hindi / Hinglish markers. Intentionally avoids tiny tokens that
 * appear in English ("hi", "ok") — those alone must not force hinglish.
 * One exported word list builds this regex and the Tune-up's Postgres pattern
 * (ai-tuneup.language.util.ts), with a parity spec, so the two never drift.
 * Two-word markers are written with one space; both builders match any whitespace.
 */
export const HINGLISH_MARKER_WORDS: readonly string[] = [
  'hai', 'hain', 'kya', 'kyu', 'kyun', 'nahi', 'nahin', 'mat', 'chahiye', 'chaahiye', 'kitna', 'kitni',
  'kitne', 'mujhe', 'mere', 'mera', 'meri', 'aap', 'aapko', 'aapka', 'kaise', 'kaisa', 'kahan', 'kab',
  'bhejo', 'bhej do', 'dikhao', 'dikha do', 'wala', 'wali', 'wale', 'sirf', 'bilkul', 'theek', 'thik',
  'accha', 'acha', 'bahut', 'zyada', 'kam', 'abhi', 'baad', 'pehle', 'karna', 'karo', 'karenge',
  'hogaya', 'ho gaya', 'samajh', 'samjha', 'bolo', 'batao', 'bataiye', 'krna', 'kro', 'mtlb', 'matlab',
  'yaar', 'bhaiya',
  // Seen on prod 2026-11-03 in Hinglish messages the list missed ("Kis range me aayega",
  // "Price bhi bataie", "Delivery charge kitna lgygaa", "Mujy Alaska white nahi chahiye").
  'bhi', 'bataie', 'bataye', 'batayiye', 'kis', 'kaun', 'kaunsa', 'kaha', 'kahaan', 'aayega', 'ayega',
  'aayegi', 'lagega', 'padega', 'milega', 'hoga', 'hogi', 'chaiye', 'chahie', 'chhaiye', 'bhejiye',
  'dijiye', 'dijie', 'mein', 'mujy', 'hoon', 'raha', 'rahi', 'rhe', 'rha', 'lena', 'lgyga', 'lgygaa',
  'lagbhag',
  // 2026-11-04: "Mahenga nai sir ji sasta vala" had none of the words above ("ji" alone stays out: "ok ji" is an ack).
  'nai', 'nhi', 'vala', 'vali', 'vale', 'sasta', 'sasti', 'mahenga', 'mehenga', 'mehnga', 'naya',
  'nayi', 'chalu', 'aur', 'yeh', 'woh', 'hum', 'humko', 'humein', 'ko', 'ka', 'ke', 'ki',
];

/**
 * Common English function words. Latin text proves English only when it has one of these: a
 * Latin line with neither these nor a Hinglish marker ("Black galaxy", "Mahenga nai sasta") is
 * Roman Hindi as often as English, so it decides nothing and the label / history decide.
 */
const ENGLISH_FUNCTION_WORDS_RE =
  /\b(?:the|is|are|am|was|were|i|i'm|you|your|we|our|my|it|its|this|that|these|those|for|of|to|with|and|or|do|does|did|can|could|will|would|should|please|what|how|when|where|which|who|have|has|need|want|thanks|thank|any|about|from|there|here|not|don't|can't|if)\b/i;

/** Alternation body shared by the JS regex and the Postgres pattern (spaces → any whitespace). */
export const HINGLISH_MARKERS_ALTERNATION = HINGLISH_MARKER_WORDS.map((w) => w.replace(/ /g, '\\s*')).join('|');

export const HINGLISH_MARKERS_RE = new RegExp(`\\b(${HINGLISH_MARKERS_ALTERNATION})\\b`, 'i');

const WEAK_OR_PLACEHOLDER_RE =
  /^(\s*|\[(?:other|image|video|audio|document|sticker)\]|👍|🙏|🙂|😊|ok+|okay|hmm+|h+m+|yes|no|ha+|haan|na+|👍+)$/i;

/**
 * Meta click-to-WhatsApp / form prefill lines. The customer tapped a button; the words are
 * Meta's, not his, so they say nothing about the language he writes in.
 */
const AD_PREFILL_RE =
  /^\s*(?:(?:hello|hi|hey)\s*[!,.]*\s*)?(?:can i get more (?:info|information|details)(?: on| about)? (?:this|it)|can you tell me more(?: about (?:this|it))?|i(?:'m| am) interested(?: in (?:this|it|your \w+))?|i want to know more(?: about (?:this|it))?|i(?:'d| would) like (?:more |to know more|to get more )?(?:info|information|details)?(?: on| about)?(?: this| it)?)\s*[?!.]*\s*$/i;

export function isAdPrefillText(text?: string | null): boolean {
  return Boolean(text && AD_PREFILL_RE.test(text));
}

/**
 * "I am Lena" / "My name is Mein": a capitalised name after a self-introduction is not a Hinglish
 * word. Removed before the marker test only (the name part is case-sensitive on purpose, so
 * "this is bahut accha" keeps its markers).
 */
const SELF_INTRO_NAME_RE = /\b([Ii]\s*am|[Ii]'m|[Tt]his\s+is|[Mm]y\s+name\s+is|[Nn]ame\s+is)\s+[A-Z][a-z]+\b/g;

function hasHinglishMarker(text: string): boolean {
  return HINGLISH_MARKERS_RE.test(text.replace(SELF_INTRO_NAME_RE, '$1'));
}

/** Most words a Latin message without Hinglish markers may have and still not prove English. */
const SHORT_FRAGMENT_MAX_WORDS = 3;

/** Latin fragments (customer, recent window) after which an "english" label beats our own last message. */
const ENGLISH_AFTER_LATIN_FRAGMENTS = 3;

/**
 * A short Latin reply with no Hinglish marker — "Flooring", "City jagadhri", "35000 approx",
 * "Toilet Bathroo". Indians answer a Hinglish question like this all the time, so it is not proof
 * that the customer writes English.
 */
export function isShortLatinFragment(text?: string | null): boolean {
  const t = String(text || '').trim();
  if (!t || DEVANAGARI_RE.test(t) || hasHinglishMarker(t)) return false;
  const words = t.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  return words.length > 0 && words.length <= SHORT_FRAGMENT_MAX_WORDS;
}

export function isKnownReplyLanguage(value: unknown): value is ReplyLanguage {
  return (
    typeof value === 'string' && REPLY_LANGUAGE_SET.has(value.toLowerCase())
  );
}

export function isWeakLanguageSignal(text?: string | null): boolean {
  if (!text || !text.trim()) return true;
  return WEAK_OR_PLACEHOLDER_RE.test(text.trim());
}

/**
 * Deterministic sniff from raw customer text.
 * Returns null when the text is too weak to decide.
 */
export function inferLanguageFromText(
  text?: string | null,
): ReplyLanguage | null {
  if (!text || isWeakLanguageSignal(text) || isAdPrefillText(text)) return null;

  if (DEVANAGARI_RE.test(text)) {
    // Pure / mostly Devanagari → hindi. Mixed Latin+Devanagari still hindi script dominant.
    return 'hindi';
  }

  const latinLetters = (text.match(/[A-Za-z]/g) || []).length;
  if (latinLetters < 3) return null;

  if (hasHinglishMarker(text)) {
    return 'hinglish';
  }

  // Latin prose is English only with English function words in it.
  return ENGLISH_FUNCTION_WORDS_RE.test(text) ? 'english' : null;
}

export type ResolveReplyLanguageResult = {
  language: ReplyLanguage;
  usedFallback: boolean;
  source:
    | 'detected'
    | 'heuristic_message'
    | 'last_known'
    | 'heuristic_history'
    | 'chat_language'
    | 'default_english';
  /** When true, caller should NOT overwrite lastDetectedLanguage with english. */
  persistLanguage: boolean;
};

/** Language a customer text proves: null for weak text, ad prefill and short Latin fragments. */
function strongLanguageOf(text?: string | null): ReplyLanguage | null {
  const inferred = inferLanguageFromText(text);
  if (inferred === 'english' && isShortLatinFragment(text)) return null;
  return inferred;
}

/**
 * Resolve which language the agent should reply in.
 * Never returns "other" / unknown — those must not trigger escalation.
 *
 * The customer's own typed words decide:
 *   1. Current message in Devanagari or with Hinglish markers → hindi / hinglish (beats the LLM).
 *      Roman Hindi is hinglish even when the LLM says "hindi" — Devanagari only for Devanagari.
 *   2. Current message is clear English prose → english, or the LLM's hindi / hinglish label.
 *   3. Current message proves nothing (ok / emoji / number / ad prefill / "Flooring"):
 *      his recent messages → last known language → the LLM's "english" once he has sent 3+ such
 *      fragments → the language our last AI message was in (so a "Flooring" answer to a Hinglish
 *      question stays Hinglish) → LLM label → english.
 *      Such a turn never rewrites the saved language.
 */
export function resolveReplyLanguage(params: {
  detectedLanguage?: string | null;
  lastKnownLanguage?: string | null;
  messageText?: string | null;
  recentCustomerTexts?: Array<string | null | undefined>;
  /** Our own AI-written recent messages in this chat, newest first (no agent / template rows). */
  recentBusinessTexts?: Array<string | null | undefined>;
}): ResolveReplyLanguageResult {
  const detectedRaw = (params.detectedLanguage || '').trim().toLowerCase();
  const detected = isKnownReplyLanguage(detectedRaw) ? detectedRaw : null;
  const lastKnownRaw = (params.lastKnownLanguage || '').trim().toLowerCase();
  const lastKnown = isKnownReplyLanguage(lastKnownRaw) ? lastKnownRaw : null;
  const fromMessage = strongLanguageOf(params.messageText);

  if (fromMessage === 'hindi' || fromMessage === 'hinglish') {
    const agrees = detected === fromMessage;
    return {
      language: fromMessage,
      usedFallback: !agrees,
      source: agrees ? 'detected' : 'heuristic_message',
      persistLanguage: true,
    };
  }

  if (fromMessage === 'english') {
    // The LLM may catch Roman Hindi our word list misses; never Devanagari for Latin text.
    if (detected === 'hinglish' || detected === 'hindi') {
      return { language: 'hinglish', usedFallback: detected !== 'hinglish', source: 'detected', persistLanguage: true };
    }
    return {
      language: 'english',
      usedFallback: detected !== 'english',
      source: detected === 'english' ? 'detected' : 'heuristic_message',
      persistLanguage: true,
    };
  }

  // Weak current message: what the customer typed before decides, not this turn's label.
  for (const prev of params.recentCustomerTexts || []) {
    const inferred = strongLanguageOf(prev);
    if (inferred) {
      return {
        language: inferred,
        usedFallback: true,
        source: 'heuristic_history',
        persistLanguage: false,
      };
    }
  }

  if (lastKnown) {
    return {
      language: lastKnown,
      usedFallback: true,
      source: 'last_known',
      // Keep existing memory; weak messages shouldn't rewrite it
      persistLanguage: false,
    };
  }

  // A customer who only ever sends short Latin fragments ("FOB price?", "Black galaxy",
  // "40ft container") and is labelled English: after a few such turns trust the label, so one
  // Hinglish reply of ours cannot keep deciding the language of every next one.
  const customerTexts = params.recentCustomerTexts?.length
    ? params.recentCustomerTexts
    : [params.messageText];
  if (
    detected === 'english' &&
    customerTexts.filter((t) => isShortLatinFragment(t)).length >= ENGLISH_AFTER_LATIN_FRAGMENTS
  ) {
    return { language: 'english', usedFallback: false, source: 'detected', persistLanguage: false };
  }

  for (const ours of params.recentBusinessTexts || []) {
    const inferred = inferLanguageFromText(ours);
    if (inferred) {
      return { language: inferred, usedFallback: true, source: 'chat_language', persistLanguage: false };
    }
  }

  if (detected) {
    return {
      // Devanagari only when the customer wrote Devanagari (step 1); a label on weak Latin text is not that.
      language: detected === 'hindi' && !hasDevanagari(params.messageText) ? 'hinglish' : detected,
      usedFallback: false,
      source: 'detected',
      persistLanguage: false,
    };
  }

  return {
    language: 'english',
    usedFallback: true,
    source: 'default_english',
    persistLanguage: false,
  };
}

function hasDevanagari(text?: string | null): boolean {
  return Boolean(text && DEVANAGARI_RE.test(text));
}

/** True when an escalate_to_human reason is just a language-detection dead-end. */
export function isLanguageDetectionEscalationReason(reason: string): boolean {
  const r = (reason || '').toLowerCase();
  return (
    r.includes('unidentifiable language') ||
    r.includes('classified as an unidentifiable') ||
    (r.includes('language') &&
      (r.includes("'other'") ||
        r.includes('"other"') ||
        r.includes('(other)') ||
        r.includes(' detected language')))
  );
}
