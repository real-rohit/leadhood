/**
 * Email template blocks: the same idea (and some of the same block types) as site pages
 * (modules/sites/site-blocks.util.ts), limited to what renders well in every mail client.
 * Pure: normalised on every write so bad input never reaches the renderer.
 */
import { randomUUID } from 'crypto';
import type { EmailBlock } from '../../../core/database/schema/email_marketing.js';
import { safeHref, safeImageUrl } from '../../sites/site-blocks.util.js';

export const EMAIL_BLOCK_TYPES = [
  'hero',
  'heading',
  'text',
  'image',
  'button',
  'features',
  'products',
  'divider',
  'spacer',
] as const;
export type EmailBlockType = (typeof EMAIL_BLOCK_TYPES)[number];

export const MAX_EMAIL_BLOCKS = 40;

const ALIGN = ['left', 'center', 'right'] as const;
type Align = (typeof ALIGN)[number];

function str(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim().slice(0, max);
}

function align(value: unknown, fallback: Align = 'left'): Align {
  return ALIGN.includes(value as Align) ? (value as Align) : fallback;
}

function hexColor(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
}

/** A link in an email: absolute http(s) or mailto/tel. Merge fields may stay inside. */
export function safeEmailHref(value: unknown): string | undefined {
  const href = str(value, 1000);
  if (!href) return undefined;
  if (/^(mailto|tel):[^\s<>"']+$/i.test(href)) return href;
  // `{{unsubscribe_url}}` and other merge fields are filled at send time.
  if (/^\{\{\s*[a-z_]+\s*\}\}$/i.test(href)) return href;
  const safe = safeHref(href);
  return safe && /^https?:\/\//i.test(safe) ? safe : undefined;
}

function cta(value: unknown): { label: string; href: string } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const label = str(v.label, 60);
  const href = safeEmailHref(v.href);
  return label && href ? { label, href } : undefined;
}

function uuidList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && re.test(v)))].slice(0, max);
}

/** One block, cleaned; null when the type is unknown or it would render nothing. */
export function normalizeEmailBlock(raw: unknown): EmailBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const type = b.type as EmailBlockType;
  if (!EMAIL_BLOCK_TYPES.includes(type)) return null;
  const id = typeof b.id === 'string' && /^[\w-]{6,64}$/.test(b.id) ? b.id : randomUUID();
  switch (type) {
    case 'hero': {
      const heading = str(b.heading, 140);
      if (!heading) return null;
      return {
        id,
        type,
        heading,
        subheading: str(b.subheading, 400),
        imageUrl: safeImageUrl(b.imageUrl),
        cta: cta(b.cta),
      };
    }
    case 'heading': {
      const text = str(b.text, 200);
      return text ? { id, type, text, level: b.level === 2 ? 2 : 1, align: align(b.align) } : null;
    }
    case 'text': {
      const body = str(b.body, 5000);
      return body ? { id, type, body, align: align(b.align) } : null;
    }
    case 'image': {
      const imageUrl = safeImageUrl(b.imageUrl);
      return imageUrl
        ? { id, type, imageUrl, alt: str(b.alt, 200), href: safeEmailHref(b.href), align: align(b.align, 'center') }
        : null;
    }
    case 'button': {
      const label = str(b.label, 60);
      const href = safeEmailHref(b.href);
      return label && href
        ? { id, type, label, href, color: hexColor(b.color), align: align(b.align, 'center') }
        : null;
    }
    case 'features': {
      const items = (Array.isArray(b.items) ? b.items : [])
        .map((i) => (i && typeof i === 'object' ? (i as Record<string, unknown>) : null))
        .filter((i): i is Record<string, unknown> => !!i)
        .map((i) => ({ title: str(i.title, 80), text: str(i.text, 300) }))
        .filter((i) => i.title)
        .slice(0, 6);
      return items.length ? { id, type, heading: str(b.heading, 140), items } : null;
    }
    case 'products': {
      const productIds = uuidList(b.productIds, 6);
      return productIds.length
        ? { id, type, heading: str(b.heading, 140), productIds, showPrices: b.showPrices !== false }
        : null;
    }
    case 'divider':
      return { id, type };
    case 'spacer': {
      const n = Number(b.size);
      return { id, type, size: Number.isFinite(n) ? Math.min(80, Math.max(8, Math.round(n))) : 24 };
    }
  }
  return null;
}

export function normalizeEmailBlocks(raw: unknown): EmailBlock[] {
  if (!Array.isArray(raw)) return [];
  const out: EmailBlock[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_EMAIL_BLOCKS) break;
    const block = normalizeEmailBlock(item);
    if (!block) continue;
    if (ids.has(block.id)) block.id = randomUUID();
    ids.add(block.id);
    out.push(block);
  }
  return out;
}

/**
 * Site page blocks → email blocks ("reuse my website section"). Only the types that make sense
 * in a mail are taken; CTA actions other than plain links (call / WhatsApp / form) become links
 * to the given site URL.
 */
export function siteBlocksToEmailBlocks(
  siteBlocks: Array<Record<string, unknown>>,
  siteUrl?: string | null,
): EmailBlock[] {
  const ctaOf = (c: unknown) => {
    if (!c || typeof c !== 'object') return undefined;
    const v = c as Record<string, unknown>;
    const href = typeof v.href === 'string' && /^https?:/i.test(v.href) ? v.href : siteUrl || undefined;
    return v.label && href ? { label: v.label, href } : undefined;
  };
  const out: unknown[] = [];
  for (const b of siteBlocks || []) {
    switch (b?.type) {
      case 'hero':
        out.push({ type: 'hero', heading: b.heading, subheading: b.subheading, imageUrl: b.imageUrl, cta: ctaOf(b.primaryCta) });
        break;
      case 'text':
        if (b.heading) out.push({ type: 'heading', text: b.heading, level: 2 });
        out.push({ type: 'text', body: b.body });
        break;
      case 'features':
        out.push({ type: 'features', heading: b.heading, items: b.items });
        break;
      case 'products':
        out.push({ type: 'products', heading: b.heading, productIds: b.productIds, showPrices: b.showPrices });
        break;
      case 'cta': {
        if (b.heading) out.push({ type: 'heading', text: b.heading, level: 2, align: 'center' });
        if (b.text) out.push({ type: 'text', body: b.text, align: 'center' });
        const c = ctaOf(b.cta);
        if (c) out.push({ type: 'button', label: c.label, href: c.href });
        break;
      }
      case 'faq':
        if (b.heading) out.push({ type: 'heading', text: b.heading, level: 2 });
        for (const item of (Array.isArray(b.items) ? b.items : []) as Array<Record<string, unknown>>) {
          out.push({ type: 'text', body: `**${item.q}**\n${item.a}` });
        }
        break;
      default:
        break;
    }
  }
  return normalizeEmailBlocks(out);
}

/** A starter template so a new campaign is never a blank page. */
export function starterBlocks(businessName: string): EmailBlock[] {
  return normalizeEmailBlocks([
    { type: 'heading', text: `News from ${businessName || 'us'}`, level: 1 },
    { type: 'text', body: 'Hello {{first_name|there}},\n\nWrite your message here.' },
    { type: 'button', label: 'See more', href: 'https://example.com' },
  ]);
}
