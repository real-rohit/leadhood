import { lintCaption } from '../social/content/content-rules.util.js';
import type { PackId } from './site-packs.util.js';
import { cleanBody } from './site-blog.util.js';

/**
 * G9.2 AI blog drafts: which posts are worth writing (ideas ranked from what customers ask and
 * search for), and the checks that keep a draft true — every number must come from a cited CRM
 * fact, anything the CRM doesn't hold becomes a "fill in" line the owner must complete, and
 * stock phrases are not allowed.
 */

/** AI drafts per site per 7 days (helpful-content guidance: fewer, better posts). */
export const AI_DRAFTS_PER_WEEK = 2;
/** The marker of a line the owner must complete; publishing is refused while one is left. */
export const FILL_IN = '[Fill in:';
export const BLOG_LANGUAGES = ['English', 'Hindi', 'Hinglish'] as const;
export type BlogLanguage = (typeof BLOG_LANGUAGES)[number];

export type IdeaSource =
  'questions' | 'search' | 'product' | 'season' | 'industry';

export interface BlogIdea {
  /** Stable id of the idea (source + topic), so the screen can tell which one was picked. */
  key: string;
  source: IdeaSource;
  title: string;
  /** The search the post should answer. */
  target: string;
  /** Why this idea, in a few words ("asked 14 times in 30 days"). */
  why: string;
  score: number;
}

export interface IdeaInputs {
  questions: {
    title: string;
    example: string;
    asked: number;
    postIdea: string;
  }[];
  /** Search Console searches the site is on page two for. */
  nearPageOne: { key: string; impressions: number; position: number | null }[];
  products: { label: string }[];
  pack: PackId;
  now: Date;
  /** Titles and tags of the site's posts, so an idea isn't written twice. */
  existing: { title: string; tags: string[] }[];
}

const STOP = new Set(
  'a an and are as at be best by can do does for from how i in is it its me my near of on or our should the to vs what when where which who why will with you your kya ka ki ke hai mein aur se'.split(
    ' ',
  ),
);

/** The words that carry a topic (lower-case, no filler, simple plural folded). */
export function topicWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map((w) =>
        w.length > 3 && w.endsWith('s') && !w.endsWith('ss')
          ? w.slice(0, -1)
          : w,
      ),
  );
}

/** Overlap of two topics, 0–1 (shared words over the smaller topic's words). */
export function topicOverlap(a: string, b: string): number {
  const x = topicWords(a);
  const y = topicWords(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size);
}

/** Two topics this close would compete for the same search. */
const SAME_TOPIC = 0.6;

interface Season {
  id: string;
  title: string;
  /** Months (1–12) the season runs; ideas show from a month before it starts. */
  months: number[];
  ideas: Partial<Record<PackId | 'any', string>>;
}

/** The Indian buying calendar. Festival dates move a little each year; months are close enough. */
export const SEASONS: Season[] = [
  {
    id: 'diwali',
    title: 'Diwali',
    months: [10, 11],
    ideas: {
      stone: 'Renovating before Diwali: which stone can be fitted in time',
      food: 'Diwali gift boxes and bulk orders: how to order early',
      manufacturing: 'Diwali order rush: plan lead times and dispatch',
      any: 'Ordering before Diwali: what to book early',
    },
  },
  {
    id: 'wedding',
    title: 'Wedding season',
    months: [11, 12, 1, 2],
    ideas: {
      food: 'Wedding sweets and catering orders: quantities per guest',
      stone:
        'Getting a home ready for a wedding: quick stone and flooring updates',
      any: 'Wedding season orders: how to plan ahead',
    },
  },
  {
    id: 'building',
    title: 'Building season (after the monsoon)',
    months: [10, 11, 12, 1, 2, 3, 4, 5],
    ideas: {
      stone:
        'Starting construction after the monsoon: choosing flooring and cladding stone',
      manufacturing:
        'Peak construction months: booking materials before prices move',
    },
  },
  {
    id: 'monsoon',
    title: 'Monsoon',
    months: [6, 7, 8, 9],
    ideas: {
      stone: 'Monsoon care for stone floors and outdoor paving',
      food: 'Keeping sweets and snacks fresh in the monsoon',
      manufacturing: 'Monsoon dispatch: packing and storage against damp',
      any: 'Monsoon delivery and storage tips',
    },
  },
  {
    id: 'year-end',
    title: 'Financial year end',
    months: [2, 3],
    ideas: {
      manufacturing:
        'Year-end purchases: GST invoices and order planning before 31 March',
      any: 'Buying before the financial year ends: invoices and GST',
    },
  },
];

/** Seasons running now or starting next month, nearest first. */
export function upcomingSeasons(now: Date, pack: PackId) {
  const month = now.getUTCMonth() + 1;
  const next = (month % 12) + 1;
  return SEASONS.flatMap((s) => {
    const title = s.ideas[pack] ?? s.ideas.any;
    if (!title) return [];
    if (s.months.includes(month)) return [{ season: s, title, soon: false }];
    if (s.months[0] === next) return [{ season: s, title, soon: true }];
    return [];
  });
}

/** Evergreen topics for the kind of business (the G3.3 industry pack). */
const PACK_TOPICS: Record<PackId, string[]> = {
  stone: [
    'Granite, marble or quartz: which suits a kitchen top',
    'How to measure a room for stone flooring and how much extra to order',
    'Polished, honed or leather finish: what each looks like and where to use it',
    'Caring for marble: cleaning, sealing and stains',
  ],
  manufacturing: [
    'How to get an accurate quote: the details we need from you',
    'Minimum order quantities and lead times, explained',
    'How we check quality before dispatch',
  ],
  food: [
    'Ordering in bulk for events: how much to order per guest',
    'How long our sweets and snacks stay fresh, and how to store them',
  ],
  general: [
    'How ordering works, from enquiry to delivery',
    'Questions to ask before you buy',
  ],
};

const slugKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

/**
 * Every idea, best first. Searches the site is almost on page one for come first (a post can
 * win them), then what customers keep asking, the season, products no post covers, and the
 * industry topics. Ideas a post already covers, and repeats of a better idea, are left out.
 */
export function rankIdeas(input: IdeaInputs, limit = 12): BlogIdea[] {
  const ideas: BlogIdea[] = [];
  for (const q of input.nearPageOne) {
    ideas.push({
      key: `search:${slugKey(q.key)}`,
      source: 'search',
      title: q.key[0].toUpperCase() + q.key.slice(1),
      target: q.key,
      why: `Shown ${q.impressions} times on Google, at about position ${Math.round(q.position ?? 15)}`,
      score: 100 + Math.min(q.impressions, 2000) / 20,
    });
  }
  for (const q of input.questions) {
    ideas.push({
      key: `questions:${slugKey(q.title)}`,
      source: 'questions',
      title: q.postIdea || q.title,
      target: q.example || q.title,
      why: `Asked ${q.asked} time${q.asked === 1 ? '' : 's'} on WhatsApp in 30 days`,
      score: 70 + Math.min(q.asked, 40),
    });
  }
  for (const s of upcomingSeasons(input.now, input.pack)) {
    ideas.push({
      key: `season:${s.season.id}`,
      source: 'season',
      title: s.title,
      target: s.title,
      why: s.soon
        ? `${s.season.title} starts next month`
        : `${s.season.title} is on now`,
      score: s.soon ? 75 : 60,
    });
  }
  for (const p of input.products.slice(0, 20)) {
    ideas.push({
      key: `product:${slugKey(p.label)}`,
      source: 'product',
      title: `${p.label}: uses, sizes and how to choose`,
      target: p.label,
      why: 'A product no post explains yet',
      score: 45,
    });
  }
  for (const title of PACK_TOPICS[input.pack]) {
    ideas.push({
      key: `industry:${slugKey(title)}`,
      source: 'industry',
      title,
      target: title,
      why: 'Often searched by buyers in your trade',
      score: 35,
    });
  }

  const covered = input.existing.map((p) => `${p.title} ${p.tags.join(' ')}`);
  const kept: BlogIdea[] = [];
  for (const idea of ideas.sort((a, b) => b.score - a.score)) {
    const topic = `${idea.title} ${idea.target}`;
    if (covered.some((c) => topicOverlap(topic, c) >= SAME_TOPIC)) continue;
    if (
      kept.some(
        (k) => topicOverlap(topic, `${k.title} ${k.target}`) >= SAME_TOPIC,
      )
    )
      continue;
    kept.push(idea);
    if (kept.length >= limit) break;
  }
  return kept;
}

export interface DraftFact {
  id: string;
  label: string;
  text: string;
}

export interface DraftParagraph {
  text: string;
  factIds: string[];
}

export interface DraftSection {
  heading: string;
  paragraphs: DraftParagraph[];
  bullets: DraftParagraph[];
}

export interface AiDraft {
  title: string;
  summary: string;
  sections: DraftSection[];
  /** What the owner must add that the CRM doesn't hold. */
  fillIns: string[];
}

/** Numbers that state a fact: prices, sizes, times, counts ("₹120", "18 mm", "3 days"). */
function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));
}

/** Small numbers in ordinary language ("2 options", "one of 3 ways") aren't claims. */
const PLAIN_NUMBER = /^[1-9]$/;

/**
 * A paragraph may state a number only when a fact it cites holds that number. Anything else is
 * a claim the CRM can't back, so it becomes a line the owner must check and fill in.
 */
export function groundParagraph(
  p: DraftParagraph,
  facts: Map<string, DraftFact>,
): { text: string; factIds: string[]; fillIn: string | null } {
  const text = p.text.replace(/\s+/g, ' ').trim();
  const factIds = (p.factIds ?? []).filter((id) => facts.has(id));
  const known = new Set(
    factIds.flatMap((id) =>
      numbersIn(`${facts.get(id)!.label} ${facts.get(id)!.text}`),
    ),
  );
  const unbacked = numbersIn(text).filter(
    (n) => !PLAIN_NUMBER.test(n) && !known.has(n),
  );
  if (!unbacked.length) return { text, factIds, fillIn: null };
  return {
    text: `${FILL_IN} check and correct — ${text}]`,
    factIds,
    fillIn: `Check the numbers in: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`,
  };
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export interface BuiltDraft {
  html: string;
  summary: string;
  factIds: string[];
  fillIns: string[];
  stockPhrases: string[];
}

/**
 * The post body from the AI's sections: every paragraph grounded, the owner's own experience
 * (or a line asking for it), the photos, and a fill-in line for each thing the CRM lacks.
 */
export function buildDraftHtml(
  draft: AiDraft,
  opts: {
    facts: DraftFact[];
    business: string;
    experience: string | null;
    photos: { url: string; alt: string }[];
    bannedPhrases: string[];
  },
): BuiltDraft {
  const facts = new Map(opts.facts.map((f) => [f.id, f]));
  const used = new Set<string>();
  const fillIns: string[] = [];
  const parts: string[] = [];
  const photos = [...opts.photos];
  const stockPhrases = new Set<string>();
  const line = (p: DraftParagraph) => {
    const g = groundParagraph(p, facts);
    g.factIds.forEach((id) => used.add(id));
    if (g.fillIn) {
      fillIns.push(g.fillIn);
      return esc(g.text);
    }
    // A stock phrase says nothing a buyer can check: the owner rewrites that line.
    const hits = lintCaption(g.text, {
      bannedPhrases: opts.bannedPhrases,
    }).phraseHits;
    if (!hits.length) return esc(g.text);
    hits.forEach((h) => stockPhrases.add(h));
    fillIns.push(`Rewrite without "${hits[0]}"`);
    return esc(`${FILL_IN} rewrite plainly, without "${hits[0]}" — ${g.text}]`);
  };

  draft.sections.slice(0, 8).forEach((s, i) => {
    if (s.heading?.trim()) parts.push(`<h2>${esc(s.heading.trim())}</h2>`);
    for (const p of s.paragraphs ?? [])
      if (p?.text?.trim()) parts.push(`<p>${line(p)}</p>`);
    const bullets = (s.bullets ?? []).filter((b) => b?.text?.trim());
    if (bullets.length)
      parts.push(
        `<ul>${bullets.map((b) => `<li>${line(b)}</li>`).join('')}</ul>`,
      );
    // One real photo after the first section, another halfway.
    if ((i === 0 || i === 2) && photos.length) {
      const photo = photos.shift()!;
      parts.push(
        `<figure><img src="${esc(photo.url)}" alt="${esc(photo.alt)}"></figure>`,
      );
    }
  });

  parts.push(`<h2>${esc(`A tip from ${opts.business}`)}</h2>`);
  if (opts.experience?.trim()) {
    parts.push(
      `<blockquote><p>${esc(opts.experience.trim())}</p></blockquote>`,
    );
  } else {
    parts.push(
      `<blockquote><p>${esc(`${FILL_IN} one thing you have learnt from your own work on this — a job you did, a mistake buyers make, what you tell customers in the shop]`)}</p></blockquote>`,
    );
    fillIns.push('Add your own tip from experience');
  }
  for (const f of (draft.fillIns ?? []).slice(0, 6)) {
    const text = f?.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    parts.push(`<p>${esc(`${FILL_IN} ${text}]`)}</p>`);
    fillIns.push(text);
  }

  return {
    html: cleanBody(parts.join('')),
    summary: draft.summary?.replace(/\s+/g, ' ').trim().slice(0, 300) ?? '',
    factIds: [...used],
    fillIns,
    stockPhrases: [...stockPhrases],
  };
}

/** Fill-in lines still in a post (publishing waits until there are none). */
export function fillInsLeft(html: string): number {
  return html.split(FILL_IN).length - 1;
}
