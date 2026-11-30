import { lintCaption } from '../social/content/content-rules.util.js';

/**
 * G7.2 fix pack: the actual fixes for a checked website, ready to paste — titles and search
 * descriptions per page, answers to what customers ask, photo descriptions, Google business
 * info (JSON-LD), product page outlines and a tracked WhatsApp button. The AI drafts the words;
 * these functions keep every draft short, plain and true, and stand in when there is no AI.
 */

export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;

export interface PageToFix {
  url: string;
  title: string;
  description: string;
  h1: string;
  excerpt: string;
  /** Finding ids that put this page in the pack. */
  reasons: string[];
}

export interface PageFix {
  url: string;
  current: { title: string; description: string };
  title: string;
  description: string;
  reasons: string[];
  source: 'ai' | 'template';
}

export interface FaqFix {
  question: string;
  /** Null when the CRM doesn't hold the answer: the owner fills it in. */
  answer: string | null;
  factIds: string[];
  fillIn: string | null;
}

export interface AltFix {
  page: string;
  image: string;
  /** Null when the file name says nothing (IMG_1234.jpg): describe it yourself. */
  suggestion: string | null;
}

export interface ProductFix {
  name: string;
  title: string;
  description: string;
  outline: string[];
}

export interface FixPack {
  createdAt: string;
  /** 'ai' when the AI wrote the words (checked here), else plain templates. */
  source: 'ai' | 'template';
  pages: PageFix[];
  faqs: FaqFix[];
  altTexts: AltFix[];
  products: ProductFix[];
  schema: { localBusiness: string | null; faq: string | null };
  whatsapp: { url: string; code: string; html: string } | null;
}

/** Website clichés on top of the social stock phrases: they say nothing a customer can check. */
const WEB_STOCK = [
  'one-stop shop',
  'one stop shop',
  'one-stop destination',
  'all your needs',
  'unparalleled',
  'top-notch',
  'top notch',
  'leading supplier',
  'leading manufacturer',
  'premier ',
  'unmatched',
  'trusted by thousands',
  'best quality',
  'finest quality',
];
const stock = (banned: string[]) => [...WEB_STOCK, ...banned];

const clean = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/\s+/g, ' ')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim()
    : '';

/** Cut at a word boundary so nothing ends mid-word. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).replace(/\s+\S*$/, '');
  return (cut || text.slice(0, max)).replace(/[\s,;:–—-]+$/, '');
}

/** Words of a page address: "/products/italian-marble" → "Italian marble". */
function pathWords(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    const words = decodeURIComponent(last)
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    return words ? words[0].toUpperCase() + words.slice(1) : '';
  } catch {
    return '';
  }
}

const isHome = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/+$/, '') === '';
  } catch {
    return false;
  }
};

/** A plain title when the AI isn't available (or wrote something unusable). */
export function templateTitle(
  page: PageToFix,
  business: string,
  topic: string | null,
): string {
  if (isHome(page.url)) {
    return clip(topic ? `${business} | ${topic}` : business, TITLE_MAX);
  }
  const base = page.h1 || pathWords(page.url) || page.title || business;
  const withName = `${base} | ${business}`;
  return clip(withName.length <= TITLE_MAX ? withName : base, TITLE_MAX);
}

/** A plain description: the page's own first sentences, else a short honest line. */
export function templateDescription(
  page: PageToFix,
  business: string,
  /** Descriptions already in use: a fix must not repeat one. */
  avoid: string[] = [],
): string {
  const used = new Set(avoid.map((d) => d.trim().toLowerCase()));
  // Whole sentences only: headings, menu items and button labels don't end in a full stop.
  const sentences = page.excerpt
    .split('\n')
    .flatMap((line) => clean(line).split(/(?<=[.!?])\s+/))
    .filter((s) => s.length > 20 && /[.!?]$/.test(s));
  let text = '';
  for (const s of sentences) {
    if ((text ? `${text} ${s}` : s).length > DESCRIPTION_MAX) break;
    text = text ? `${text} ${s}` : s;
  }
  if (text.length >= 60 && !used.has(text.toLowerCase())) return text;
  const subject = page.h1 || pathWords(page.url) || business;
  return clip(
    `${subject.toLowerCase() === business.toLowerCase() ? business : `${subject} — ${business}`}. Message us on WhatsApp for details and prices.`,
    DESCRIPTION_MAX,
  );
}

/** A current title the check found no fault with is kept if it says something: "Home" doesn't. */
export const titleWorthKeeping = (title: string, business: string) =>
  title.length <= TITLE_MAX &&
  (title.length >= 25 || title.toLowerCase().includes(business.toLowerCase()));

export const descriptionWorthKeeping = (description: string) =>
  description.length >= 50;

/** Keep an AI title only if it is short, plain and doesn't repeat stock phrases. */
export function checkTitle(
  raw: unknown,
  fallback: string,
  business: string,
  home: boolean,
  banned: string[],
): { text: string; ok: boolean } {
  let title = clean(raw);
  if (
    title.length < 10 ||
    lintCaption(title, { bannedPhrases: stock(banned) }).phraseHits.length
  ) {
    return { text: fallback, ok: false };
  }
  title = clip(title, TITLE_MAX);
  if (home && !title.toLowerCase().includes(business.toLowerCase())) {
    const named = `${title} | ${business}`;
    title =
      named.length <= TITLE_MAX
        ? named
        : clip(`${business} | ${title}`, TITLE_MAX);
  }
  return { text: title, ok: true };
}

export function checkDescription(
  raw: unknown,
  fallback: string,
  banned: string[],
): { text: string; ok: boolean } {
  const text = clean(raw);
  if (
    text.length < 50 ||
    lintCaption(text, { bannedPhrases: stock(banned) }).phraseHits.length
  ) {
    return { text: fallback, ok: false };
  }
  return { text: clip(text, DESCRIPTION_MAX), ok: true };
}

/** Two pages must not end up with the same title: add what the later page is about. */
export function dedupeTitles(fixes: PageFix[]): PageFix[] {
  const seen = new Set<string>();
  return fixes.map((f) => {
    let title = f.title;
    if (seen.has(title.toLowerCase())) {
      const extra = pathWords(f.url);
      title = clip(extra ? `${extra} | ${title}` : title, TITLE_MAX);
    }
    seen.add(title.toLowerCase());
    return { ...f, title };
  });
}

/** An AI answer counts only if it cites facts that exist; otherwise the owner fills it in. */
export function checkAnswer(
  question: string,
  raw: { answer?: unknown; factIds?: unknown; fillIn?: unknown } | undefined,
  validIds: Set<string>,
  banned: string[],
): FaqFix {
  const factIds = Array.isArray(raw?.factIds)
    ? [
        ...new Set(
          raw.factIds.filter(
            (id): id is string => typeof id === 'string' && validIds.has(id),
          ),
        ),
      ]
    : [];
  const answer = clean(raw?.answer);
  const fillIn =
    clean(raw?.fillIn) || 'Write the answer in a few plain sentences.';
  if (
    !answer ||
    !factIds.length ||
    lintCaption(answer, { bannedPhrases: stock(banned) }).phraseHits.length
  ) {
    return { question, answer: null, factIds: [], fillIn };
  }
  return { question, answer: clip(answer, 600), factIds, fillIn: null };
}

const CAMERA_NAME =
  /^(img|dsc|dcim|pxl|photo|image|pic|whatsapp image|screenshot|screen shot|untitled|unnamed|download|file)[\s_-]*\d*/i;

/** A photo description from its file name and page, or null when the name says nothing. */
export function altSuggestion(src: string, pageHeading: string): string | null {
  let name = '';
  try {
    name = decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '');
  } catch {
    return null;
  }
  const words = name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_.]+/g, ' ')
    .replace(/\b\d{2,}x\d{2,}\b/gi, ' ') // 800x600
    .replace(
      /\b(scaled|resized|copy|final|min|large|small|thumb|thumbnail|web)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  const letters = words.replace(/[^a-z]/gi, '');
  if (
    CAMERA_NAME.test(words) ||
    letters.length < 4 ||
    /^[0-9a-f\s]{12,}$/i.test(words)
  )
    return null;
  const text = words[0].toUpperCase() + words.slice(1).toLowerCase();
  const heading = pageHeading.trim();
  return clip(
    heading && !text.toLowerCase().includes(heading.toLowerCase())
      ? `${text} — ${heading}`
      : text,
    120,
  );
}

export interface BusinessInfo {
  name: string;
  url: string;
  description: string | null;
  phone: string | null;
  address: string | null;
  logo: string | null;
  hours: string | null;
}

const jsonLd = (data: unknown) =>
  `<script type="application/ld+json">\n${JSON.stringify(data, null, 2).replace(/</g, '\\u003c')}\n</script>`;

/** Google business info (schema.org LocalBusiness) from the CRM, ready to paste. */
export function localBusinessSchema(info: BusinessInfo): string {
  return jsonLd({
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: info.name,
    url: info.url,
    ...(info.description ? { description: clip(info.description, 300) } : {}),
    ...(info.phone ? { telephone: info.phone } : {}),
    ...(info.address ? { address: info.address } : {}),
    ...(info.logo ? { logo: info.logo, image: info.logo } : {}),
    ...(info.hours ? { openingHours: info.hours } : {}),
  });
}

/** FAQ schema for the answered questions only. */
export function faqSchema(faqs: FaqFix[]): string | null {
  const answered = faqs.filter((f) => f.answer);
  if (!answered.length) return null;
  return jsonLd({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: answered.map((f) => ({
      '@type': 'Question',
      name: f.question,
      acceptedAnswer: { '@type': 'Answer', text: f.answer },
    })),
  });
}

export interface ProductInfo {
  name: string;
  description: string | null;
  price: number | null;
  unit: string | null;
  currency: string | null;
}

/** A page outline for a product the website never mentions, from the CRM. */
export function productOutline(p: ProductInfo, business: string): ProductFix {
  const desc = clean(p.description);
  const price =
    p.price && p.price > 0
      ? `Price: from ${p.currency === 'INR' || !p.currency ? '₹' : `${p.currency} `}${p.price.toLocaleString('en-IN')}${p.unit ? ` per ${p.unit}` : ''} (check it's current).`
      : 'Price: "Ask for today\'s price on WhatsApp".';
  return {
    name: p.name,
    title: clip(`${p.name} | ${business}`, TITLE_MAX),
    description:
      desc.length >= 50
        ? clip(desc, DESCRIPTION_MAX)
        : clip(
            `${p.name} from ${business}. Ask for sizes, finishes and today's price on WhatsApp.`,
            DESCRIPTION_MAX,
          ),
    outline: [
      `Heading: ${p.name}`,
      desc
        ? `What it is: ${clip(desc, 300)}`
        : 'What it is: [fill in — two or three plain sentences]',
      'Sizes and thickness: [fill in]',
      'Finishes or options: [fill in]',
      'Where it is used: [fill in — e.g. flooring, kitchen tops]',
      price,
      'Photos: 3–6 real photos, each with a description',
      'Button: "Chat on WhatsApp" (the tracked button below)',
    ],
  };
}

/** A WhatsApp button for any website, sending people through the tracked link. */
export function whatsappButtonHtml(url: string): string {
  return [
    `<a href="${url}" target="_blank" rel="noopener"`,
    '   style="position:fixed;right:18px;bottom:18px;z-index:9999;display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:999px;background:#25D366;color:#fff;font:600 16px/1 system-ui,sans-serif;text-decoration:none;box-shadow:0 6px 18px rgba(0,0,0,.2)">',
    '  Chat on WhatsApp',
    '</a>',
  ].join('\n');
}
