import { randomUUID } from 'node:crypto';
import type {
  SiteBlock,
  SiteCta,
  SiteCtaAction,
} from '../../core/database/schema/sites.js';

/**
 * Block model for org websites. Every write goes through `normalizeBlocks`, so whatever the
 * dashboard (or an AI) sends, what's stored and rendered is bounded, typed and link-safe.
 */

export const SITE_THEMES = [
  'classic',
  'modern',
  'bold',
  'elegant',
  'fresh',
  'minimal',
  'luxe',
  'studio',
  'heritage',
  'industrial',
] as const;
export type SiteTheme = (typeof SITE_THEMES)[number];

export const BLOCK_TYPES = [
  'hero',
  'text',
  'features',
  'products',
  'gallery',
  'testimonials',
  'projects',
  'faq',
  'stats',
  'cta',
  'contact',
  'specs',
  'applications',
  'portfolio',
  'story',
  'form',
  'cta_buttons',
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

/**
 * Layouts a section can take (G3.1). 'auto' (or no variant) means the style's own pick, so a
 * style change restyles the whole site; a chosen variant sticks.
 */
export const BLOCK_VARIANTS: Partial<Record<BlockType, readonly string[]>> = {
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
  form: ['card', 'split'],
  cta_buttons: ['row', 'stacked', 'sticky'],
};

function variantOf(type: BlockType, value: unknown): string | undefined {
  return typeof value === 'string' && BLOCK_VARIANTS[type]?.includes(value)
    ? value
    : undefined;
}

/** Blocks whose content comes from CRM data and is snapshotted at publish. */
export const DATA_BLOCKS = new Set<BlockType>([
  'products',
  'gallery',
  'testimonials',
  'projects',
]);

export const CTA_ACTIONS: SiteCtaAction[] = [
  'whatsapp',
  'call',
  'form',
  'link',
  'download',
];
const MAX_BLOCKS_PER_PAGE = 30;

/** Subdomains nobody may claim. */
const RESERVED_SUBDOMAINS = new Set([
  'www',
  'by-host',
  'traefik-config',
  'app',
  'api',
  'admin',
  'mail',
  'smtp',
  'ftp',
  'cdn',
  'static',
  'assets',
  'media',
  'dashboard',
  'login',
  'auth',
  'help',
  'support',
  'docs',
  'blog',
  'status',
  'site',
  'sites',
  'ventaiq',
  'test',
  'staging',
  'dev',
  'demo',
]);

function str(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+\n/g, '\n').trim().slice(0, max);
}

function int(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function uuidList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return [
    ...new Set(
      value.filter((v): v is string => typeof v === 'string' && re.test(v)),
    ),
  ].slice(0, max);
}

/** http(s) URLs and site-relative paths only — never javascript:, data: or protocol-relative. */
export function safeHref(value: unknown): string | undefined {
  const href = str(value, 500);
  if (!href) return undefined;
  if (/^\/(?!\/)[\w\-./?=&#%]*$/.test(href)) return href;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

/** Only https images (our CDN, product images) can be shown. */
export function safeImageUrl(value: unknown): string | undefined {
  const href = str(value, 1000);
  if (!href) return undefined;
  try {
    return new URL(href).protocol === 'https:' ? href : undefined;
  } catch {
    return undefined;
  }
}

export function normalizeCta(value: unknown): SiteCta | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const label = str(v.label, 40);
  const action = CTA_ACTIONS.includes(v.action as SiteCtaAction)
    ? (v.action as SiteCtaAction)
    : null;
  if (!label || !action) return undefined;
  if (action === 'link' || action === 'download') {
    const href = safeHref(v.href);
    return href ? { label, action, href } : undefined;
  }
  if (action === 'form') {
    const formId = uuidList([v.formId], 1)[0];
    return formId ? { label, action, formId } : { label, action };
  }
  return { label, action };
}

function items<T>(
  value: unknown,
  max: number,
  map: (item: Record<string, unknown>) => T | null,
): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const raw of value) {
    if (out.length >= max) break;
    if (!raw || typeof raw !== 'object') continue;
    const mapped = map(raw as Record<string, unknown>);
    if (mapped) out.push(mapped);
  }
  return out;
}

/** One block, cleaned; null when the type is unknown or it would render nothing. */
export function normalizeBlock(raw: unknown): SiteBlock | null {
  const block = normalizeBlockContent(raw);
  if (!block) return null;
  const variant = variantOf(
    block.type as BlockType,
    (raw as Record<string, unknown>).variant,
  );
  return variant ? { ...block, variant } : block;
}

function normalizeBlockContent(raw: unknown): SiteBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const type = b.type as BlockType;
  if (!BLOCK_TYPES.includes(type)) return null;
  const id =
    typeof b.id === 'string' && /^[\w-]{6,64}$/.test(b.id)
      ? b.id
      : randomUUID();
  const heading = str(b.heading, 140);

  switch (type) {
    case 'hero': {
      const block = {
        id,
        type,
        heading: str(b.heading, 120),
        subheading: str(b.subheading, 300),
        imageUrl: safeImageUrl(b.imageUrl),
        /** A marketing-library photo; resolved to its URL at publish. */
        materialId: uuidList([b.materialId], 1)[0],
        primaryCta: normalizeCta(b.primaryCta),
        secondaryCta: normalizeCta(b.secondaryCta),
      };
      return block.heading ? block : null;
    }
    case 'text': {
      const body = str(b.body, 5000);
      return body || heading ? { id, type, heading, body } : null;
    }
    case 'features': {
      const list = items(b.items, 8, (i) => {
        const title = str(i.title, 80);
        return title ? { title, text: str(i.text, 300) } : null;
      });
      return list.length ? { id, type, heading, items: list } : null;
    }
    case 'products': {
      const source = ['featured', 'category', 'pick'].includes(
        b.source as string,
      )
        ? (b.source as string)
        : 'featured';
      return {
        id,
        type,
        heading,
        source,
        categoryId: uuidList([b.categoryId], 1)[0],
        productIds: uuidList(b.productIds, 24),
        limit: int(b.limit, 1, 24, 8),
        showPrices: b.showPrices !== false,
      };
    }
    case 'gallery': {
      const materialIds = uuidList(b.materialIds, 24);
      return { id, type, heading, materialIds, limit: int(b.limit, 1, 24, 8) };
    }
    case 'testimonials':
    case 'projects':
      return {
        id,
        type,
        heading,
        limit: int(b.limit, 1, 12, type === 'projects' ? 4 : 6),
      };
    case 'faq': {
      const list = items(b.items, 20, (i) => {
        const q = str(i.q, 200);
        const a = str(i.a, 1200);
        return q && a ? { q, a } : null;
      });
      return list.length ? { id, type, heading, items: list } : null;
    }
    case 'stats': {
      const list = items(b.items, 6, (i) => {
        const value = str(i.value, 20);
        const label = str(i.label, 60);
        return value && label ? { value, label } : null;
      });
      return list.length ? { id, type, items: list } : null;
    }
    case 'cta': {
      const cta = normalizeCta(b.cta);
      return heading && cta
        ? { id, type, heading, text: str(b.text, 300), cta }
        : null;
    }
    case 'specs': {
      // A table the owner fills in: e.g. Stone | Finish | Thickness | Sizes.
      const columns = (Array.isArray(b.columns) ? b.columns : [])
        .map((c) => str(c, 40))
        .filter(Boolean)
        .slice(0, 6);
      if (columns.length < 2) return null;
      const rows = (Array.isArray(b.rows) ? b.rows : [])
        .filter((r): r is unknown[] => Array.isArray(r))
        .map((r) => columns.map((_, i) => str(r[i], 80)))
        .filter((r) => r[0])
        .slice(0, 40);
      return rows.length
        ? { id, type, heading, columns, rows, note: str(b.note, 200) }
        : null;
    }
    case 'applications': {
      const list = items(b.items, 8, (i) => {
        const title = str(i.title, 60);
        return title
          ? {
              title,
              text: str(i.text, 200),
              materialId: uuidList([i.materialId], 1)[0],
            }
          : null;
      });
      return list.length ? { id, type, heading, items: list } : null;
    }
    case 'portfolio': {
      const list = items(b.items, 12, (i) => {
        const title = str(i.title, 80);
        return title
          ? {
              title,
              location: str(i.location, 80),
              text: str(i.text, 400),
              materialIds: uuidList(i.materialIds, 6),
            }
          : null;
      });
      return list.length ? { id, type, heading, items: list } : null;
    }
    case 'story': {
      const list = items(b.items, 8, (i) => {
        const title = str(i.title, 80);
        return title
          ? {
              label: str(i.label, 30),
              title,
              text: str(i.text, 300),
              materialId: uuidList([i.materialId], 1)[0],
            }
          : null;
      });
      return list.length ? { id, type, heading, items: list } : null;
    }
    case 'form': {
      // A website form (site_forms) placed on the page; drawn from the form's live definition.
      const formId = uuidList([b.formId], 1)[0];
      return formId
        ? { id, type, heading, text: str(b.text, 400), formId }
        : null;
    }
    case 'cta_buttons': {
      // Up to four buttons (call, WhatsApp, form, download, link) side by side.
      const buttons = items(b.buttons, 4, (i) => normalizeCta(i) ?? null);
      return buttons.length
        ? { id, type, heading, text: str(b.text, 300), buttons }
        : null;
    }
    case 'contact':
      return {
        id,
        type,
        heading: heading || 'Get in touch',
        showForm: b.showForm !== false,
        showMap: b.showMap !== false,
        showHours: b.showHours !== false,
      };
    default:
      return null;
  }
}

export function normalizeBlocks(raw: unknown): SiteBlock[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SiteBlock[] = [];
  for (const item of raw) {
    if (out.length >= MAX_BLOCKS_PER_PAGE) break;
    const block = normalizeBlock(item);
    if (!block) continue;
    if (seen.has(block.id)) block.id = randomUUID();
    seen.add(block.id);
    out.push(block);
  }
  return out;
}

/** Page slug: '' for home, else lower-case words joined by hyphens. */
export function normalizePageSlug(value: unknown): string {
  return str(value, 120)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9/]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/(^[-/]+|[-/]+$)/g, '')
    .replace(/-+/g, '-');
}

/** Suggested subdomain from a business name; validity is checked separately. */
export function suggestSubdomain(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export function subdomainError(value: string): string | null {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(value)) {
    return 'Use 3–40 lower-case letters, numbers or hyphens (not at the start or end).';
  }
  if (value.includes('--')) return 'Use single hyphens only.';
  if (RESERVED_SUBDOMAINS.has(value)) return 'That name is reserved.';
  return null;
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/** Public path for a page slug. */
export function pagePath(slug: string): string {
  return slug ? `/${slug}` : '/';
}
