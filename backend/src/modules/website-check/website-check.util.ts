import type { AiReadiness } from './ai-readiness.util.js';
import type { PageFacts } from './page-extract.util.js';

/**
 * G7.1 website check: findings from the crawled pages and the business's own CRM data. Each
 * finding is an id (worded and explained in the dashboard's languages), a level, numbers to
 * fill in, and example pages. No AI: free and repeatable.
 */

export type FindingLevel = 'critical' | 'warn' | 'tip';

export interface Finding {
  id: string;
  level: FindingLevel;
  params?: Record<string, string | number>;
  /** Up to 5 example pages (or names, for CRM findings). */
  examples?: string[];
}

export interface SiteFacts {
  startUrl: string;
  finalUrl: string;
  https: boolean;
  homeStatus: number;
  robotsTxt: boolean;
  /** robots.txt keeps search engines off the home page. */
  homeBlocked: boolean;
  sitemap: boolean;
  /** The crawl hit its page or time limit. */
  stoppedEarly: boolean;
  /** G12.5: robots.txt as served (null when there is none). */
  robotsText?: string | null;
}

export interface SpeedFacts {
  /** Lighthouse performance score on a phone, 0–100. */
  score: number;
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
}

export interface CrmFacts {
  businessName: string | null;
  /** Phone numbers the business uses (digits). */
  phones: string[];
  /** PIN code from the address, when it has one. */
  pinCode: string | null;
  products: string[];
  /** What customers keep asking (G2.2 topics): title + key words. */
  questions: { title: string; words: string[] }[];
}

export interface CompetitorFacts {
  url: string;
  ok: boolean;
  error?: string;
  title?: string;
  hasDescription?: boolean;
  h1?: boolean;
  schema?: string[];
  whatsapp?: boolean;
  words?: number;
}

export interface WebsiteReport {
  url: string;
  finalUrl: string;
  checkedAt: string;
  score: number;
  pagesChecked: number;
  stoppedEarly: boolean;
  speed: SpeedFacts | null;
  findings: Finding[];
  /** The Leadhood script (G7.5) is on the home page. Missing on reports from before it. */
  widget?: boolean;
  pages: {
    url: string;
    status: number;
    title: string;
    words: number;
    /** Added for the fix pack (G7.2); absent in older reports. */
    description?: string;
    h1?: string;
    excerpt?: string;
    missingAlt?: string[];
  }[];
  competitors: CompetitorFacts[];
  /** G12.5: ready for AI answers (absent on reports from before it). */
  ai?: AiReadiness;
}

const WEIGHT: Record<FindingLevel, number> = { critical: 15, warn: 6, tip: 2 };
const LOCAL_SCHEMA =
  /^(LocalBusiness|Organization|Store|HomeAndConstructionBusiness|ProfessionalService|.*Store|.*Business)$/i;
const STOP = new Set([
  'what',
  'which',
  'with',
  'from',
  'your',
  'have',
  'does',
  'kya',
  'hai',
  'ka',
  'ki',
  'ke',
  'the',
  'and',
  'for',
  'price',
  'rate',
  'about',
  'there',
  'they',
  'this',
  'that',
  'how',
  'much',
]);

/** Last 10 digits: Indian numbers match with or without +91 or a leading 0. */
const last10 = (digits: string) => digits.replace(/\D/g, '').slice(-10);

/** Key words of a customer-question topic, for "does the site answer it?". */
export function topicWords(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 4 && !STOP.has(w)),
    ),
  ].slice(0, 6);
}

/** Lower-case words of a name, for matching "Statuario Marble 18mm" in page text. */
function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
}

export function websiteFindings(
  site: SiteFacts,
  pages: PageFacts[],
  speed: SpeedFacts | null,
  crm: CrmFacts,
): Finding[] {
  const f: Finding[] = [];
  const ok = pages.filter((p) => p.status >= 200 && p.status < 300);
  const home = pages[0];
  const sample = (list: PageFacts[]) => list.slice(0, 5).map((p) => p.url);

  // Reachability and indexing
  if (site.homeStatus < 200 || site.homeStatus >= 400 || !home) {
    f.push({
      id: 'home_unreachable',
      level: 'critical',
      params: { status: site.homeStatus },
    });
    return f;
  }
  if (!site.https) f.push({ id: 'not_https', level: 'critical' });
  if (site.homeBlocked) f.push({ id: 'blocked_by_robots', level: 'critical' });
  if (home.noindex) f.push({ id: 'noindex_home', level: 'critical' });
  if (!home.viewport) f.push({ id: 'not_mobile', level: 'critical' });
  const noindex = ok.filter((p) => p !== home && p.noindex);
  if (noindex.length)
    f.push({
      id: 'noindex_pages',
      level: 'tip',
      params: { n: noindex.length },
      examples: sample(noindex),
    });

  // Speed on phones
  if (speed) {
    if (speed.score < 50)
      f.push({
        id: 'slow_mobile',
        level: 'critical',
        params: { score: speed.score },
      });
    else if (speed.score < 90)
      f.push({
        id: 'speed_mobile',
        level: 'warn',
        params: { score: speed.score },
      });
  }

  // Titles and descriptions
  const noTitle = ok.filter((p) => !p.title);
  if (!home.title) f.push({ id: 'no_title_home', level: 'critical' });
  else if (noTitle.length)
    f.push({
      id: 'missing_titles',
      level: 'warn',
      params: { n: noTitle.length },
      examples: sample(noTitle),
    });
  const byTitle = new Map<string, PageFacts[]>();
  for (const p of ok)
    if (p.title)
      byTitle.set(p.title.toLowerCase(), [
        ...(byTitle.get(p.title.toLowerCase()) ?? []),
        p,
      ]);
  const dupTitles = [...byTitle.values()].filter((l) => l.length > 1).flat();
  if (dupTitles.length)
    f.push({
      id: 'duplicate_titles',
      level: 'warn',
      params: { n: dupTitles.length },
      examples: sample(dupTitles),
    });
  const longTitles = ok.filter((p) => p.title.length > 65);
  if (longTitles.length)
    f.push({
      id: 'long_titles',
      level: 'tip',
      params: { n: longTitles.length },
      examples: sample(longTitles),
    });
  const noDesc = ok.filter((p) => !p.description);
  if (noDesc.length)
    f.push({
      id: 'missing_descriptions',
      level: 'warn',
      params: { n: noDesc.length },
      examples: sample(noDesc),
    });
  const byDesc = new Map<string, PageFacts[]>();
  for (const p of ok)
    if (p.description)
      byDesc.set(p.description.toLowerCase(), [
        ...(byDesc.get(p.description.toLowerCase()) ?? []),
        p,
      ]);
  const dupDesc = [...byDesc.values()].filter((l) => l.length > 1).flat();
  if (dupDesc.length)
    f.push({
      id: 'duplicate_descriptions',
      level: 'tip',
      params: { n: dupDesc.length },
      examples: sample(dupDesc),
    });

  // Headings, content, images
  const noH1 = ok.filter((p) => p.h1.length === 0);
  if (noH1.length)
    f.push({
      id: 'missing_h1',
      level: 'warn',
      params: { n: noH1.length },
      examples: sample(noH1),
    });
  const manyH1 = ok.filter((p) => p.h1.length > 1);
  if (manyH1.length)
    f.push({
      id: 'multiple_h1',
      level: 'tip',
      params: { n: manyH1.length },
      examples: sample(manyH1),
    });
  const thin = ok.filter((p) => p.words < 150);
  if (thin.length)
    f.push({
      id: 'thin_pages',
      level: 'tip',
      params: { n: thin.length },
      examples: sample(thin),
    });
  const images = ok.reduce((n, p) => n + p.images, 0);
  const noAlt = ok.reduce((n, p) => n + p.imagesWithoutAlt, 0);
  if (noAlt > 0) {
    f.push({
      id: 'images_no_alt',
      level: noAlt / Math.max(1, images) > 0.3 ? 'warn' : 'tip',
      params: { n: noAlt, total: images },
      examples: sample(ok.filter((p) => p.imagesWithoutAlt > 0)),
    });
  }
  const noCanonical = ok.filter((p) => !p.canonical);
  if (noCanonical.length === ok.length && ok.length > 1)
    f.push({ id: 'no_canonical', level: 'tip' });
  if (!home.ogImage) f.push({ id: 'no_share_image', level: 'tip' });

  // Broken pages, sitemap, robots
  const broken = pages.filter((p) => p.status >= 400);
  if (broken.length)
    f.push({
      id: 'broken_pages',
      level: 'warn',
      params: { n: broken.length },
      examples: sample(broken),
    });
  if (!site.sitemap) f.push({ id: 'no_sitemap', level: 'warn' });
  if (!site.robotsTxt) f.push({ id: 'no_robots', level: 'tip' });

  // Being found locally, and being contacted
  const allSchema = new Set(ok.flatMap((p) => p.schemaTypes));
  if (![...allSchema].some((t) => LOCAL_SCHEMA.test(t)))
    f.push({ id: 'no_business_schema', level: 'warn' });
  if (!ok.some((p) => p.whatsapp)) f.push({ id: 'no_whatsapp', level: 'warn' });
  if (!ok.some((p) => p.tel.length))
    f.push({ id: 'no_phone_link', level: 'tip' });
  if (!ok.some((p) => p.googleMaps)) f.push({ id: 'no_map', level: 'tip' });
  if (!ok.some((p) => p.form) && !ok.some((p) => p.whatsapp))
    f.push({ id: 'no_contact_route', level: 'critical' });

  // Against the business's own data
  const siteText = ok.map((p) => p.text).join(' ');
  const siteDigits = ok
    .map((p) => `${p.text.replace(/[^\d]/g, ' ')} ${p.tel.join(' ')}`)
    .join(' ')
    .replace(/\s+/g, ' ');
  const phones = [
    ...new Set(crm.phones.map(last10).filter((d) => d.length === 10)),
  ];
  if (
    phones.length &&
    !phones.some((d) => siteDigits.replace(/\s/g, '').includes(d))
  ) {
    f.push({
      id: 'phone_mismatch',
      level: 'warn',
      params: { phone: phones[0] },
    });
  }
  if (crm.pinCode && !siteText.includes(crm.pinCode))
    f.push({
      id: 'address_missing',
      level: 'tip',
      params: { pin: crm.pinCode },
    });
  if (crm.businessName) {
    const words = nameWords(crm.businessName);
    const homeText = `${home.title} ${home.text}`.toLowerCase();
    if (words.length && !words.every((w) => homeText.includes(w))) {
      f.push({
        id: 'name_missing',
        level: 'warn',
        params: { name: crm.businessName },
      });
    }
  }
  const missingProducts = crm.products.filter((name) => {
    const words = nameWords(name);
    return words.length > 0 && !words.every((w) => siteText.includes(w));
  });
  if (crm.products.length && missingProducts.length) {
    f.push({
      id: 'products_missing',
      level:
        missingProducts.length / crm.products.length > 0.5 ? 'warn' : 'tip',
      params: { n: missingProducts.length, total: crm.products.length },
      examples: missingProducts.slice(0, 5),
    });
  }
  const unanswered = crm.questions.filter((q) => {
    const found = q.words.filter((w) => siteText.includes(w)).length;
    return q.words.length > 0 && found < Math.ceil(q.words.length / 2);
  });
  if (unanswered.length) {
    f.push({
      id: 'questions_unanswered',
      level: 'warn',
      params: { n: unanswered.length },
      examples: unanswered.slice(0, 5).map((q) => q.title),
    });
  }
  if (site.stoppedEarly)
    f.push({ id: 'crawl_limited', level: 'tip', params: { n: pages.length } });

  const order: Record<FindingLevel, number> = { critical: 0, warn: 1, tip: 2 };
  return f.sort((a, b) => order[a.level] - order[b.level]);
}

/** 100 minus the weight of what's wrong; the crawl-limit note costs nothing. */
export function websiteScore(findings: Finding[]): number {
  const lost = findings
    .filter((x) => x.id !== 'crawl_limited')
    .reduce((n, x) => n + WEIGHT[x.level], 0);
  return Math.max(0, 100 - lost);
}

/** PageSpeed Insights (Lighthouse) mobile result → the numbers we show. */
export function speedFromPageSpeed(json: unknown): SpeedFacts | null {
  const lh = (
    json as {
      lighthouseResult?: {
        categories?: { performance?: { score?: number } };
        audits?: Record<string, { numericValue?: number }>;
      };
    }
  )?.lighthouseResult;
  const score = lh?.categories?.performance?.score;
  if (typeof score !== 'number') return null;
  const num = (id: string) => {
    const v = lh?.audits?.[id]?.numericValue;
    return typeof v === 'number' ? v : null;
  };
  const cls = num('cumulative-layout-shift');
  return {
    score: Math.round(score * 100),
    lcpMs:
      num('largest-contentful-paint') !== null
        ? Math.round(num('largest-contentful-paint')!)
        : null,
    cls: cls !== null ? Math.round(cls * 1000) / 1000 : null,
    tbtMs:
      num('total-blocking-time') !== null
        ? Math.round(num('total-blocking-time')!)
        : null,
  };
}
