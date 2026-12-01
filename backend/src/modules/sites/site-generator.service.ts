import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  sites,
  sitePages,
  type SiteContact,
} from '../../core/database/schema/sites.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  products,
  productCategories,
} from '../../core/database/schema/products.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import {
  testimonials,
  caseStudies,
} from '../../core/database/schema/knowledge_sources.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { packBlocks, packFor, type PackBlocks } from './site-packs.util.js';
import { fetchImage } from './site-image.util.js';
import {
  paletteFromPixels,
  suggestStyle,
  type LogoPalette,
} from './site-brand.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { lintCaption } from '../social/content/content-rules.util.js';
import { writerSystemPrompt } from '../social/content/content-prompt.util.js';
import {
  SITE_THEMES,
  normalizeBlocks,
  subdomainError,
  suggestSubdomain,
  type SiteTheme,
} from './site-blocks.util.js';

/** Copy the AI writes for a new site; every field has a templated fallback. */
export interface SiteCopy {
  heroHeading: string;
  heroSubheading: string;
  features: { title: string; text: string }[];
  about: string;
  faq: { q: string; a: string }[];
  ctaHeading: string;
  ctaText: string;
  seoTitle: string;
  seoDescription: string;
}

const COPY_SCHEMA = {
  type: 'object',
  properties: {
    heroHeading: { type: 'string' },
    heroSubheading: { type: 'string' },
    features: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, text: { type: 'string' } },
        required: ['title', 'text'],
      },
    },
    about: { type: 'string' },
    faq: {
      type: 'array',
      items: {
        type: 'object',
        properties: { q: { type: 'string' }, a: { type: 'string' } },
        required: ['q', 'a'],
      },
    },
    ctaHeading: { type: 'string' },
    ctaText: { type: 'string' },
    seoTitle: { type: 'string' },
    seoDescription: { type: 'string' },
  },
  required: [
    'heroHeading',
    'heroSubheading',
    'features',
    'about',
    'faq',
    'ctaHeading',
    'ctaText',
    'seoTitle',
    'seoDescription',
  ],
};

interface OrgFacts {
  name: string;
  industry: string | null;
  description: string | null;
  audience: string | null;
  address: string | null;
  logoUrl: string | null;
  whatsapp: string | null;
  categories: string[];
  productCount: number;
  serviceShare: number;
  heroMaterialId: string | null;
  hasTestimonials: boolean;
  hasProjects: boolean;
  hasMedia: boolean;
}

/**
 * Builds a first draft website for any org from its CRM data. AI writes the copy when the
 * org has budget; otherwise (or if the AI fails or writes stock phrases) templated copy from
 * the business profile is used, so every org gets a working site.
 */
@Injectable()
export class SiteGeneratorService {
  private readonly logger = new Logger(SiteGeneratorService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async generate(
    organizationId: string,
    opts: { theme?: string; useAi?: boolean } = {},
  ) {
    const [existing] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (existing)
      throw new BadRequestException('This organization already has a website');
    const facts = await this.loadFacts(organizationId);
    // No style picked: the one that suits the industry (G3.2).
    const theme: SiteTheme = SITE_THEMES.includes(opts.theme as SiteTheme)
      ? (opts.theme as SiteTheme)
      : suggestStyle(facts.industry, facts.description, facts.name);
    const palette = await this.logoPalette(facts.logoUrl);
    const template = templateCopy(facts);
    let copy = template;
    let usedAi = false;
    if (opts.useAi !== false) {
      try {
        await this.content.assertBudget(organizationId);
        const ai = await this.aiCopy(organizationId, facts);
        copy = mergeCopy(ai, template);
        usedAi = true;
      } catch (err) {
        this.logger.warn(
          `Site copy fell back to template for ${organizationId}: ${(err as Error).message}`,
        );
      }
    }

    const subdomain = await this.uniqueSubdomain(facts.name, organizationId);
    const contact: SiteContact = {
      ...(facts.whatsapp ? { whatsapp: facts.whatsapp } : {}),
      ...(facts.address ? { address: facts.address } : {}),
    };
    const primaryCta = facts.whatsapp
      ? { label: 'Chat on WhatsApp', action: 'whatsapp' as const }
      : { label: 'Contact us', action: 'form' as const };
    const offering = facts.serviceShare > 0.5 ? 'Services' : 'Products';
    const offeringSlug = offering.toLowerCase();

    const pack = await this.industryPack(organizationId, facts);
    const [applications, story] = [
      pack.home.filter((b) => b.type === 'applications'),
      pack.home.filter((b) => b.type !== 'applications'),
    ];
    const home: Record<string, unknown>[] = [
      {
        type: 'hero',
        heading: copy.heroHeading,
        subheading: copy.heroSubheading,
        materialId: facts.heroMaterialId,
        primaryCta,
        ...(facts.productCount
          ? {
              secondaryCta: {
                label: `See our ${offering.toLowerCase()}`,
                action: 'link',
                href: `/${offeringSlug}`,
              },
            }
          : {}),
      },
      { type: 'features', heading: `Why ${facts.name}`, items: copy.features },
      ...(facts.productCount
        ? [
            {
              type: 'products',
              heading: `Our ${offering.toLowerCase()}`,
              source: 'featured',
              limit: 8,
            },
          ]
        : []),
      ...applications,
      ...(facts.hasTestimonials
        ? [{ type: 'testimonials', heading: 'What customers say', limit: 6 }]
        : []),
      ...(facts.hasMedia
        ? [{ type: 'gallery', heading: 'Gallery', limit: 8 }]
        : []),
      ...story,
      ...(copy.faq.length
        ? [{ type: 'faq', heading: 'Questions we get asked', items: copy.faq }]
        : []),
      {
        type: 'cta',
        heading: copy.ctaHeading,
        text: copy.ctaText,
        cta: primaryCta,
      },
    ];
    const pages: {
      slug: string;
      title: string;
      kind: string;
      blocks: Record<string, unknown>[];
    }[] = [{ slug: '', title: 'Home', kind: 'home', blocks: home }];
    if (facts.productCount) {
      pages.push({
        slug: offeringSlug,
        title: offering,
        kind: 'products',
        blocks: [
          {
            type: 'text',
            heading: `Our ${offering.toLowerCase()}`,
            body: facts.categories.length
              ? `We offer ${facts.categories.slice(0, 6).join(', ')}.`
              : '',
          },
          { type: 'products', source: 'featured', limit: 24 },
          ...pack.products,
          {
            type: 'cta',
            heading: 'Need help choosing?',
            text: 'Tell us what you need and we will suggest the right option.',
            cta: primaryCta,
          },
        ],
      });
    }
    pages.push({
      slug: 'about',
      title: 'About',
      kind: 'about',
      blocks: [
        { type: 'text', heading: `About ${facts.name}`, body: copy.about },
        ...(facts.hasProjects
          ? [{ type: 'projects', heading: 'Recent work', limit: 4 }]
          : []),
        ...(facts.hasMedia ? [{ type: 'gallery', limit: 8 }] : []),
      ],
    });
    pages.push({
      slug: 'contact',
      title: 'Contact',
      kind: 'contact',
      blocks: [
        {
          type: 'contact',
          heading: 'Get in touch',
          showForm: true,
          showMap: true,
          showHours: true,
        },
      ],
    });

    await this.db.transaction(async (tx) => {
      const [site] = await tx
        .insert(sites)
        .values({
          organizationId,
          subdomain,
          theme,
          brand: {
            ...(facts.logoUrl && /^https:\/\//.test(facts.logoUrl)
              ? { logoUrl: facts.logoUrl }
              : {}),
            // A colourful logo sets the brand colours; a black one keeps the style's own.
            ...(palette && !palette.monochrome
              ? {
                  primaryColor: palette.primaryColor,
                  ...(palette.accentColor
                    ? { accentColor: palette.accentColor }
                    : {}),
                }
              : {}),
          },
          contact,
          seo: {
            title: copy.seoTitle.slice(0, 70),
            description: copy.seoDescription.slice(0, 160),
          },
        })
        .returning({ id: sites.id });
      await tx.insert(sitePages).values(
        pages.map((p, i) => ({
          siteId: site.id,
          organizationId,
          slug: p.slug,
          title: p.title,
          kind: p.kind,
          blocks: normalizeBlocks(p.blocks),
          sortOrder: i,
        })),
      );
    });
    return { subdomain, usedAi };
  }

  /** Ready sections for this kind of business (G3.3); also offered to existing sites. */
  async industryPack(
    organizationId: string,
    known?: OrgFacts,
  ): Promise<PackBlocks> {
    const facts = known ?? (await this.loadFacts(organizationId));
    const [names, materials] = await Promise.all([
      this.db
        .select({ name: products.name })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            eq(products.type, 'product'),
          ),
        )
        .orderBy(asc(products.name))
        .limit(20),
      this.db
        .select({
          id: marketingMaterials.id,
          name: marketingMaterials.name,
          tags: marketingMaterials.tags,
        })
        .from(marketingMaterials)
        .where(
          and(
            eq(marketingMaterials.organizationId, organizationId),
            eq(marketingMaterials.isActive, true),
            eq(marketingMaterials.mediaType, 'image'),
          ),
        )
        .orderBy(desc(marketingMaterials.createdAt))
        .limit(200),
    ]);
    return packBlocks(
      packFor(facts.industry, facts.description, facts.name),
      names.map((n) => n.name),
      materials.map((m) => ({ ...m, tags: m.tags ?? [] })),
    );
  }

  /** The style and logo colours this business would get (create screen and Design tab). */
  async brandSuggestion(
    organizationId: string,
    logoUrl?: string | null,
  ): Promise<{
    theme: SiteTheme;
    logoUrl: string | null;
    palette: LogoPalette | null;
  }> {
    const facts = await this.loadFacts(organizationId);
    const logo = logoUrl?.trim() || facts.logoUrl;
    return {
      theme: suggestStyle(facts.industry, facts.description, facts.name),
      logoUrl: logo,
      palette: await this.logoPalette(logo),
    };
  }

  /** Brand colours from the logo; null when there's no logo or it can't be read. */
  async logoPalette(url: string | null): Promise<LogoPalette | null> {
    try {
      const bytes = await fetchImage(url);
      if (!bytes) return null;
      const { data } = await sharp(bytes, { limitInputPixels: 40_000_000 })
        .resize(64, 64, { fit: 'inside' })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return paletteFromPixels(data);
    } catch (err) {
      this.logger.warn(`Logo colours not read: ${(err as Error).message}`);
      return null;
    }
  }

  private async loadFacts(organizationId: string): Promise<OrgFacts> {
    const [org] = await this.db
      .select({ slug: organizations.slug, settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const [profile] = await this.db
      .select()
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const legacy = (org?.settings?.businessProfile || {}) as Record<
      string,
      string | undefined
    >;

    const productStats = (await this.db.execute(sql`
      SELECT count(*)::int AS n, coalesce(avg(CASE WHEN type = 'service' THEN 1 ELSE 0 END), 0)::float AS service_share
      FROM ${products}
      WHERE organization_id = ${organizationId} AND is_active = true AND deleted_at IS NULL
    `)) as unknown as { n: number; service_share: number }[];
    const stats = Array.from(productStats)[0] ?? { n: 0, service_share: 0 };

    const [categories, hero, testimonial, project, wa] = await Promise.all([
      this.db
        .select({ name: productCategories.name })
        .from(productCategories)
        .where(eq(productCategories.organizationId, organizationId))
        .orderBy(asc(productCategories.name))
        .limit(12),
      this.db
        .select({ id: marketingMaterials.id })
        .from(marketingMaterials)
        .where(
          and(
            eq(marketingMaterials.organizationId, organizationId),
            eq(marketingMaterials.isActive, true),
            eq(marketingMaterials.mediaType, 'image'),
          ),
        )
        .orderBy(desc(marketingMaterials.createdAt))
        .limit(1),
      this.db
        .select({ id: testimonials.id })
        .from(testimonials)
        .where(
          and(
            eq(testimonials.organizationId, organizationId),
            eq(testimonials.approved, true),
          ),
        )
        .limit(1),
      this.db
        .select({ id: caseStudies.id })
        .from(caseStudies)
        .where(
          and(
            eq(caseStudies.organizationId, organizationId),
            eq(caseStudies.approved, true),
          ),
        )
        .limit(1),
      this.db
        .select({ phone: whatsappInstances.phoneNumber })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId))
        .orderBy(desc(whatsappInstances.isDefault))
        .limit(1),
    ]);
    const anyMedia = await this.db
      .select({ id: marketingMaterials.id })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.isActive, true),
        ),
      )
      .limit(1);

    const name =
      profile?.companyName?.trim() || humanize(org?.slug) || 'Our business';
    return {
      name,
      industry: profile?.industry ?? null,
      description: profile?.description ?? null,
      audience: profile?.targetAudience ?? null,
      address: legacy.address?.trim() || null,
      logoUrl: legacy.logoUrl?.trim() || null,
      whatsapp: (wa[0]?.phone || '').replace(/\D/g, '') || null,
      categories: categories.map((c) => c.name),
      productCount: stats.n,
      serviceShare: Number(stats.service_share) || 0,
      heroMaterialId: hero[0]?.id ?? null,
      hasTestimonials: testimonial.length > 0,
      hasProjects: project.length > 0,
      hasMedia: anyMedia.length > 0,
    };
  }

  private async aiCopy(
    organizationId: string,
    facts: OrgFacts,
  ): Promise<Partial<SiteCopy>> {
    const ctx = await this.content.buildContext(organizationId);
    if (!ctx.facts.length) throw new Error('No business data to write from');
    const prompt = [
      `Write the copy for ${facts.name}'s website. Plain, specific and warm — the owner talking, not an agency.`,
      'Use ONLY the FACTS. No invented numbers, years, awards, prices or claims.',
      'heroHeading: max 8 words, says what the business does. heroSubheading: 1–2 sentences, who it serves and one concrete detail.',
      'features: 3–4 short reasons to choose this business, each grounded in a fact. about: 2 short paragraphs.',
      'faq: 3–5 questions customers ask before buying, answered only from the facts (skip a question rather than guess).',
      'ctaHeading/ctaText: one clear, low-pressure next step. seoTitle ≤ 60 chars incl. the business name; seoDescription ≤ 155 chars.',
      `FACTS\n${ctx.facts.map((f) => `[${f.id}] (${f.kind}) ${f.label}${f.text ? ` — ${f.text.slice(0, 300)}` : ''}`).join('\n')}`,
      facts.categories.length
        ? `Product categories: ${facts.categories.join(', ')}`
        : '',
      facts.address ? `Address: ${facts.address}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    let copy = await this.ai.generateStructured<SiteCopy>(
      organizationId,
      MARKETING_OPS.siteCopy,
      prompt,
      COPY_SCHEMA,
      writerSystemPrompt(ctx),
    );
    const offending = stockPhraseFields(copy, ctx.bannedPhrases);
    if (offending.length) {
      // One retry naming the problem; whatever still fails falls back to the template.
      copy = await this.ai.generateStructured<SiteCopy>(
        organizationId,
        MARKETING_OPS.siteCopy,
        `${prompt}\n\nYour last draft used stock marketing phrases in: ${offending.join(', ')}. Rewrite those plainly.`,
        COPY_SCHEMA,
        writerSystemPrompt(ctx),
      );
    }
    const stillBad = new Set(stockPhraseFields(copy, ctx.bannedPhrases));
    const clean: Partial<SiteCopy> = {};
    for (const [key, value] of Object.entries(copy || {}) as [
      keyof SiteCopy,
      SiteCopy[keyof SiteCopy],
    ][]) {
      if (!stillBad.has(key)) (clean as Record<string, unknown>)[key] = value;
    }
    return clean;
  }

  private async uniqueSubdomain(
    name: string,
    organizationId: string,
  ): Promise<string> {
    let base = suggestSubdomain(name);
    if (base.length < 3 || subdomainError(base))
      base = `site-${organizationId.slice(0, 8)}`;
    for (let i = 0; i < 50; i += 1) {
      const candidate = i === 0 ? base : `${base.slice(0, 36)}-${i + 1}`;
      if (subdomainError(candidate)) continue;
      const [taken] = await this.db
        .select({ id: sites.id })
        .from(sites)
        .where(eq(sites.subdomain, candidate));
      if (!taken) return candidate;
    }
    return `site-${organizationId.slice(0, 13).replace(/-/g, '')}`;
  }
}

function humanize(slug: string | null | undefined): string {
  return (slug || '')
    .split(/[-_]+/)
    .filter((w) => w && !/^[0-9a-f]{6,}$/i.test(w))
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function firstSentence(text: string | null): string {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^.{20,240}?[.!?](\s|$)/);
  return (m ? m[0] : t.slice(0, 240)).trim();
}

/** Deterministic copy from the business profile — always available, never invents anything. */
export function templateCopy(f: {
  name: string;
  industry: string | null;
  description: string | null;
  audience: string | null;
  address: string | null;
  categories: string[];
  whatsapp: string | null;
}): SiteCopy {
  const what = f.industry ? `${f.industry}` : 'Products and services';
  const where = f.address
    ? ` — ${f.address.split(',').slice(-2).join(',').trim()}`
    : '';
  const features = [
    ...(f.categories.length
      ? [{ title: 'What we offer', text: f.categories.slice(0, 5).join(', ') }]
      : []),
    ...(f.audience
      ? [{ title: 'Who we work with', text: f.audience.slice(0, 280) }]
      : []),
    ...(f.address
      ? [{ title: 'Where to find us', text: f.address.slice(0, 280) }]
      : []),
    {
      title: 'Talk to a person',
      text: f.whatsapp
        ? 'Message us on WhatsApp and the team replies directly.'
        : 'Send us a message and the team replies directly.',
    },
  ].slice(0, 4);
  const faq = [
    ...(f.categories.length
      ? [
          {
            q: 'What do you offer?',
            a: `We offer ${f.categories.slice(0, 8).join(', ')}.`,
          },
        ]
      : []),
    ...(f.address ? [{ q: 'Where are you located?', a: f.address }] : []),
    {
      q: 'How do I get a quote?',
      a: f.whatsapp
        ? 'Message us on WhatsApp with what you need and we will reply with details.'
        : 'Use the contact form and we will get back to you with details.',
    },
  ];
  return {
    heroHeading: f.name,
    heroSubheading: firstSentence(f.description) || `${what}${where}.`,
    features,
    about: (f.description || `${f.name} — ${what}${where}.`).slice(0, 2000),
    faq,
    ctaHeading: 'Have a question?',
    ctaText: f.whatsapp
      ? 'Message us on WhatsApp — we usually reply the same day.'
      : 'Send us a message and we will get back to you.',
    seoTitle: `${f.name}${f.industry ? ` | ${f.industry}` : ''}`.slice(0, 60),
    seoDescription: (
      firstSentence(f.description) || `${f.name}: ${what}${where}.`
    ).slice(0, 155),
  };
}

/** AI fields where present and sane, template otherwise. */
export function mergeCopy(ai: Partial<SiteCopy>, template: SiteCopy): SiteCopy {
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
  const list = <T>(v: unknown, ok: (x: T) => boolean): T[] | null =>
    Array.isArray(v) && v.length && v.every(ok) ? (v as T[]) : null;
  return {
    heroHeading: text(ai.heroHeading, 120) ?? template.heroHeading,
    heroSubheading: text(ai.heroSubheading, 300) ?? template.heroSubheading,
    features:
      list<{ title: string; text: string }>(ai.features, (x) =>
        Boolean(x?.title && x?.text),
      )?.slice(0, 4) ?? template.features,
    about: text(ai.about, 2000) ?? template.about,
    faq:
      list<{ q: string; a: string }>(ai.faq, (x) =>
        Boolean(x?.q && x?.a),
      )?.slice(0, 6) ?? template.faq,
    ctaHeading: text(ai.ctaHeading, 120) ?? template.ctaHeading,
    ctaText: text(ai.ctaText, 300) ?? template.ctaText,
    seoTitle: text(ai.seoTitle, 70) ?? template.seoTitle,
    seoDescription: text(ai.seoDescription, 160) ?? template.seoDescription,
  };
}

/** Copy fields that contain stock marketing phrases. */
export function stockPhraseFields(
  copy: Partial<SiteCopy> | null | undefined,
  banned: string[],
): (keyof SiteCopy)[] {
  if (!copy) return [];
  const bad: (keyof SiteCopy)[] = [];
  for (const [key, value] of Object.entries(copy) as [
    keyof SiteCopy,
    unknown,
  ][]) {
    const text =
      typeof value === 'string' ? value : JSON.stringify(value ?? '');
    if (
      lintCaption(`${text} padding to skip the length check`, {
        bannedPhrases: banned,
        maxHashtags: 99,
        maxEmoji: 99,
      }).phraseHits.length
    ) {
      bad.push(key);
    }
  }
  return bad;
}
