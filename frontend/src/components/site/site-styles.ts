/**
 * Design styles for org websites (G3.1). A style is its look (site.module.css) plus the layout
 * each section takes unless the owner picked one. Keep the ids in sync with SITE_THEMES in
 * backend/src/modules/sites/site-blocks.util.ts.
 */
export type SectionLayouts = {
  hero: 'split' | 'centered' | 'cover' | 'banner';
  text: 'plain' | 'centered';
  features: 'cards' | 'numbered' | 'lines';
  products: 'grid' | 'tall' | 'list';
  gallery: 'grid' | 'masonry' | 'strip';
  testimonials: 'cards' | 'spotlight';
  stats: 'plain' | 'band';
  cta: 'band' | 'split' | 'minimal';
  applications: 'cards' | 'overlay';
  portfolio: 'cards' | 'alternating';
  story: 'steps' | 'timeline';
};

const BASE: SectionLayouts = {
  hero: 'split',
  text: 'plain',
  features: 'cards',
  products: 'grid',
  gallery: 'grid',
  testimonials: 'cards',
  stats: 'plain',
  cta: 'band',
  applications: 'cards',
  portfolio: 'cards',
  story: 'steps',
};

export const STYLE_LAYOUTS: Record<string, SectionLayouts> = {
  classic: BASE,
  modern: { ...BASE, gallery: 'masonry', stats: 'band' },
  bold: {
    ...BASE,
    applications: 'overlay',
    hero: 'cover',
    features: 'numbered',
    products: 'tall',
    gallery: 'strip',
    testimonials: 'spotlight',
    stats: 'band',
    cta: 'split',
  },
  elegant: {
    ...BASE,
    applications: 'overlay',
    portfolio: 'alternating',
    story: 'timeline',
    hero: 'centered',
    text: 'centered',
    features: 'lines',
    products: 'tall',
    gallery: 'masonry',
    testimonials: 'spotlight',
    cta: 'minimal',
  },
  fresh: { ...BASE, stats: 'band' },
  minimal: {
    ...BASE,
    portfolio: 'alternating',
    hero: 'banner',
    features: 'lines',
    products: 'list',
    testimonials: 'spotlight',
    cta: 'minimal',
  },
  luxe: {
    ...BASE,
    applications: 'overlay',
    portfolio: 'alternating',
    story: 'timeline',
    hero: 'cover',
    text: 'centered',
    features: 'lines',
    products: 'tall',
    gallery: 'masonry',
    testimonials: 'spotlight',
    cta: 'split',
  },
  studio: {
    ...BASE,
    applications: 'overlay',
    portfolio: 'alternating',
    hero: 'banner',
    features: 'numbered',
    products: 'tall',
    gallery: 'strip',
    testimonials: 'spotlight',
    cta: 'minimal',
  },
  heritage: {
    ...BASE,
    hero: 'centered',
    gallery: 'masonry',
    stats: 'band',
    portfolio: 'alternating',
    story: 'timeline',
  },
  industrial: {
    ...BASE,
    hero: 'cover',
    features: 'numbered',
    stats: 'band',
    cta: 'split',
  },
};

/** Layouts each section offers (the editor's choices). */
export const LAYOUT_OPTIONS: {
  [K in keyof SectionLayouts]: SectionLayouts[K][];
} = {
  hero: ['split', 'centered', 'cover', 'banner'],
  text: ['plain', 'centered'],
  features: ['cards', 'numbered', 'lines'],
  products: ['grid', 'tall', 'list'],
  gallery: ['grid', 'masonry', 'strip'],
  testimonials: ['cards', 'spotlight'],
  stats: ['plain', 'band'],
  cta: ['band', 'split', 'minimal'],
  applications: ['cards', 'overlay'],
  portfolio: ['cards', 'alternating'],
  story: ['steps', 'timeline'],
};

/** The layout a section renders with: the owner's pick, else the style's. */
export function layoutOf<K extends keyof SectionLayouts>(
  theme: string,
  type: K,
  chosen: unknown,
): SectionLayouts[K] {
  if (
    typeof chosen === 'string' &&
    (LAYOUT_OPTIONS[type] as string[]).includes(chosen)
  ) {
    return chosen as SectionLayouts[K];
  }
  return (STYLE_LAYOUTS[theme] ?? BASE)[type];
}
