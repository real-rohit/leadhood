import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import sharp from 'sharp';
import { DatabaseService } from '../../core/database/database.service.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { sites, type SiteBlock } from '../../core/database/schema/sites.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import {
  BLOCK_VARIANTS,
  SITE_THEMES,
  type SiteTheme,
} from './site-blocks.util.js';
import { suggestStyle } from './site-brand.util.js';
import { fetchImage } from './site-image.util.js';
import {
  cleanDirection,
  focusPosition,
  ruleDirection,
  type ArtDirection,
  type ArtPage,
  type ArtPhoto,
} from './site-art.util.js';
import { SitesService } from './sites.service.js';

/** Photos looked at per proposal (newest first, plus any the site already uses). */
const MAX_PHOTOS = 30;
const FOCUS_RE = /^\d{1,3}% \d{1,3}%$/;

const STYLE_NOTES: Record<SiteTheme, string> = {
  classic: 'clean and friendly, blue buttons, sans-serif',
  modern: 'soft gradients, rounded, bold sans-serif; tech and services',
  bold: 'dark background, orange accents, heavy type; strong products',
  elegant: 'cream and brown, serif headings, calm; fashion, beauty, events',
  fresh: 'green, rounded, friendly; health, farms, schools',
  minimal: 'black and white, lots of space; designers, premium simple',
  luxe: 'dark with gold, refined serif, big photos; marble, granite, jewellery, interiors',
  studio:
    'editorial, very large grotesk type, wide photos; architects, agencies',
  heritage:
    'warm cream and terracotta, classic serif; food, crafts, family businesses',
  industrial:
    'concrete grey and safety orange, condensed capitals; factories, construction',
};

const DIRECTION_SCHEMA = {
  type: 'object',
  properties: {
    theme: { type: 'string', enum: [...SITE_THEMES] },
    reason: { type: 'string' },
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          pageId: { type: 'string' },
          order: { type: 'array', items: { type: 'string' } },
          variants: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sectionId: { type: 'string' },
                layout: { type: 'string' },
              },
              required: ['sectionId', 'layout'],
            },
          },
          heroPhotoId: { type: 'string' },
        },
        required: ['pageId', 'order', 'variants'],
      },
    },
  },
  required: ['theme', 'reason', 'pages'],
};

export interface ArtProposal extends ArtDirection {
  source: 'ai' | 'rules';
  /** Where each photo's subject is, by URL (CSS object-position), for crops that keep it. */
  focus: Record<string, string>;
}

/** G3.5: the AI as art director for the business's website. Proposes; the owner applies. */
@Injectable()
export class SiteArtService {
  private readonly logger = new Logger(SiteArtService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sites: SitesService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async propose(organizationId: string): Promise<ArtProposal> {
    const mine = await this.sites.getMine(organizationId);
    if (!mine) throw new BadRequestException('Create the website first');
    const pages = mine.pages.map((p) => ({
      pageId: p.id,
      title: p.title,
      slug: p.slug,
      sections: p.blocks.map(artSection),
    }));
    const used = pages.flatMap((p) =>
      p.sections
        .map((s) => s.materialId)
        .filter((id): id is string => Boolean(id)),
    );
    const rows = await this.db
      .select({
        id: marketingMaterials.id,
        name: marketingMaterials.name,
        tags: marketingMaterials.tags,
        url: marketingMaterials.url,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.mediaType, 'image'),
          // Library photos, plus inactive ones the site already shows (e.g. from operations).
          used.length
            ? or(
                eq(marketingMaterials.isActive, true),
                inArray(marketingMaterials.id, used),
              )
            : eq(marketingMaterials.isActive, true),
        ),
      )
      .orderBy(desc(marketingMaterials.createdAt))
      .limit(MAX_PHOTOS);
    const looked = await this.lookAt(
      rows.map((r) => ({ id: r.id, url: this.sites.mediaUrl(r.url) })),
    );
    const photos: ArtPhoto[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      tags: r.tags ?? [],
      ratio: looked.get(r.id)?.ratio ?? null,
    }));
    const focus = Object.fromEntries(
      rows
        .map(
          (r) => [this.sites.mediaUrl(r.url), looked.get(r.id)?.focus] as const,
        )
        .filter((e): e is readonly [string, string] => Boolean(e[1])),
    );

    const [profile] = await this.db
      .select({
        name: businessProfiles.companyName,
        industry: businessProfiles.industry,
        description: businessProfiles.description,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const fallback = suggestStyle(
      profile?.industry ?? null,
      profile?.description ?? null,
      profile?.name ?? null,
    );

    try {
      await this.content.assertBudget(organizationId);
      const raw = await this.ai.generateStructured<{
        theme: string;
        reason: string;
        pages: {
          pageId: string;
          order: string[];
          variants: { sectionId: string; layout: string }[];
          heroPhotoId?: string;
        }[];
      }>(
        organizationId,
        MARKETING_OPS.siteArt,
        artPrompt(profile ?? null, pages, photos),
        DIRECTION_SCHEMA,
        'You are the art director for a small business website. You choose the look and the arrangement, never the words.',
        'low',
      );
      const direction = cleanDirection(
        {
          ...raw,
          pages: (raw?.pages ?? []).map((p) => ({
            ...p,
            variants: Object.fromEntries(
              (p.variants ?? []).map((v) => [v.sectionId, v.layout]),
            ),
          })),
        },
        pages,
        photos,
        fallback,
      );
      return { ...direction, source: 'ai', focus };
    } catch (err) {
      this.logger.warn(
        `Art direction by rules for ${organizationId}: ${(err as Error).message}`,
      );
      return {
        ...ruleDirection(pages, photos, fallback),
        source: 'rules',
        focus,
      };
    }
  }

  /** Apply a proposal: the style now, sections as drafts (published with the rest). */
  async apply(organizationId: string, proposal: Partial<ArtProposal>) {
    const mine = await this.sites.getMine(organizationId);
    if (!mine) throw new BadRequestException('Create the website first');
    const pages: ArtPage[] = mine.pages.map((p) => ({
      pageId: p.id,
      title: p.title,
      slug: p.slug,
      sections: p.blocks.map(artSection),
    }));
    const photoRows = await this.db
      .select({ id: marketingMaterials.id, url: marketingMaterials.url })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.mediaType, 'image'),
        ),
      );
    const photos: ArtPhoto[] = photoRows.map((r) => ({
      id: r.id,
      name: '',
      tags: [],
      ratio: null,
    }));
    // Re-check everything: the proposal came back from the browser.
    const direction = cleanDirection(
      proposal,
      pages,
      photos,
      mine.site.theme as SiteTheme,
    );

    for (const page of mine.pages) {
      const plan = direction.pages.find((p) => p.pageId === page.id)!;
      const byId = new Map(page.blocks.map((b) => [b.id, b]));
      const blocks = plan.order.map((id) => {
        const block = { ...byId.get(id)! };
        const variant = plan.variants[id];
        if (variant && variant !== 'auto') block.variant = variant;
        else delete block.variant;
        if (block.type === 'hero' && plan.heroPhotoId)
          block.materialId = plan.heroPhotoId;
        return block;
      });
      await this.sites.updatePage(organizationId, page.id, { blocks });
    }

    // Focus points only for this business's own photos, in the expected form.
    const ownUrls = new Set(photoRows.map((r) => this.sites.mediaUrl(r.url)));
    const focus = Object.fromEntries(
      Object.entries(proposal.focus ?? {}).filter(
        ([url, pos]) =>
          ownUrls.has(url) && typeof pos === 'string' && FOCUS_RE.test(pos),
      ),
    );
    await this.db
      .update(sites)
      .set({
        brand: {
          ...mine.site.brand,
          photoFocus: { ...(mine.site.brand.photoFocus ?? {}), ...focus },
        },
        updatedAt: new Date(),
      })
      .where(eq(sites.id, mine.site.id));
    return this.sites.updateSite(organizationId, { theme: direction.theme });
  }

  /** Shape and subject position of each photo, a few at a time. Unreadable photos are skipped. */
  private async lookAt(photos: { id: string; url: string }[]) {
    const out = new Map<string, { ratio: number; focus: string | null }>();
    const queue = [...photos];
    const worker = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try {
          const bytes = await fetchImage(p.url);
          if (!bytes) continue;
          // Upright as browsers show it (EXIF rotation) and as a small PNG: sharp reports
          // attention points in different frames for JPEG, so probe a known one.
          const small = await sharp(bytes, { limitInputPixels: 40_000_000 })
            .rotate()
            .resize(320, 320, { fit: 'inside' })
            .png()
            .toBuffer();
          const { width = 0, height = 0 } = await sharp(small).metadata();
          if (!width || !height) continue;
          // A crop only happens when the shapes differ, so probe a tall crop (finds the
          // subject's left-right position) and a wide one (its up-down position).
          const probe = async (w: number, h: number) => {
            const scale = Math.max(w / width, h / height);
            const { info } = await sharp(small)
              .resize(w, h, {
                fit: 'cover',
                position: sharp.strategy.attention,
              })
              .toBuffer({ resolveWithObject: true });
            return { info, scaledW: width * scale, scaledH: height * scale };
          };
          const tall = await probe(80, 160);
          const wide = await probe(160, 80);
          out.set(p.id, {
            ratio: width / height,
            focus: focusPosition(
              tall.info.attentionX,
              wide.info.attentionY,
              tall.scaledW,
              wide.scaledH,
            ),
          });
        } catch (err) {
          this.logger.debug(
            `Photo not read (${p.id}): ${(err as Error).message}`,
          );
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return out;
  }
}

function artSection(b: SiteBlock) {
  const count = Array.isArray(b.items)
    ? b.items.length
    : Array.isArray(b.materialIds) && b.materialIds.length
      ? b.materialIds.length
      : Array.isArray(b.rows)
        ? b.rows.length
        : Number(b.limit) || 0;
  return {
    id: b.id,
    type: b.type,
    heading: typeof b.heading === 'string' ? b.heading : '',
    count,
    variant: typeof b.variant === 'string' ? b.variant : null,
    materialId: typeof b.materialId === 'string' ? b.materialId : null,
  };
}

function artPrompt(
  profile: {
    name: string | null;
    industry: string | null;
    description: string | null;
  } | null,
  pages: ArtPage[],
  photos: ArtPhoto[],
): string {
  const lines = [
    `Business: ${profile?.name ?? 'unknown'}. Industry: ${profile?.industry ?? 'unknown'}.`,
    profile?.description ? `About: ${profile.description.slice(0, 400)}` : '',
    '',
    'STYLES (pick one theme id):',
    ...SITE_THEMES.map((t) => `- ${t}: ${STYLE_NOTES[t]}`),
    '',
    'PAGES AND SECTIONS (id | type | heading | items):',
    ...pages.flatMap((p) => [
      `Page ${p.pageId} "${p.title}" (/${p.slug}):`,
      ...p.sections.map((s) => {
        const layouts = BLOCK_VARIANTS[s.type as keyof typeof BLOCK_VARIANTS];
        return `  - ${s.id} | ${s.type} | ${s.heading || '—'} | ${s.count}${layouts ? ` | layouts: ${layouts.join(', ')}` : ''}`;
      }),
    ]),
    '',
    'PHOTOS (id | name | tags | width/height):',
    ...(photos.length
      ? photos.map(
          (p) =>
            `- ${p.id} | ${p.name} | ${p.tags.join(', ') || '—'} | ${p.ratio ? p.ratio.toFixed(2) : '?'}`,
        )
      : ['- none']),
    '',
    'Choose: the theme that fits this business; for every page the order of ALL its section ids (banner first, call-to-action and contact last, the most convincing proof — products, projects, reviews — early); a layout for each section that has layouts (or "auto"); and for a page with a banner, the photo that best shows the business (prefer wide photos, width/height ≥ 1.2).',
    'Do not invent sections or photos. "reason" is one plain sentence to the owner about why this style.',
  ];
  return lines.filter((l) => l !== '').join('\n');
}
