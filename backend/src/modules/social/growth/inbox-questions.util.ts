/**
 * G2.2: pick the customer messages that are questions, in English, Hinglish or Hindi, and
 * strip personal details before anything is sent to the AI.
 */

/** Media messages are stored as JSON {"message": "...", "images": [...]}; return the text. */
export function messageText(content: string | null | undefined): string {
  const raw = (content || '').trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { message?: unknown; text?: unknown };
      const text = parsed.message ?? parsed.text;
      return typeof text === 'string' ? text.trim() : '';
    } catch {
      return raw;
    }
  }
  return raw;
}

const QUESTION_WORDS = [
  // English
  'what',
  'how',
  'when',
  'where',
  'which',
  'why',
  'who',
  'price',
  'rate',
  'cost',
  'available',
  'availability',
  'do you',
  'can you',
  'can i',
  'is there',
  'are there',
  'do u',
  'any discount',
  'delivery',
  'minimum',
  'warranty',
  'size',
  'thickness',
  'difference between',
  // Hinglish
  'kya',
  'kitna',
  'kitne',
  'kitni',
  'kaise',
  'kab',
  'kahan',
  'kaha',
  'kaun',
  'konsa',
  'kaunsa',
  'milega',
  'milegi',
  'milenge',
  'hai kya',
  'rate kya',
  'bhav',
];
const HINDI_QUESTION =
  /(क्या|कितना|कितने|कितनी|कैसे|कब|कहाँ|कहां|कौन|मिलेगा|मिलेगी|भाव|रेट)/;
const GREETING_ONLY =
  /^(hi+|hello+|hey+|ok+|okay|thanks?|thank you|ty|good (morning|evening|night)|namaste|ji|hmm+|yes|no|haan|nahi)[\s.!]*$/i;

export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 8 || t.length > 400) return false;
  if (GREETING_ONLY.test(t)) return false;
  if (/[?？]/.test(t)) return true;
  if (HINDI_QUESTION.test(t)) return true;
  const lower = ` ${t.toLowerCase().replace(/\s+/g, ' ')} `;
  return QUESTION_WORDS.some(
    (w) => lower.includes(` ${w} `) || lower.startsWith(` ${w}`),
  );
}

/** Phone numbers, emails, links and long digit runs (order ids, GST) removed. */
export function scrubPersonal(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Same question asked twice reads the same: lower-case, no punctuation, trimmed. */
export function questionKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface AskedQuestion {
  text: string;
  /** How many times customers asked it (same wording after cleaning). */
  times: number;
}

/**
 * Newest-first customer messages → unique, scrubbed questions with how often each was asked,
 * most-asked first (at most `limit`).
 */
export function pickQuestions(
  contents: string[],
  limit = 300,
): { questions: AskedQuestion[]; asked: number } {
  const byKey = new Map<string, AskedQuestion>();
  let asked = 0;
  for (const content of contents) {
    const text = messageText(content);
    if (!looksLikeQuestion(text)) continue;
    const clean = scrubPersonal(text).slice(0, 220);
    const key = questionKey(clean);
    if (!key) continue;
    asked += 1;
    const existing = byKey.get(key);
    if (existing) existing.times += 1;
    else byKey.set(key, { text: clean, times: 1 });
  }
  // Map keeps first-seen (newest) order; a stable sort by count keeps it among equals.
  const questions = [...byKey.values()]
    .sort((a, b) => b.times - a.times)
    .slice(0, limit);
  return { questions, asked };
}
