import {
  BLOCK_VARIANTS,
  SITE_THEMES,
  type BlockType,
  type SiteTheme,
} from './site-blocks.util.js';

/**
 * G3.5 AI art direction: the style, the order of sections, each section's layout and the banner
 * photo. It never writes text — the words stay the business's own. The AI proposes; these
 * functions keep any proposal (AI or rules) within what the site can actually do.
 */

export interface ArtSection {
  id: string;
  type: string;
  heading: string;
  /** Items, photos or rows the section shows, so "a gallery of 2" isn't laid out as a mosaic. */
  count: number;
  variant: string | null;
  materialId?: string | null;
}

export interface ArtPage {
  pageId: string;
  title: string;
  slug: string;
  sections: ArtSection[];
}

export interface ArtPhoto {
  id: string;
  name: string;
  tags: string[];
  /** width / height, when known. */
  ratio: number | null;
}

export interface ArtDirection {
  theme: SiteTheme;
  /** One sentence for the owner: why this style. */
  reason: string;
  pages: {
    pageId: string;
    /** Every section id of the page, in the new order. */
    order: string[];
    /** Layout per section id ('auto' = the style's own pick). */
    variants: Record<string, string>;
    /** Banner photo for the page's hero, if it has one. */
    heroPhotoId: string | null;
  }[];
}

const FIRST = new Set(['hero']);
const LAST = ['cta', 'contact'];

/**
 * Keep a proposed order honest: every section exactly once, the banner first, call-to-action
 * and contact at the end (in that order), unknown ids dropped, forgotten ones kept in place.
 */
export function cleanOrder(
  proposed: unknown,
  sections: ArtSection[],
): string[] {
  const ids = new Set(sections.map((s) => s.id));
  const seen = new Set<string>();
  const order: string[] = [];
  for (const id of Array.isArray(proposed) ? proposed : []) {
    if (typeof id === 'string' && ids.has(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const s of sections) if (!seen.has(s.id)) order.push(s.id);
  const typeOf = new Map(sections.map((s) => [s.id, s.type]));
  const head = order.filter((id) => FIRST.has(typeOf.get(id)!));
  const tail = LAST.flatMap((t) => order.filter((id) => typeOf.get(id) === t));
  const middle = order.filter((id) => !head.includes(id) && !tail.includes(id));
  return [...head, ...middle, ...tail];
}

/** A layout the section offers, else 'auto'. Few items never get a layout made for many. */
export function cleanVariant(section: ArtSection, proposed: unknown): string {
  const allowed = BLOCK_VARIANTS[section.type as BlockType] ?? [];
  if (typeof proposed !== 'string' || !allowed.includes(proposed))
    return 'auto';
  if (section.type === 'gallery' && section.count < 4 && proposed !== 'grid')
    return 'grid';
  if (
    section.type === 'testimonials' &&
    section.count < 2 &&
    proposed === 'cards'
  )
    return 'spotlight';
  return proposed;
}

/** A landscape photo suits a banner best; then any photo. Returns null when there are none. */
export function bestBannerPhoto(
  photos: ArtPhoto[],
  current?: string | null,
): string | null {
  if (current && photos.some((p) => p.id === current)) return current;
  const wide = photos.find((p) => (p.ratio ?? 0) >= 1.2);
  return (wide ?? photos[0])?.id ?? null;
}

/** Turn any proposal into one that is safe to apply to these pages. */
export function cleanDirection(
  raw: Partial<{
    theme: unknown;
    reason: unknown;
    pages: {
      pageId?: unknown;
      order?: unknown;
      variants?: unknown;
      heroPhotoId?: unknown;
    }[];
  }>,
  pages: ArtPage[],
  photos: ArtPhoto[],
  fallbackTheme: SiteTheme,
): ArtDirection {
  const theme = SITE_THEMES.includes(raw.theme as SiteTheme)
    ? (raw.theme as SiteTheme)
    : fallbackTheme;
  const photoIds = new Set(photos.map((p) => p.id));
  return {
    theme,
    reason:
      typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 240) : '',
    pages: pages.map((page) => {
      const proposal =
        (raw.pages ?? []).find((p) => p?.pageId === page.pageId) ?? {};
      const variants = (
        proposal.variants && typeof proposal.variants === 'object'
          ? proposal.variants
          : {}
      ) as Record<string, unknown>;
      const hero = page.sections.find((s) => s.type === 'hero');
      const heroPhoto =
        typeof proposal.heroPhotoId === 'string' &&
        photoIds.has(proposal.heroPhotoId)
          ? proposal.heroPhotoId
          : hero
            ? bestBannerPhoto(photos, hero.materialId)
            : null;
      return {
        pageId: page.pageId,
        order: cleanOrder(proposal.order, page.sections),
        variants: Object.fromEntries(
          page.sections.map((s) => [s.id, cleanVariant(s, variants[s.id])]),
        ),
        heroPhotoId: hero ? heroPhoto : null,
      };
    }),
  };
}

/**
 * Without the AI (no key, no budget, or it failed): the industry's style, the sections as they
 * are, each style's own layouts, and the widest photo in the banner.
 */
export function ruleDirection(
  pages: ArtPage[],
  photos: ArtPhoto[],
  theme: SiteTheme,
): ArtDirection {
  return cleanDirection(
    {
      theme,
      reason: 'The style that suits your industry, with its own layouts.',
      pages: [],
    },
    pages,
    photos,
    theme,
  );
}

/**
 * Focal point of a photo as a CSS object-position, from sharp's attention crops. An axis with no
 * crop (the photo already had that shape) stays centred; with neither, there's nothing to say.
 */
export function focusPosition(
  attentionX: number | undefined,
  attentionY: number | undefined,
  scaledWidth: number,
  scaledHeight: number,
): string | null {
  const pct = (v: number | undefined, of: number) =>
    v === undefined || !of
      ? null
      : Math.round(Math.min(100, Math.max(0, (v / of) * 100)));
  const x = pct(attentionX, scaledWidth);
  const y = pct(attentionY, scaledHeight);
  if (x === null && y === null) return null;
  return `${x ?? 50}% ${y ?? 50}%`;
}
