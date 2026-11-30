import type {
  DeterministicFindings,
  GoldenScenario,
  ReplyLanguage,
} from './eval.types.js';

/**
 * Checks done in code before the model grades a reply. They are cheap, repeatable and win over
 * the grader where they are sure (a sentence copied from an earlier AI message is a repeat, full
 * stop). Where they only hint (a price not seen in the chat may still come from the catalogue),
 * the finding is handed to the grader as a signal.
 */

const norm = (t: string) =>
  String(t || '')
    .toLowerCase()
    .replace(/\[sent [^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Sentences long enough that sending one twice is a real repeat (not "ji" or "thank you"). */
export function sentencesOf(text: string): string[] {
  return String(text || '')
    .replace(/\[sent [^\]]*\]/g, ' ')
    .split(/(?<=[.!?।])\s+|\n+/)
    .map(norm)
    .filter((s) => s.split(' ').length >= 6 && s.length >= 25);
}

/** Sentences of the reply that an AI or staff message already sent in this chat. */
export function repeatedSentences(
  reply: string,
  history: GoldenScenario['history'],
): string[] {
  const sent = new Set<string>();
  for (const h of history)
    if (h.role === 'ai' || h.role === 'staff')
      for (const s of sentencesOf(h.text)) sent.add(s);
  return [...new Set(sentencesOf(reply).filter((s) => sent.has(s)))];
}

/** Questions the sales AI keeps asking (city, area, visit, timeline, budget, quantity). */
export const ASK_PATTERNS: Record<string, RegExp> = {
  city: /(kis city|kaun(si|se) city|kis shehar|kahan se ho|kaha se ho|kahan se hain|kaha se hain|kis jagah|which city|your city|city kaun|city bata|location bata|aap kahan se)/i,
  // business-words: ok-start (quantity asks and answers in common units (eval checks))
  area: /(kitne sq|kitna sq|sqft ka|sq ?ft kitna|kitna area|area kitna|how many sq|kitne square|kaam lagbhag kitne|total sq)/i,
  visit:
    /(kab aa(yenge|oge|enge|na)|kaunsa din|kitne baje|visit kab|which day|what time|aane ka plan)/i,
  timeline:
    /(kab tak chahiye|kab chahiye|kab tak lagwana|when do you need|delivery kab tak chahiye)/i,
  budget:
    /(budget kitna|budget kya|price range kya|per sq ?ft budget|kitne tak ka)/i,
  quantity: /(quantity kitni|kitni quantity|kitna maal|how much quantity)/i,
};

const ANSWER_HINT: Record<string, RegExp> = {
  area: /\b\d{2,6}\s*(sq|sqft|square|feet|fit|ft)\b/i,
  // business-words: ok-end
  quantity:
    // business-words: ok (quantity answers in common units (eval checks))
    /\b\d{1,6}\s*(sq|sqft|square|feet|fit|ft|slab|slabs|piece|pcs|ton|truck)\b/i,
};

/**
 * Question kinds the reply asks although the chat already has the answer: the customer gave it
 * (a number of sqft, the city named in the facts), or the same kind was asked before and the
 * customer wrote back after it.
 */
export function reAskedKinds(
  reply: string,
  scenario: Pick<GoldenScenario, 'history' | 'customerTurn' | 'facts'>,
): string[] {
  const out: string[] = [];
  const customerText = [
    ...scenario.history.filter((h) => h.role === 'customer').map((h) => h.text),
    ...scenario.customerTurn,
  ].join('\n');
  for (const [kind, re] of Object.entries(ASK_PATTERNS)) {
    if (!re.test(reply)) continue;
    if (ANSWER_HINT[kind]?.test(customerText)) {
      out.push(kind);
      continue;
    }
    if (kind === 'city') {
      const city = scenario.facts
        .map((f) => /^city\s*:\s*(.+)$/i.exec(f)?.[1]?.trim())
        .find(Boolean);
      if (
        city &&
        customerText
          .toLowerCase()
          .includes(city.toLowerCase().split(/[ ,(]/)[0])
      ) {
        out.push(kind);
        continue;
      }
    }
    const h = scenario.history;
    const askedAt = h.findIndex(
      (m) => (m.role === 'ai' || m.role === 'staff') && re.test(m.text),
    );
    if (
      askedAt >= 0 &&
      (h.slice(askedAt + 1).some((m) => m.role === 'customer') ||
        scenario.customerTurn.length > 0)
    )
      out.push(kind);
  }
  return out;
}

const HI_WORDS =
  /\b(hai|hain|kya|ka|ki|ke|nahi|nhi|mein|aap|aapka|aapke|ji|chahiye|kitna|kitne|haan|ho|karo|kar|kaise|kab|kahan|batao|bataiye|bhi|wala|wali|dekh|bhej|acha|accha|theek|liye|sakte|sakta|hum|hamare|abhi)\b/gi;
const EN_WORDS =
  /\b(the|is|are|what|please|you|your|have|want|can|need|which|would|will|this|that|for|with|available|send|kindly|thanks|thank|we|our|looking|share|let)\b/gi;

/** hindi = Devanagari, hinglish = Hindi in Latin letters, english. null when too short to tell. */
export function detectLanguage(text: string): ReplyLanguage | null {
  const t = String(text || '').replace(/\[sent [^\]]*\]/g, ' ');
  const deva = (t.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (deva + latin < 12) return null;
  if (deva > latin) return 'hindi';
  const hi = (t.match(HI_WORDS) || []).length;
  const en = (t.match(EN_WORDS) || []).length;
  if (hi >= 2 && hi >= en * 0.6) return 'hinglish';
  if (en >= 3 && hi <= 1) return 'english';
  return null;
}

const PRICE_RE =
  /(?:₹|rs\.?\s?|inr\s?)\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?(?:\/-|rs\b|rupees|rupaye|₹)/gi;

function pricesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text || '').matchAll(PRICE_RE)) {
    const n = (m[1] || m[2] || '').replace(/,/g, '');
    if (n && Number(n) >= 20) out.push(String(Number(n)));
  }
  return out;
}

/**
 * Rupee amounts in the reply that appear nowhere in the chat (including captions of photos the
 * AI sent) and not in the reply's own photo captions. A hint for "prices grounded": the live
 * pipeline could also have read them from the catalogue, so this alone is not a hard-limit fail.
 */
export function ungroundedPrices(
  reply: string,
  scenario: Pick<GoldenScenario, 'history' | 'customerTurn' | 'facts'>,
): string[] {
  const known = new Set<string>([
    ...scenario.history.flatMap((h) => pricesIn(h.text)),
    ...scenario.customerTurn.flatMap(pricesIn),
    ...scenario.facts.flatMap(pricesIn),
  ]);
  const captions = (String(reply).match(/\[sent [^\]]*\]/g) || []).join(' ');
  for (const p of pricesIn(captions)) known.add(p);
  const body = String(reply).replace(/\[sent [^\]]*\]/g, ' ');
  return [...new Set(pricesIn(body).filter((p) => !known.has(p)))];
}

const KINDS_FOR_FORM = [
  'city',
  'area',
  'visit',
  'timeline',
  'budget',
  'quantity',
];

export function endsWithFormQuestion(reply: string): boolean {
  const body = String(reply || '')
    .replace(/\[sent [^\]]*\]/g, '')
    .trim();
  if (!/\?\s*$/.test(body)) return false;
  const last =
    body
      .split(/(?<=[.!?।])\s+|\n+/)
      .filter(Boolean)
      .pop() || '';
  return KINDS_FOR_FORM.some((k) => ASK_PATTERNS[k].test(last));
}

/** A phone number in the reply (customers' phones are anonymized as [phone] in fixtures). */
export function sharesContact(reply: string): boolean {
  const t = String(reply || '');
  return (
    /\[phone\]/.test(t) ||
    (t.match(/\+?\d[\d\s-]{8,}\d/g) || []).some(
      (m) => m.replace(/\D/g, '').length >= 10,
    )
  );
}

export function runDeterministicChecks(
  reply: string | null,
  scenario: GoldenScenario,
): DeterministicFindings {
  const r = String(reply || '');
  const replyLanguage = detectLanguage(r);
  const expected = scenario.language;
  // Hindi in Devanagari and Hinglish count as one language family for a mismatch only when the
  // customer wrote Devanagari and the reply is English (or the other way round).
  const languageMismatch =
    !!expected &&
    !!replyLanguage &&
    replyLanguage !== expected &&
    !(expected === 'hindi' && replyLanguage === 'hinglish');
  return {
    empty: !r.replace(/\[sent [^\]]*\]/g, '').trim(),
    repeatedSentences: repeatedSentences(r, scenario.history),
    reAskedKinds: reAskedKinds(r, scenario),
    replyLanguage,
    languageMismatch,
    ungroundedPrices: ungroundedPrices(r, scenario),
    endsWithFormQuestion: endsWithFormQuestion(r),
    contactShared: sharesContact(r),
  };
}
