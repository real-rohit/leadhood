/**
 * The language a script is really written in, read from its words: Devanagari → 'hi', Hindi
 * words in Latin letters → 'hinglish', otherwise 'en'. Used so a project set to English (the
 * org default) follows a Hinglish script: the language picks the speech-to-text hint, captions
 * and the AI voice, and a wrong one made takes "unheard" (bug B2 of the step-by-step flow).
 */

/** Common Hindi words written in Latin letters (whole words, lower case). */
const HINGLISH_WORDS = new Set([
  'hai', 'hain', 'ho', 'hota', 'hoti', 'hote', 'tha', 'thi', 'the', 'ka', 'ki', 'ke', 'ko', 'se',
  'mein', 'me', 'par', 'pe', 'aur', 'ya', 'nahi', 'nahin', 'na', 'bhi', 'hi', 'toh', 'to', 'kya',
  'kyun', 'kaise', 'kab', 'kahan', 'jo', 'ye', 'yeh', 'wo', 'woh', 'aap', 'aapka', 'aapki', 'aapke',
  'hum', 'humara', 'hamara', 'hamari', 'apna', 'apni', 'apne', 'karo', 'karein', 'kijiye', 'karna',
  'karte', 'karta', 'karti', 'kar', 'liye', 'sirf', 'bas', 'abhi', 'aaj', 'kal', 'sab', 'bahut',
  'accha', 'achha', 'chahiye', 'milega', 'milegi', 'dekho', 'dekhiye', 'raha', 'rahi', 'rahe',
  'gaya', 'gayi', 'diya', 'liya', 'wala', 'wali', 'wale', 'dono', 'ek', 'do', 'teen', 'guna',
  'mahine', 'din', 'saal', 'paisa', 'paise', 'jaldi', 'zyada', 'kam', 'agar', 'lekin', 'magar',
]);

/** 'hi' | 'hinglish' | 'en' for a piece of spoken text; null when there is too little to tell. */
export function detectSpokenLanguage(text: string | null | undefined): 'hi' | 'hinglish' | 'en' | null {
  const s = String(text ?? '');
  const letters = s.replace(/[^\p{L}]/gu, '');
  if (letters.length < 12) return null;
  const devanagari = (s.match(/[ऀ-ॿ]/g) ?? []).length;
  if (devanagari / letters.length > 0.3) return 'hi';
  const words = s.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length < 4) return null;
  const hindi = words.filter((w) => HINGLISH_WORDS.has(w)).length;
  return hindi / words.length >= 0.18 ? 'hinglish' : 'en';
}

/** The language of a script's lines (null = not sure). */
export function detectScriptLanguage(
  script: { lines?: Array<{ text?: string | null }> | null } | null | undefined,
): 'hi' | 'hinglish' | 'en' | null {
  const text = (script?.lines ?? []).map((l) => l?.text ?? '').join(' ');
  return detectSpokenLanguage(text);
}

/** One family: 'hi', 'hindi', 'hi-IN' → 'hi'; 'hinglish', 'hi-latn' → 'hinglish'; 'en*' → 'en'. */
export function languageFamily(code: string | null | undefined): string {
  const s = String(code ?? '').trim().toLowerCase();
  if (!s) return 'en';
  if (s.includes('hinglish') || s === 'hi-latn') return 'hinglish';
  if (s === 'hi' || s.startsWith('hi-') || s === 'hindi') return 'hi';
  if (s === 'en' || s.startsWith('en-') || s === 'english') return 'en';
  return s;
}

/**
 * The project language a script should switch the project to, or null to keep it. Only the
 * Hindi / Hinglish / English family is switched (a Tamil project stays Tamil).
 */
export function languageForScript(
  projectLanguage: string | null | undefined,
  script: { lines?: Array<{ text?: string | null }> | null } | null | undefined,
): string | null {
  const now = languageFamily(projectLanguage);
  if (!['en', 'hi', 'hinglish'].includes(now)) return null;
  const seen = detectScriptLanguage(script);
  if (!seen || seen === now) return null;
  return seen;
}
