/**
 * FR-32 Hinglish captions + brand words.
 *
 * - Script rule for 'hi' / 'hinglish' captions: Hindi words in Devanagari, English words in Roman
 *   ("आपका kitchen floor अब new look में"). Speech-to-text writes English loanwords in Devanagari
 *   (मार्बल) and Hinglish Hindi words in Roman (aapka); both lexicons below fix the common ones.
 * - Brand / pronunciation dictionary (org Studio settings + a Super Admin list for every org):
 *   `word` is how it is written in captions, `say` how the voice should say it, `heard` the
 *   wrong spellings to correct in captions (STT mistakes, the spoken form).
 */

export interface StudioDictionaryEntry {
  /** Written form (captions), e.g. "Leadhood". */
  word: string;
  /** Spoken form for the AI voice, e.g. "Venta I Q" (absent: the voice reads `word`). */
  say?: string;
  /** Wrong spellings heard in captions, e.g. ["venta iq", "वेंटा आईक्यू"]. */
  heard?: string[];
}

export interface CaptionWordLike {
  text: string;
  startMs: number;
  endMs: number;
}

export const DICTIONARY_MAX_ENTRIES = 300;

/** Hindi words often written in Roman by STT / Hinglish scripts (only unambiguous ones). */
export const ROMAN_HINDI: Record<string, string> = {
  aap: 'आप',
  aapka: 'आपका',
  aapki: 'आपकी',
  aapke: 'आपके',
  aapko: 'आपको',
  apna: 'अपना',
  apni: 'अपनी',
  apne: 'अपने',
  hum: 'हम',
  humara: 'हमारा',
  hamara: 'हमारा',
  humari: 'हमारी',
  hamari: 'हमारी',
  humare: 'हमारे',
  hamare: 'हमारे',
  hai: 'है',
  hain: 'हैं',
  hoon: 'हूँ',
  hu: 'हूँ',
  tha: 'था',
  thi: 'थी',
  hoga: 'होगा',
  hogi: 'होगी',
  honge: 'होंगे',
  kya: 'क्या',
  kyun: 'क्यों',
  kyon: 'क्यों',
  kaise: 'कैसे',
  kaisa: 'कैसा',
  kaisi: 'कैसी',
  kahan: 'कहाँ',
  kab: 'कब',
  kaun: 'कौन',
  kitna: 'कितना',
  kitni: 'कितनी',
  kitne: 'कितने',
  yeh: 'यह',
  ye: 'ये',
  woh: 'वह',
  wo: 'वो',
  yahan: 'यहाँ',
  wahan: 'वहाँ',
  abhi: 'अभी',
  aaj: 'आज',
  kal: 'कल',
  bhi: 'भी',
  nahi: 'नहीं',
  nahin: 'नहीं',
  haan: 'हाँ',
  aur: 'और',
  ya: 'या',
  lekin: 'लेकिन',
  par: 'पर',
  mein: 'में',
  se: 'से',
  ko: 'को',
  ka: 'का',
  ki: 'की',
  ke: 'के',
  liye: 'लिए',
  saath: 'साथ',
  bahut: 'बहुत',
  bohot: 'बहुत',
  accha: 'अच्छा',
  acha: 'अच्छा',
  achha: 'अच्छा',
  acchi: 'अच्छी',
  achhi: 'अच्छी',
  sabse: 'सबसे',
  sab: 'सब',
  sabhi: 'सभी',
  ghar: 'घर',
  dukaan: 'दुकान',
  dukan: 'दुकान',
  paisa: 'पैसा',
  paise: 'पैसे',
  sasta: 'सस्ता',
  sasti: 'सस्ती',
  mehenga: 'महँगा',
  naya: 'नया',
  nayi: 'नई',
  naye: 'नए',
  purana: 'पुराना',
  bada: 'बड़ा',
  badi: 'बड़ी',
  bade: 'बड़े',
  chhota: 'छोटा',
  chhoti: 'छोटी',
  dekho: 'देखो',
  dekhiye: 'देखिए',
  dekhein: 'देखें',
  aaiye: 'आइए',
  aayiye: 'आइए',
  chaliye: 'चलिए',
  karo: 'करो',
  kariye: 'करिए',
  karein: 'करें',
  karna: 'करना',
  karte: 'करते',
  karta: 'करता',
  karti: 'करती',
  milega: 'मिलेगा',
  milegi: 'मिलेगी',
  milenge: 'मिलेंगे',
  lijiye: 'लीजिए',
  dijiye: 'दीजिए',
  bataiye: 'बताइए',
  batao: 'बताओ',
  jaldi: 'जल्दी',
  ab: 'अब',
  phir: 'फिर',
  sirf: 'सिर्फ',
  bas: 'बस',
  zaroor: 'ज़रूर',
  jarur: 'ज़रूर',
  jaroor: 'ज़रूर',
  dosto: 'दोस्तों',
  doston: 'दोस्तों',
  namaste: 'नमस्ते',
  namaskar: 'नमस्कार',
  dhanyavaad: 'धन्यवाद',
  shukriya: 'शुक्रिया',
  ji: 'जी',
  hamesha: 'हमेशा',
  pehle: 'पहले',
  baad: 'बाद',
  andar: 'अंदर',
  bahar: 'बाहर',
  upar: 'ऊपर',
  neeche: 'नीचे',
  din: 'दिन',
  saal: 'साल',
  mahina: 'महीना',
  sundar: 'सुंदर',
  khubsurat: 'खूबसूरत',
  khoobsurat: 'खूबसूरत',
  majboot: 'मज़बूत',
  mazboot: 'मज़बूत',
  pathar: 'पत्थर',
  patthar: 'पत्थर',
  rang: 'रंग',
  kaam: 'काम',
  logon: 'लोगों',
  sochiye: 'सोचिए',
  samjhiye: 'समझिए',
  chahiye: 'चाहिए',
  chahte: 'चाहते',
  sakte: 'सकते',
  sakta: 'सकता',
  sakti: 'सकती',
  raha: 'रहा',
  rahi: 'रही',
  rahe: 'रहे',
  gaya: 'गया',
  gayi: 'गई',
  gaye: 'गए',
  diya: 'दिया',
  liya: 'लिया',
  wala: 'वाला',
  wali: 'वाली',
  wale: 'वाले',
};

/** English words STT writes in Devanagari (keys without nukta; see devKey). */
export const DEVANAGARI_ENGLISH: Record<string, string> = {
  मार्बल: 'marble',
  ग्रेनाइट: 'granite',
  टाइल: 'tile',
  टाइल्स: 'tiles',
  स्टोन: 'stone',
  ऑफर: 'offer',
  आफर: 'offer',
  डिस्काउंट: 'discount',
  प्राइस: 'price',
  रेट: 'rate',
  क्वालिटी: 'quality',
  प्रोडक्ट: 'product',
  प्रोडक्ट्स: 'products',
  डिजाइन: 'design',
  डिजाइंस: 'designs',
  फ्री: 'free',
  डिलीवरी: 'delivery',
  ऑर्डर: 'order',
  आर्डर: 'order',
  कस्टमर: 'customer',
  कस्टमर्स: 'customers',
  बिजनेस: 'business',
  सर्विस: 'service',
  वीडियो: 'video',
  फोन: 'phone',
  कॉल: 'call',
  काल: 'call',
  व्हाट्सएप: 'WhatsApp',
  व्हाट्सऐप: 'WhatsApp',
  मैसेज: 'message',
  लिंक: 'link',
  शॉप: 'shop',
  शोरूम: 'showroom',
  स्टोर: 'store',
  ऑनलाइन: 'online',
  ऑफलाइन: 'offline',
  सेल: 'sale',
  ब्रांड: 'brand',
  किचन: 'kitchen',
  फ्लोर: 'floor',
  फ्लोरिंग: 'flooring',
  वॉल: 'wall',
  होम: 'home',
  रूम: 'room',
  बेस्ट: 'best',
  स्पेशल: 'special',
  न्यू: 'new',
  स्टॉक: 'stock',
  रेंज: 'range',
  कलर: 'color',
  कलर्स: 'colors',
  साइज: 'size',
  प्लीज: 'please',
  थैंक्स: 'thanks',
  थैंक: 'thank',
  यू: 'you',
  लुक: 'look',
  स्टाइल: 'style',
  प्रीमियम: 'premium',
  लग्जरी: 'luxury',
  फिनिश: 'finish',
  पॉलिश: 'polish',
  बुक: 'book',
  विजिट: 'visit',
  डेमो: 'demo',
  ऐप: 'app',
  वेबसाइट: 'website',
  इंस्टाग्राम: 'Instagram',
  फेसबुक: 'Facebook',
  यूट्यूब: 'YouTube',
  सब्सक्राइब: 'subscribe',
  फॉलो: 'follow',
  लाइक: 'like',
  शेयर: 'share',
  कमेंट: 'comment',
  चेक: 'check',
  स्टार्ट: 'start',
  टाइम: 'time',
  लिमिटेड: 'limited',
  एक्सपोर्ट: 'export',
  इम्पोर्ट: 'import',
  बाथरूम: 'bathroom',
  प्रोजेक्ट: 'project',
  आर्किटेक्ट: 'architect',
  बिल्डर: 'builder',
  इंटीरियर: 'interior',
  डिजाइनर: 'designer',
  सेल्स: 'sales',
  टीम: 'team',
  एआई: 'AI',
  ऑटोमेशन: 'automation',
  सॉफ्टवेयर: 'software',
  डैशबोर्ड: 'dashboard',
  रिपोर्ट: 'report',
};

const DEVANAGARI = /[ऀ-ॿ]/;
const LATIN = /[A-Za-z]/;

/** Lookup key of a Devanagari word: no nukta, ॉ read as ा (STT spells both ways). */
export function devKey(word: string): string {
  return word.normalize('NFC').replace(/़/g, '').replace(/ॉ/g, 'ा');
}

export const DEV_LOOKUP: Record<string, string> = Object.fromEntries(
  Object.entries(DEVANAGARI_ENGLISH).map(([k, v]) => [devKey(k), v]),
);

/** Leading / trailing punctuation of a caption word, kept around the fixed core. */
export function splitWord(token: string): [string, string, string] {
  const m = /^([^\p{L}\p{M}\p{N}]*)([\s\S]*?)([^\p{L}\p{M}\p{N}]*)$/u.exec(
    token,
  );
  return m ? [m[1], m[2], m[3]] : ['', token, ''];
}

export const isHindiCaptionLanguage = (lang: unknown): boolean => {
  const l = typeof lang === 'string' ? lang.toLowerCase() : '';
  return (
    l === 'hi' || l === 'hinglish' || l === 'hi-latn' || l.startsWith('hi-')
  );
};

/**
 * One caption word in the Hinglish script rule: Hindi words Devanagari, English words Roman.
 * Words not in the lexicons stay as they are (never guessed).
 */
export function normalizeHinglishWord(token: string): string {
  const [pre, core, post] = splitWord(String(token ?? ''));
  if (!core) return token;
  if (DEVANAGARI.test(core) && !LATIN.test(core)) {
    const en = DEV_LOOKUP[devKey(core)];
    return en ? `${pre}${en}${post}` : token;
  }
  if (LATIN.test(core) && !DEVANAGARI.test(core)) {
    const lower = core.toLowerCase();
    const hi = ROMAN_HINDI[lower];
    // Kept Roman when it is written in capitals (a brand or a name: "KA", "Ji Tiles").
    if (hi && core === lower) return `${pre}${hi}${post}`;
    if (
      hi &&
      core[0] === core[0].toUpperCase() &&
      core.slice(1) === lower.slice(1) &&
      core.length > 1
    ) {
      return `${pre}${hi}${post}`;
    }
  }
  return token;
}

/** Text of a whole line in the script rule (used for previews / tests). */
export function normalizeHinglishText(text: string): string {
  return String(text ?? '')
    .split(/(\s+)/)
    .map((part) =>
      /^\s+$/.test(part) || !part ? part : normalizeHinglishWord(part),
    )
    .join('');
}

const fold = (s: string) =>
  devKey(
    String(s ?? '')
      .toLowerCase()
      .normalize('NFC'),
  )
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Clean dictionary entries (bad ones dropped, at most DICTIONARY_MAX_ENTRIES). */
export function cleanDictionary(raw: unknown): StudioDictionaryEntry[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === 'object' &&
        Array.isArray((raw as { entries?: unknown }).entries)
      ? (raw as { entries: unknown[] }).entries
      : [];
  const out: StudioDictionaryEntry[] = [];
  const seen = new Set<string>();
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const src = e as Record<string, unknown>;
    const word =
      typeof src.word === 'string'
        ? src.word.replace(/\s+/g, ' ').trim().slice(0, 60)
        : '';
    if (!word || seen.has(fold(word))) continue;
    const say =
      typeof src.say === 'string'
        ? src.say.replace(/\s+/g, ' ').trim().slice(0, 120)
        : '';
    const heard = Array.isArray(src.heard)
      ? [
          ...new Set(
            src.heard
              .filter((h): h is string => typeof h === 'string')
              .map((h) => h.replace(/\s+/g, ' ').trim().slice(0, 60))
              .filter((h) => h && fold(h) !== fold(word)),
          ),
        ].slice(0, 12)
      : [];
    seen.add(fold(word));
    out.push({
      word,
      ...(say && fold(say) !== fold(word) ? { say } : {}),
      ...(heard.length ? { heard } : {}),
    });
    if (out.length >= DICTIONARY_MAX_ENTRIES) break;
  }
  return out;
}

/** Org entries first (they win), then the Super Admin list. */
export function mergeDictionaries(
  org: StudioDictionaryEntry[],
  platform: StudioDictionaryEntry[],
): StudioDictionaryEntry[] {
  const seen = new Set(org.map((e) => fold(e.word)));
  return [...org, ...platform.filter((e) => !seen.has(fold(e.word)))].slice(
    0,
    DICTIONARY_MAX_ENTRIES * 2,
  );
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Text for the AI voice: each written word replaced by how it should be said (whole words only). */
export function applyPronunciation(
  text: string,
  entries: StudioDictionaryEntry[],
): string {
  let out = String(text ?? '');
  for (const e of entries) {
    if (!e.say) continue;
    const re = new RegExp(
      `(^|[^\\p{L}\\p{M}\\p{N}])${escapeRe(e.word)}(?=$|[^\\p{L}\\p{M}\\p{N}])`,
      'giu',
    );
    out = out.replace(re, (_m, lead: string) => `${lead}${e.say}`);
  }
  return out;
}

/** Every wrong form of each entry (heard + the spoken form), folded, longest first, as word lists. */
function variantsOf(entries: StudioDictionaryEntry[]) {
  const out: Array<{ parts: string[]; word: string }> = [];
  for (const e of entries) {
    for (const v of [...(e.heard ?? []), ...(e.say ? [e.say] : []), e.word]) {
      const parts = fold(v).split(' ').filter(Boolean);
      if (parts.length) out.push({ parts, word: e.word });
    }
  }
  return out.sort((a, b) => b.parts.length - a.parts.length);
}

/**
 * Caption words with the dictionary applied: a heard / spoken form (one word or up to 4 in a row)
 * becomes the written word, keeping the first word's start and the last word's end, and the
 * punctuation around it. Exact written words are left alone.
 */
export function applyDictionaryToWords<T extends CaptionWordLike>(
  words: T[],
  entries: StudioDictionaryEntry[],
): T[] {
  if (!entries.length || !words.length) return words;
  const variants = variantsOf(entries).filter((v) => v.parts.length <= 4);
  const folded = words.map((w) => fold(w.text));
  const out: T[] = [];
  for (let i = 0; i < words.length; i++) {
    let hit: { len: number; word: string } | null = null;
    for (const v of variants) {
      const n = v.parts.length;
      if (i + n > words.length) continue;
      let ok = true;
      for (let k = 0; k < n; k++) {
        if (folded[i + k] !== v.parts[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        hit = { len: n, word: v.word };
        break;
      }
    }
    if (!hit) {
      out.push(words[i]);
      continue;
    }
    const first = words[i];
    const last = words[i + hit.len - 1];
    const [pre] = splitWord(first.text);
    const [, , post] = splitWord(last.text);
    const same = hit.len === 1 && splitWord(first.text)[1] === hit.word;
    out.push(
      same
        ? first
        : { ...first, text: `${pre}${hit.word}${post}`, endMs: last.endMs },
    );
    i += hit.len - 1;
  }
  return out;
}

/** True when at least as many caption words are Devanagari as Roman (ties count as Devanagari). */
export function mostlyDevanagari(words: Array<{ text: string }>): boolean {
  let dev = 0;
  let lat = 0;
  for (const w of words) {
    const t = String(w?.text ?? '');
    if (DEVANAGARI.test(t)) dev += 1;
    else if (LATIN.test(t)) lat += 1;
  }
  return dev >= lat;
}

/** The full caption fix: dictionary first, then (hi / hinglish) the script rule on the rest. */
export function fixCaptionWords<T extends CaptionWordLike>(
  words: T[],
  language: unknown,
  entries: StudioDictionaryEntry[],
): T[] {
  const fixed = applyDictionaryToWords(words, entries);
  if (!isHindiCaptionLanguage(language)) return fixed;
  // Captions follow the writing the words already use. A Roman Hinglish script ("Profit 4 guna
  // karne ke liye...") stays Roman: the lexicon knows only some words, so converting them gave
  // one line in two writings. The Devanagari rule runs only when most words are Devanagari.
  if (!mostlyDevanagari(fixed)) return fixed;
  const known = new Set(entries.map((e) => fold(e.word)));
  return fixed.map((w) => {
    if (known.has(fold(w.text))) return w;
    const text = normalizeHinglishWord(w.text);
    return text === w.text ? w : { ...w, text };
  });
}

/**
 * "Fix a word" (shabd sudharo): every caption word that reads `from` becomes `to` (one word or a
 * phrase of up to 4 words). Returns the new words and how many were changed.
 */
export function replaceCaptionWord<T extends CaptionWordLike>(
  words: T[],
  from: string,
  to: string,
): { words: T[]; changed: number } {
  const target = String(to ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (!target || !fold(from)) return { words, changed: 0 };
  const next = applyDictionaryToWords(words, [{ word: target, heard: [from] }]);
  // Unchanged words come back as the same objects: the new ones are the fixes.
  const kept = new Set<T>(words);
  const changed = next.filter((w) => !kept.has(w)).length;
  return { words: next, changed };
}
