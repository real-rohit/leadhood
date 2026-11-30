import type { SitePageCampaign } from '../../core/database/schema/sites.js';
import { normalizeBlocks, normalizePageSlug } from './site-blocks.util.js';

/** Campaign landing pages (workstream D): campaign settings and the starter page from a goal. Pure. */

export const MAX_LANDING_PAGES = 50;

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** utm values: letters, numbers, - _ . (what ad tools put in links). */
const utmValue = (v: unknown) =>
  str(v, 80)
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_.-]/g, '');

export function normalizeCampaign(raw: unknown): SitePageCampaign {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: SitePageCampaign = {};
  const goal = str(v.goal, 300);
  if (goal) out.goal = goal;
  if (typeof v.formId === 'string' && UUID.test(v.formId)) out.formId = v.formId;
  for (const k of ['utmSource', 'utmMedium', 'utmCampaign'] as const) {
    const value = utmValue(v[k]);
    if (value) out[k] = value;
  }
  return out;
}

/** A landing page's address from its title or goal: short, under /lp/ is not needed. */
export function landingSlug(value: string): string {
  return normalizePageSlug(value.split(/\s+/).slice(0, 6).join(' ')).slice(0, 60);
}

/** The AI's draft for a landing page (all optional: missing parts fall back to the template). */
export interface LandingCopy {
  title?: string;
  heroHeading?: string;
  heroSubheading?: string;
  benefits?: { title: string; text: string }[];
  formHeading?: string;
  formText?: string;
  faq?: { q: string; a: string }[];
  ctaHeading?: string;
  seoTitle?: string;
  seoDescription?: string;
}

export const LANDING_COPY_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    heroHeading: { type: 'string' },
    heroSubheading: { type: 'string' },
    benefits: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, text: { type: 'string' } },
        required: ['title', 'text'],
      },
    },
    formHeading: { type: 'string' },
    formText: { type: 'string' },
    faq: {
      type: 'array',
      items: {
        type: 'object',
        properties: { q: { type: 'string' }, a: { type: 'string' } },
        required: ['q', 'a'],
      },
    },
    ctaHeading: { type: 'string' },
    seoTitle: { type: 'string' },
    seoDescription: { type: 'string' },
  },
  required: ['heroHeading', 'heroSubheading', 'formHeading'],
};

/**
 * One focused page: banner → reasons → the form → questions → call / WhatsApp buttons.
 * The copy comes from the AI when there is one, else plain words from the goal.
 */
export function landingBlocks(
  goal: string,
  formId: string,
  copy: LandingCopy = {},
  contact: { whatsapp?: string; phone?: string } = {},
) {
  const heading = str(copy.heroHeading, 120) || str(goal, 120);
  const buttons = [
    ...(contact.whatsapp ? [{ label: 'Chat on WhatsApp', action: 'whatsapp' }] : []),
    ...(contact.phone ? [{ label: 'Call us', action: 'call' }] : []),
  ];
  return normalizeBlocks([
    {
      type: 'hero',
      heading,
      subheading:
        str(copy.heroSubheading, 300) || 'Tell us what you need and we will get back to you today.',
      primaryCta: { label: 'Get a quote', action: 'form', formId },
      ...(buttons[0] ? { secondaryCta: buttons[0] } : {}),
    },
    ...(copy.benefits?.length
      ? [{ type: 'features', heading: 'Why customers choose us', items: copy.benefits.slice(0, 4) }]
      : []),
    {
      type: 'form',
      formId,
      heading: str(copy.formHeading, 140) || 'Get a quote',
      text: str(copy.formText, 400) || 'Leave your number. We reply on WhatsApp or call you back.',
    },
    ...(copy.faq?.length ? [{ type: 'faq', heading: 'Questions', items: copy.faq.slice(0, 5) }] : []),
    ...(buttons.length
      ? [{ type: 'cta_buttons', heading: str(copy.ctaHeading, 140) || 'Prefer to talk?', buttons }]
      : []),
  ]);
}

/** Link of a landing page with its campaign's UTM tags (for ads, QR codes and posts). */
export function campaignLink(origin: string, path: string, campaign: SitePageCampaign): string {
  const url = new URL(path, origin.endsWith('/') ? origin : `${origin}/`);
  if (campaign.utmSource) url.searchParams.set('utm_source', campaign.utmSource);
  if (campaign.utmMedium) url.searchParams.set('utm_medium', campaign.utmMedium);
  if (campaign.utmCampaign) url.searchParams.set('utm_campaign', campaign.utmCampaign);
  return url.toString();
}
