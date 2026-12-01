/**
 * G10.2: the SEO and readability checks of a blog post, like Yoast and Rank Math. Pure functions
 * (no React, no imports), run as the owner types and on the post list. Messages are keys plus
 * values; the screen turns them into words in the owner's language.
 */

export type CheckStatus = 'good' | 'ok' | 'bad';
export type CheckId =
  | 'keyphrase_set'
  | 'keyphrase_length'
  | 'keyphrase_title'
  | 'keyphrase_meta'
  | 'keyphrase_slug'
  | 'keyphrase_intro'
  | 'keyphrase_subheadings'
  | 'keyphrase_density'
  | 'keyphrase_alt'
  | 'keyphrase_used_before'
  | 'related_keyphrases'
  | 'text_length'
  | 'internal_links'
  | 'outbound_links'
  | 'images'
  | 'title_width'
  | 'meta_length'
  | 'slug_length'
  | 'sentence_length'
  | 'paragraph_length'
  | 'subheading_distribution'
  | 'passive_voice'
  | 'transition_words'
  | 'consecutive_sentences'
  | 'reading_ease'
  // G12.2: answer-ready for AI answers (ChatGPT, Gemini, Perplexity, Google AI Overviews)
  | 'ai_answer_first'
  | 'ai_question_headings'
  | 'ai_direct_answers'
  | 'ai_faq'
  | 'ai_facts'
  | 'ai_sources'
  | 'ai_structure'
  | 'ai_fresh'
  | 'ai_author';

export interface Check {
  id: CheckId;
  status: CheckStatus;
  /** Numbers for the message (counts, percentages, limits). */
  values?: Record<string, string | number>;
}

export type TextLanguage = 'english' | 'hindi' | 'hinglish';

export interface PostForAnalysis {
  title: string;
  /** The resolved Google title (template filled in). */
  seoTitle: string;
  /** The resolved meta description (else the summary). */
  metaDescription: string;
  slug: string;
  html: string;
  coverAlt: string | null;
  hasCover: boolean;
  focusKeyphrase: string;
  relatedKeyphrases: string[];
  /** The site's own host, so links to it count as internal. */
  siteHost: string | null;
  /** Focus keyphrases of the business's other posts. */
  otherKeyphrases: string[];
  /** G12.2: when the post was last changed (fresh posts are cited more); unknown = not checked. */
  updatedAt?: string | null;
  /** G12.2: the post names a real author (unknown = not checked). */
  hasAuthor?: boolean;
  /** G12.2: today, for the freshness check (tests pass a fixed day). */
  now?: number;
}

export interface Analysis {
  language: TextLanguage;
  words: number;
  seo: { score: number; checks: Check[] };
  readability: { score: number; checks: Check[] };
  /** G12.2: how ready the post is to be quoted in AI answers. */
  ai: { score: number; checks: Check[] };
}

// ------------------------------------------------------------------ text helpers

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

export const plainText = (html: string) =>
  decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];

/** Paragraph-like blocks: p, li, blockquote text, in order. */
function paragraphs(html: string): string[] {
  return [...html.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => plainText(m[2])).filter(Boolean);
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+(?=[\p{Lu}\p{N}"'“ऀ-ॿ])/u)
    .map((s) => s.trim())
    .filter((s) => wordsOf(s).length > 0);
}

/** Hindi when there is much Devanagari; Hinglish when common Hindi words are written in Latin. */
export function detectLanguage(text: string): TextLanguage {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return 'english';
  const deva = text.match(/[ऀ-ॿ]/g)?.length ?? 0;
  if (deva / letters > 0.3) return 'hindi';
  const words = wordsOf(text);
  const hinglish = new Set(['hai', 'hain', 'ka', 'ki', 'ke', 'mein', 'aur', 'kya', 'nahi', 'ko', 'se', 'bhi', 'aap', 'hum', 'yeh', 'woh', 'kaise', 'karein', 'kar', 'liye']);
  const hits = words.filter((w) => hinglish.has(w)).length;
  return words.length && hits / words.length > 0.08 ? 'hinglish' : 'english';
}

/** A keyphrase matches when all its words appear, in any order, within the text (plural folded). */
const fold = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const STOP = new Set('a an and are as at be by for from how i in is it of on or the to vs what with your you'.split(' '));
const keyWords = (phrase: string) => wordsOf(phrase).map(fold).filter((w) => !STOP.has(w));

export function containsKeyphrase(text: string, phrase: string): boolean {
  const need = keyWords(phrase);
  if (!need.length) return false;
  const have = new Set(wordsOf(text).map(fold));
  return need.every((w) => have.has(w));
}

/** How many times the whole keyphrase (its words next to each other) appears in the text. */
export function keyphraseCount(text: string, phrase: string): number {
  const need = wordsOf(phrase).map(fold);
  if (!need.length) return 0;
  const words = wordsOf(text).map(fold);
  let n = 0;
  for (let i = 0; i + need.length <= words.length; i++) {
    if (need.every((w, j) => words[i + j] === w)) n++;
  }
  return n;
}

/** Google cuts titles at about 600px (Arial 20px). An estimate per character. */
export function titleWidthPx(title: string): number {
  let px = 0;
  for (const ch of title) {
    if (/[ilj.,'|!:;I]/.test(ch)) px += 5.5;
    else if (/[mwMW@]/.test(ch)) px += 16;
    else if (/[A-Z]/.test(ch)) px += 13;
    else if (ch === ' ') px += 5.5;
    else if (/[ऀ-ॿ]/.test(ch)) px += 11;
    else px += 10;
  }
  return Math.round(px);
}

export const TITLE_MAX_PX = 600;

/** English syllables, roughly (for reading ease). */
function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

const TRANSITIONS = [
  'also', 'because', 'but', 'so', 'then', 'however', 'therefore', 'for example', 'for instance', 'first', 'second', 'finally',
  'in short', 'in fact', 'instead', 'meanwhile', 'moreover', 'next', 'otherwise', 'similarly', 'still', 'thus', 'after that',
  'as a result', 'besides', 'even so', 'on the other hand', 'in addition', 'that is why', 'this means', 'of course', 'unlike',
  'while', 'although', 'though', 'since', 'once', 'before', 'after', 'later', 'lastly', 'overall',
];

const PASSIVE = /\b(am|is|are|was|were|be|been|being|get|gets|got)\s+(\w+ly\s+)?\w+(ed|en)\b/i;

// ------------------------------------------------------------------ checks

const status = (good: boolean, ok = false): CheckStatus => (good ? 'good' : ok ? 'ok' : 'bad');
const scoreOf = (checks: Check[]) =>
  checks.length ? Math.round((checks.reduce((n, c) => n + (c.status === 'good' ? 1 : c.status === 'ok' ? 0.5 : 0), 0) / checks.length) * 100) : 0;

export function analyzePost(p: PostForAnalysis): Analysis {
  const text = plainText(p.html);
  const words = wordsOf(text);
  const language = detectLanguage(`${p.title} ${text}`);
  const kp = p.focusKeyphrase.trim();
  const seo: Check[] = [];

  // Keyphrase checks
  if (!kp) {
    seo.push({ id: 'keyphrase_set', status: 'bad' });
  } else {
    const kpWords = wordsOf(kp).length;
    seo.push({ id: 'keyphrase_length', status: status(kpWords <= 4, kpWords <= 6), values: { words: kpWords } });
    const titleWords = wordsOf(p.seoTitle).map(fold);
    const first = wordsOf(kp).map(fold)[0];
    const atStart = first !== undefined && titleWords.slice(0, Math.max(4, wordsOf(kp).length + 2)).includes(first);
    const inTitle = containsKeyphrase(p.seoTitle, kp);
    seo.push({ id: 'keyphrase_title', status: inTitle ? (atStart ? 'good' : 'ok') : 'bad', values: { start: atStart ? 1 : 0 } });
    seo.push({ id: 'keyphrase_meta', status: status(containsKeyphrase(p.metaDescription, kp)) });
    seo.push({ id: 'keyphrase_slug', status: status(containsKeyphrase(p.slug.replace(/-/g, ' '), kp)) });
    const intro = paragraphs(p.html)[0] ?? '';
    seo.push({ id: 'keyphrase_intro', status: status(containsKeyphrase(intro, kp)) });
    const subheads = [...p.html.matchAll(/<h[2-4]\b[^>]*>([\s\S]*?)<\/h[2-4]>/gi)].map((m) => plainText(m[1]));
    const withKp = subheads.filter((h) => containsKeyphrase(h, kp)).length;
    seo.push({
      id: 'keyphrase_subheadings',
      status: subheads.length ? status(withKp > 0 && withKp <= Math.ceil(subheads.length * 0.75), withKp > 0) : 'bad',
      values: { n: withKp, of: subheads.length },
    });
    const count = keyphraseCount(text, kp);
    const density = words.length ? (count * wordsOf(kp).length * 100) / words.length : 0;
    seo.push({
      id: 'keyphrase_density',
      status: density >= 0.5 && density <= 3 ? 'good' : density > 0 && density <= 4 ? 'ok' : 'bad',
      values: { count, density: Math.round(density * 10) / 10 },
    });
    const alts = [...p.html.matchAll(/<img\b[^>]*\balt="([^"]*)"/gi)].map((m) => decode(m[1]));
    if (p.coverAlt) alts.push(p.coverAlt);
    seo.push({ id: 'keyphrase_alt', status: status(alts.some((a) => containsKeyphrase(a, kp)), alts.length > 0) });
    const used = p.otherKeyphrases.some((o) => o.trim().toLowerCase() === kp.toLowerCase());
    seo.push({ id: 'keyphrase_used_before', status: used ? 'bad' : 'good' });
    const related = p.relatedKeyphrases.filter((r) => r.trim());
    if (related.length) {
      const found = related.filter((r) => containsKeyphrase(text, r)).length;
      seo.push({ id: 'related_keyphrases', status: status(found === related.length, found > 0), values: { n: found, of: related.length } });
    }
  }

  // Length, links, images
  seo.push({ id: 'text_length', status: status(words.length >= 600, words.length >= 300), values: { words: words.length } });
  const hrefs = [...p.html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)].map((m) => decode(m[1]));
  const hostOf = (h: string) => {
    try {
      return new URL(h).host;
    } catch {
      return null;
    }
  };
  // Internal: a path on the site, or a full link to the site's own host. Outbound: any other site.
  const internal = hrefs.filter((h) => h.startsWith('/') || (p.siteHost !== null && hostOf(h) === p.siteHost)).length;
  const outbound = hrefs.filter((h) => /^https?:\/\//i.test(h) && hostOf(h) !== p.siteHost).length;
  seo.push({ id: 'internal_links', status: status(internal > 0), values: { n: internal } });
  seo.push({ id: 'outbound_links', status: status(outbound > 0), values: { n: outbound } });
  const images = (p.html.match(/<img\b/gi)?.length ?? 0) + (p.hasCover ? 1 : 0);
  seo.push({ id: 'images', status: status(images > 0), values: { n: images } });
  const px = titleWidthPx(p.seoTitle);
  seo.push({ id: 'title_width', status: px <= TITLE_MAX_PX && px >= 300 ? 'good' : px <= TITLE_MAX_PX ? 'ok' : 'bad', values: { px, max: TITLE_MAX_PX } });
  const metaLen = p.metaDescription.trim().length;
  seo.push({ id: 'meta_length', status: metaLen >= 120 && metaLen <= 156 ? 'good' : metaLen >= 70 && metaLen <= 170 ? 'ok' : 'bad', values: { n: metaLen } });
  seo.push({ id: 'slug_length', status: status(p.slug.length <= 60, p.slug.length <= 80), values: { n: p.slug.length } });

  // Readability
  const readability: Check[] = [];
  const allSentences = paragraphs(p.html).flatMap(sentences);
  const sentenceCount = Math.max(1, allSentences.length);
  const long = allSentences.filter((s) => wordsOf(s).length > 20).length;
  const longPct = Math.round((long * 100) / sentenceCount);
  readability.push({ id: 'sentence_length', status: longPct <= 25 ? 'good' : longPct <= 35 ? 'ok' : 'bad', values: { pct: longPct } });
  const longParas = paragraphs(p.html).filter((x) => wordsOf(x).length > 150).length;
  readability.push({ id: 'paragraph_length', status: longParas === 0 ? 'good' : longParas === 1 ? 'ok' : 'bad', values: { n: longParas } });
  // Text between subheadings: more than 300 words without one is hard to scan.
  const sections = p.html.split(/<h[2-4]\b/i).map((part) => wordsOf(plainText(part)).length);
  const tooLong = sections.filter((n) => n > 300).length;
  readability.push({ id: 'subheading_distribution', status: tooLong === 0 ? 'good' : tooLong === 1 ? 'ok' : 'bad', values: { n: tooLong } });
  let starts = 1;
  let worst = 1;
  for (let i = 1; i < allSentences.length; i++) {
    const a = wordsOf(allSentences[i - 1])[0];
    const b = wordsOf(allSentences[i])[0];
    starts = a && a === b ? starts + 1 : 1;
    worst = Math.max(worst, starts);
  }
  readability.push({ id: 'consecutive_sentences', status: worst >= 3 ? 'bad' : 'good', values: { n: worst } });
  if (language === 'english' && allSentences.length >= 3) {
    const passive = allSentences.filter((s) => PASSIVE.test(s)).length;
    const passivePct = Math.round((passive * 100) / sentenceCount);
    readability.push({ id: 'passive_voice', status: passivePct <= 10 ? 'good' : passivePct <= 15 ? 'ok' : 'bad', values: { pct: passivePct } });
    const withTransition = allSentences.filter((s) => {
      const low = ` ${s.toLowerCase()} `;
      return TRANSITIONS.some((t) => low.includes(` ${t} `) || low.includes(` ${t},`));
    }).length;
    const transPct = Math.round((withTransition * 100) / sentenceCount);
    readability.push({ id: 'transition_words', status: transPct >= 30 ? 'good' : transPct >= 20 ? 'ok' : 'bad', values: { pct: transPct } });
    const syl = words.reduce((n, w) => n + syllables(w), 0);
    const ease = Math.round(206.835 - 1.015 * (words.length / sentenceCount) - 84.6 * (syl / Math.max(1, words.length)));
    readability.push({ id: 'reading_ease', status: ease >= 60 ? 'good' : ease >= 50 ? 'ok' : 'bad', values: { score: ease } });
  }

  const ai = aiChecks(p, outbound);
  return {
    language,
    words: words.length,
    seo: { score: scoreOf(seo), checks: seo },
    readability: { score: scoreOf(readability), checks: readability },
    ai: { score: scoreOf(ai), checks: ai },
  };
}

// ------------------------------------------------------------------ G12.2 AI answers

/** Words an English question starts with. */
const QUESTION_START = /^(what|how|why|which|when|where|who|whom|whose|can|could|is|are|was|does|do|did|should|will|would)\b/i;
/** Hindi and Hinglish question words, anywhere in the heading ("Marble kitne din chalta hai"). */
const QUESTION_WORD =
  /(^|[\s,(])(kya|kaise|kaisa|kaisi|kaun|kaunsa|kaunsi|kyon|kyun|kab|kahan|kitna|kitne|kitni|क्या|कैसे|कैसा|कैसी|कौन|कौनसा|कौनसी|क्यों|कब|कहां|कहाँ|कितना|कितने|कितनी)(?=[\s?,.!:)]|$)/i;
/** Openings that make readers (and AI) wait for the answer. */
const FLUFF_START = /^(in this (article|post|blog|guide)|welcome|are you|have you ever|do you ever|today we|let'?s (talk|discuss|explore)|if you are looking)/i;

export const isQuestion = (heading: string) => {
  const h = heading.trim();
  return h.endsWith('?') || QUESTION_START.test(h) || QUESTION_WORD.test(h);
};

/**
 * What AI answer engines quote: a direct answer up front, questions as subheadings each answered
 * in its first 40–60 words, an FAQ, facts and numbers with their sources, lists or tables, a
 * recent date and a named author (research on cited pages, 2025–2026).
 */
function aiChecks(p: PostForAnalysis, outbound: number): Check[] {
  const checks: Check[] = [];
  const firstPara = paragraphs(p.html)[0] ?? '';
  const introWords = wordsOf(firstPara).length;
  const fluff = FLUFF_START.test(firstPara.trim());
  checks.push({
    id: 'ai_answer_first',
    status: introWords >= 20 && introWords <= 70 && !fluff ? 'good' : introWords > 0 && introWords <= 120 && !fluff ? 'ok' : 'bad',
    values: { words: introWords },
  });
  // Each subheading with the text that follows it (up to the next subheading).
  // The text before the first subheading is not a section (split keeps no empty first part
  // when the post starts with a subheading, so filter rather than drop the first).
  const parts = p.html.split(/(?=<h[2-4]\b)/i).filter((part) => /^<h[2-4]\b/i.test(part));
  const sections = parts.map((part) => {
    const m = part.match(/^<h[2-4]\b([^>]*)>([\s\S]*?)<\/h[2-4]>([\s\S]*)$/i);
    return { faq: /data-faq-question/.test(m?.[1] ?? ''), heading: plainText(m?.[2] ?? ''), body: m?.[3] ?? '' };
  });
  // FAQ questions are counted by the FAQ check, not here.
  const questions = sections.filter((x) => !x.faq && x.heading && isQuestion(x.heading));
  checks.push({
    id: 'ai_question_headings',
    status: status(questions.length >= 2, questions.length === 1),
    values: { n: questions.length },
  });
  if (questions.length) {
    const answered = questions.filter((q) => {
      const n = wordsOf(paragraphs(q.body)[0] ?? '').length;
      return n >= 15 && n <= 80;
    }).length;
    checks.push({
      id: 'ai_direct_answers',
      status: status(answered === questions.length, answered > 0),
      values: { n: answered, of: questions.length },
    });
  }
  const faqs = (p.html.match(/data-faq-question/g) ?? []).length;
  checks.push({ id: 'ai_faq', status: status(faqs >= 3, faqs > 0), values: { n: faqs } });
  // Numbers people can quote: prices, sizes, years, percentages (not list markers).
  const facts = (plainText(p.html).match(/(?:₹|rs\.?|inr|\$)?\s?\d[\d,.]*\s?(?:%|mm|cm|m|ft|sq\.? ?ft|kg|g|tons?|years?|days?|hours?|lakh|crore|k)?/gi) ?? []).filter(
    (n) => n.replace(/\D/g, '').length >= 1,
  ).length;
  checks.push({ id: 'ai_facts', status: status(facts >= 5, facts >= 2), values: { n: facts } });
  const sourced = /data-sources/.test(p.html);
  checks.push({ id: 'ai_sources', status: sourced || outbound >= 2 ? 'good' : outbound === 1 ? 'ok' : 'bad', values: { n: outbound } });
  const lists = /<(ul|ol)\b/i.test(p.html);
  const tables = /<table\b/i.test(p.html);
  checks.push({ id: 'ai_structure', status: status(lists || tables), values: { lists: lists ? 1 : 0, tables: tables ? 1 : 0 } });
  if (p.updatedAt) {
    const days = Math.floor(((p.now ?? Date.now()) - Date.parse(p.updatedAt)) / 86_400_000);
    if (Number.isFinite(days))
      checks.push({ id: 'ai_fresh', status: status(days <= 365, days <= 730), values: { days: Math.max(0, days) } });
  }
  if (p.hasAuthor !== undefined) checks.push({ id: 'ai_author', status: p.hasAuthor ? 'good' : 'bad' });
  return checks;
}

export const scoreColor = (score: number) => (score >= 70 ? 'teal' : score >= 40 ? 'orange' : 'red');

// ------------------------------------------------------------------ templates and slugs

export const SEO_SEPARATOR = '|';

/** Fills in %title%, %site%, %sep% and %excerpt% (the same rule the server uses). */
export function resolveSeoTemplate(template: string, vars: { title: string; site: string; excerpt: string }): string {
  return template
    .replace(/%title%/g, vars.title)
    .replace(/%site%/g, vars.site)
    .replace(/%sep%/g, SEO_SEPARATOR)
    .replace(/%excerpt%/g, vars.excerpt)
    .replace(/\s+/g, ' ')
    .trim();
}

const SLUG_STOP = new Set('a an and are as at be by for from in is it of on or the to with'.split(' '));

/** A shorter address: no filler words, at most 6 words. */
export function shortSlug(slug: string): string {
  const parts = slug.split('-').filter(Boolean);
  const kept = parts.filter((w) => !SLUG_STOP.has(w));
  return (kept.length >= 2 ? kept : parts).slice(0, 6).join('-');
}
