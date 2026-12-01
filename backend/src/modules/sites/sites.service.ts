import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  META_WEB_CLICK_EVENT,
  type MetaWebClickEvent,
} from '../../shared/events/meta-capi.event.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  SiteBlogService,
  sitePublicCacheKey,
  type PostInput,
} from './site-blog.service.js';
import { blogRoute } from './site-blog.util.js';
import { SiteLocalService } from './site-local.service.js';
import { localRoute } from './site-local.util.js';
import {
  sitePages,
  sites,
  siteDailyStats,
  type SiteBlock,
  type SiteBrand,
  type SiteContact,
  type SitePageRow,
  type SiteRow,
  type SiteSeo,
} from '../../core/database/schema/sites.js';
import {
  products,
  productCategories,
} from '../../core/database/schema/products.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import {
  testimonials,
  caseStudies,
} from '../../core/database/schema/knowledge_sources.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { leads } from '../../core/database/schema/leads.js';
import { LeadsService } from '../leads/leads.service.js';
import { isSocialApprover } from '../social/social.util.js';
import {
  DATA_BLOCKS,
  SITE_THEMES,
  isValidHexColor,
  normalizeBlocks,
  normalizePageSlug,
  pagePath,
  safeHref,
  safeImageUrl,
  subdomainError,
  type BlockType,
} from './site-blocks.util.js';
import type {
  CreatePageDto,
  SiteLeadDto,
  UpdatePageDto,
  UpdateSiteDto,
} from './dto/site.dto.js';
import { firstImage, formatPrice } from './site-products.util.js';
import { siteForms } from '../../core/database/schema/site_forms.js';
import type { SitePageCampaign } from '../../core/database/schema/sites.js';
import {
  formIdsInBlocks,
  publicForm,
  type PublicSiteForm,
} from './site-forms.util.js';
import { indexNowKey } from './blog-publishing.util.js';
import {
  AI_ENGINES,
  aiEngineOf,
  llmsTxt,
  type AiEngine,
  type AiTraining,
} from './site-ai.util.js';
export { firstImage, formatPrice };

export interface SiteActor {
  userId: string | null;
  role: string;
}

/** What a public page render needs — one cached object per site. */
export interface PublicSitePayload {
  site: {
    name: string;
    subdomain: string;
    theme: string;
    brand: SiteBrand;
    contact: SiteContact;
    seo: SiteSeo;
    version: number;
    publishedAt: string | null;
    /** Tracked-link ref added to WhatsApp buttons, so site chats are attributed (G1). */
    refCode?: string | null;
    /** G11.6: the site's own domain once live (its main address), else null. */
    domain?: string | null;
    /** G11.6: the blog lives at this origin + /blog (company.com/blog), once live. */
    blogOrigin?: string | null;
  };
  nav: { title: string; path: string }[];
  pages: Record<
    string,
    { title: string; seo: SiteSeo; blocks: SiteBlock[]; updatedAt: string }
  >;
}

export interface CachedSite extends PublicSitePayload {
  /** Internal ids for stats/leads; stripped before anything is sent publicly. */
  _ids: { siteId: string; organizationId: string };
  /** Website forms placed on the live pages (public definition only). */
  forms?: Record<string, PublicSiteForm>;
  /** Live landing pages by path: page id and campaign defaults (internal). */
  _landing?: Record<string, { pageId: string; campaign: SitePageCampaign }>;
  /** Page ids by path (internal: submissions point at the page). */
  _pageIds?: Record<string, string>;
}

export const SITE_EVENT_KINDS = [
  'view',
  'whatsapp_click',
  'call_click',
  'form_submit',
  'download_click',
] as const;
export type SiteEventKind = (typeof SITE_EVENT_KINDS)[number];

const PUBLIC_CACHE_TTL = 600;
const MISSING_CACHE_TTL = 60;
const PREVIEW_TTL_MS = 2 * 60 * 60 * 1000;
const EVENT_RATE_PER_MIN = 120;
const LEAD_RATE_PER_10_MIN = 5;
const MAX_PAGES = 20;

const cacheKey = sitePublicCacheKey;
const statsKey = (day: string) => `site:stats:${day}`;

@Injectable()
export class SitesService {
  private readonly logger = new Logger(SitesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    @Optional() private readonly marketingLinks?: MarketingLinksService,
    @Optional() private readonly blog?: SiteBlogService,
    @Optional() private readonly local?: SiteLocalService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Never lets attribution break the public site. */
  private async siteRefCode(organizationId: string): Promise<string | null> {
    if (!this.marketingLinks) return null;
    try {
      return await this.marketingLinks.siteRefCode(organizationId);
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- dashboard reads

  async findSite(organizationId: string): Promise<SiteRow | null> {
    const [site] = await this.db
      .select()
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    return site ?? null;
  }

  private async requireSite(organizationId: string): Promise<SiteRow> {
    const site = await this.findSite(organizationId);
    if (!site) throw new NotFoundException('No website yet — create one first');
    return site;
  }

  async getMine(organizationId: string) {
    const site = await this.findSite(organizationId);
    if (!site) return null;
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(eq(sitePages.siteId, site.id))
      .orderBy(asc(sitePages.sortOrder), asc(sitePages.createdAt));
    const hasUnpublishedChanges =
      pages.some(
        (p) => !p.hidden && (!p.publishedAt || p.updatedAt > p.publishedAt),
      ) ||
      (site.publishedAt !== null && site.updatedAt > site.publishedAt);
    return { site, pages, hasUnpublishedChanges };
  }

  async isSubdomainAvailable(subdomain: string, organizationId?: string) {
    const error = subdomainError(subdomain);
    if (error) return { available: false, reason: error };
    const [taken] = await this.db
      .select({ organizationId: sites.organizationId })
      .from(sites)
      .where(eq(sites.subdomain, subdomain));
    if (taken && taken.organizationId !== organizationId) {
      return { available: false, reason: 'Already taken' };
    }
    return { available: true, reason: null };
  }

  // ---------------------------------------------------------------- dashboard writes

  async updateSite(organizationId: string, dto: UpdateSiteDto) {
    const site = await this.requireSite(organizationId);
    const patch: Partial<typeof sites.$inferInsert> = { updatedAt: new Date() };
    let oldSubdomain: string | null = null;

    if (dto.subdomain !== undefined && dto.subdomain !== site.subdomain) {
      const sub = dto.subdomain.trim().toLowerCase();
      const check = await this.isSubdomainAvailable(sub, organizationId);
      if (!check.available) throw new BadRequestException(check.reason);
      patch.subdomain = sub;
      oldSubdomain = site.subdomain;
    }
    if (dto.theme !== undefined) {
      if (!SITE_THEMES.includes(dto.theme as (typeof SITE_THEMES)[number])) {
        throw new BadRequestException('Unknown theme');
      }
      patch.theme = dto.theme;
    }
    if (dto.brand) {
      const brand: SiteBrand = { ...site.brand };
      for (const key of ['primaryColor', 'accentColor'] as const) {
        if (dto.brand[key] === undefined) continue;
        if (dto.brand[key] && !isValidHexColor(dto.brand[key])) {
          throw new BadRequestException(`${key} must be a colour like #1f6feb`);
        }
        brand[key] = dto.brand[key] || undefined;
      }
      if (dto.brand.logoUrl !== undefined)
        brand.logoUrl = safeImageUrl(dto.brand.logoUrl) || undefined;
      patch.brand = brand;
    }
    if (dto.contact) {
      const c = dto.contact;
      patch.contact = {
        ...site.contact,
        ...(c.whatsapp !== undefined ? { whatsapp: digits(c.whatsapp) } : {}),
        ...(c.phone !== undefined
          ? { phone: c.phone.trim().slice(0, 30) }
          : {}),
        ...(c.email !== undefined
          ? { email: c.email.trim().slice(0, 200) }
          : {}),
        ...(c.address !== undefined
          ? { address: c.address.trim().slice(0, 400) }
          : {}),
        ...(c.mapUrl !== undefined ? { mapUrl: safeHref(c.mapUrl) } : {}),
        ...(c.hours !== undefined
          ? { hours: c.hours.trim().slice(0, 300) }
          : {}),
      };
    }
    if (dto.seo) patch.seo = cleanSeo({ ...site.seo, ...definedOnly(dto.seo) });

    await this.db.update(sites).set(patch).where(eq(sites.id, site.id));
    if (oldSubdomain) await this.invalidate(oldSubdomain);
    if (site.status === 'published')
      await this.invalidate(patch.subdomain ?? site.subdomain);
    return this.getMine(organizationId);
  }

  async createPage(organizationId: string, dto: CreatePageDto) {
    const site = await this.requireSite(organizationId);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(sitePages)
      // Landing pages have their own limit (site-landing.service.ts).
      .where(and(eq(sitePages.siteId, site.id), ne(sitePages.kind, 'landing')));
    if (n >= MAX_PAGES)
      throw new BadRequestException(`A site can have up to ${MAX_PAGES} pages`);
    const slug = normalizePageSlug(dto.slug ?? dto.title);
    if (!slug) throw new BadRequestException('Give the page a name');
    await this.assertSlugFree(site.id, slug);
    await this.db.insert(sitePages).values({
      siteId: site.id,
      organizationId,
      slug,
      title: dto.title.trim().slice(0, 200),
      kind: 'custom',
      blocks: normalizeBlocks(
        dto.blocks ?? [{ type: 'text', heading: dto.title, body: '' }],
      ),
      sortOrder: n,
    });
    return this.getMine(organizationId);
  }

  async updatePage(organizationId: string, pageId: string, dto: UpdatePageDto) {
    const site = await this.requireSite(organizationId);
    const page = await this.findPage(site.id, pageId);
    const patch: Partial<typeof sitePages.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (dto.title !== undefined)
      patch.title = dto.title.trim().slice(0, 200) || page.title;
    if (dto.slug !== undefined && page.slug !== '') {
      const slug = normalizePageSlug(dto.slug);
      if (!slug)
        throw new BadRequestException(
          'The home page is the only page without an address',
        );
      if (slug !== page.slug) await this.assertSlugFree(site.id, slug);
      patch.slug = slug;
    }
    if (dto.blocks !== undefined) patch.blocks = normalizeBlocks(dto.blocks);
    if (dto.seo !== undefined) patch.seo = cleanSeo(dto.seo);
    if (dto.showInNav !== undefined) patch.showInNav = dto.showInNav;
    if (dto.hidden !== undefined && page.slug !== '') patch.hidden = dto.hidden;
    if (dto.sortOrder !== undefined) patch.sortOrder = dto.sortOrder;
    await this.db.update(sitePages).set(patch).where(eq(sitePages.id, page.id));
    return this.getMine(organizationId);
  }

  async deletePage(organizationId: string, pageId: string) {
    const site = await this.requireSite(organizationId);
    const page = await this.findPage(site.id, pageId);
    if (page.slug === '')
      throw new BadRequestException("The home page can't be deleted");
    await this.db.delete(sitePages).where(eq(sitePages.id, page.id));
    if (site.status === 'published') await this.invalidate(site.subdomain);
    return this.getMine(organizationId);
  }

  private async findPage(siteId: string, pageId: string): Promise<SitePageRow> {
    const [page] = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.siteId, siteId), eq(sitePages.id, pageId)));
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }

  private async assertSlugFree(siteId: string, slug: string) {
    const [clash] = await this.db
      .select({ id: sitePages.id })
      .from(sitePages)
      .where(and(eq(sitePages.siteId, siteId), eq(sitePages.slug, slug)));
    if (clash)
      throw new ConflictException(`There's already a page at /${slug}`);
  }

  // ---------------------------------------------------------------- publish

  /** Snapshot every visible page (resolving CRM data) and make the site live. */
  async publish(organizationId: string, actor: SiteActor) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can publish the website',
      );
    }
    const site = await this.requireSite(organizationId);
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(eq(sitePages.siteId, site.id));
    const home = pages.find((p) => p.slug === '');
    if (!home || !home.blocks.length)
      throw new BadRequestException('The home page is empty');
    if (!site.contact.whatsapp && !site.contact.phone && !site.contact.email) {
      throw new BadRequestException(
        'Add a WhatsApp number, phone or email so visitors can reach you',
      );
    }

    const now = new Date();
    for (const page of pages) {
      if (page.hidden) {
        await this.db
          .update(sitePages)
          .set({ publishedBlocks: null, publishedAt: now, updatedAt: now })
          .where(eq(sitePages.id, page.id));
        continue;
      }
      const resolved = await this.resolveBlocks(organizationId, page.blocks);
      await this.db
        .update(sitePages)
        .set({ publishedBlocks: resolved, publishedAt: now, updatedAt: now })
        .where(eq(sitePages.id, page.id));
    }
    await this.db
      .update(sites)
      .set({
        status: 'published',
        version: sql`${sites.version} + 1`,
        publishedAt: now,
        updatedAt: now,
      })
      .where(eq(sites.id, site.id));
    await this.invalidate(site.subdomain);
    return this.getMine(organizationId);
  }

  async unpublish(organizationId: string, actor: SiteActor) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can take the website offline',
      );
    }
    const site = await this.requireSite(organizationId);
    await this.db
      .update(sites)
      .set({ status: 'draft', updatedAt: new Date() })
      .where(eq(sites.id, site.id));
    await this.invalidate(site.subdomain);
    return this.getMine(organizationId);
  }

  /**
   * Fill data blocks from the CRM: products, gallery photos, testimonials, projects, and the
   * hero photo. The block's own settings (source, ids, limit) are kept so the snapshot can be
   * refreshed later without touching the draft.
   */
  /** Photos the owner picked per item (G3.3), as URLs; a missing photo is just left out. */
  private async withItemPhotos(
    organizationId: string,
    block: SiteBlock,
  ): Promise<SiteBlock> {
    const list = Array.isArray(block.items)
      ? (block.items as Record<string, unknown>[])
      : [];
    const idsOf = (item: Record<string, unknown>): string[] =>
      Array.isArray(item.materialIds)
        ? (item.materialIds as string[])
        : typeof item.materialId === 'string'
          ? [item.materialId]
          : [];
    const ids = [...new Set(list.flatMap(idsOf))];
    const rows = ids.length
      ? await this.db
          .select({ id: marketingMaterials.id, url: marketingMaterials.url })
          .from(marketingMaterials)
          .where(
            and(
              eq(marketingMaterials.organizationId, organizationId),
              inArray(marketingMaterials.id, ids),
              eq(marketingMaterials.mediaType, 'image'),
            ),
          )
      : [];
    const url = new Map(rows.map((r) => [r.id, this.mediaUrl(r.url)]));
    return {
      ...block,
      items: list.map((item) => {
        const images = idsOf(item)
          .map((id) => url.get(id))
          .filter((u): u is string => Boolean(u));
        return block.type === 'portfolio'
          ? { ...item, images }
          : { ...item, imageUrl: images[0] ?? null };
      }),
    };
  }

  async resolveBlocks(
    organizationId: string,
    blocks: SiteBlock[],
  ): Promise<SiteBlock[]> {
    const out: SiteBlock[] = [];
    for (const block of blocks) {
      const type = block.type as BlockType;
      if (type === 'hero' && typeof block.materialId === 'string') {
        const [m] = await this.db
          .select({ url: marketingMaterials.url })
          .from(marketingMaterials)
          .where(
            and(
              eq(marketingMaterials.organizationId, organizationId),
              eq(marketingMaterials.id, block.materialId),
            ),
          );
        out.push({
          ...block,
          imageUrl: m ? this.mediaUrl(m.url) : block.imageUrl,
        });
        continue;
      }
      if (type === 'applications' || type === 'portfolio' || type === 'story') {
        out.push(await this.withItemPhotos(organizationId, block));
        continue;
      }
      if (!DATA_BLOCKS.has(type)) {
        out.push(block);
        continue;
      }
      const limit = Number(block.limit) || 8;
      if (type === 'products') {
        out.push({
          ...block,
          items: await this.productItems(organizationId, block, limit),
        });
      } else if (type === 'gallery') {
        const ids = Array.isArray(block.materialIds)
          ? (block.materialIds as string[])
          : [];
        const rows = await this.db
          .select({
            id: marketingMaterials.id,
            name: marketingMaterials.name,
            url: marketingMaterials.url,
            mediaType: marketingMaterials.mediaType,
          })
          .from(marketingMaterials)
          .where(
            and(
              eq(marketingMaterials.organizationId, organizationId),
              // Photos picked for this gallery show as picked, like a hero photo; "active"
              // decides what the sales AI may send. Without picks: the latest active ones.
              ids.length
                ? inArray(marketingMaterials.id, ids)
                : eq(marketingMaterials.isActive, true),
            ),
          )
          .orderBy(desc(marketingMaterials.createdAt))
          .limit(ids.length || limit);
        const ordered = ids.length
          ? ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean)
          : rows;
        out.push({
          ...block,
          images: (ordered as typeof rows).map((r) => ({
            url: this.mediaUrl(r.url),
            caption: r.name,
            mediaType: r.mediaType,
          })),
        });
      } else if (type === 'testimonials') {
        const rows = await this.db
          .select({ title: testimonials.title, content: testimonials.content })
          .from(testimonials)
          .where(
            and(
              eq(testimonials.organizationId, organizationId),
              eq(testimonials.approved, true),
            ),
          )
          .orderBy(desc(testimonials.createdAt))
          .limit(limit);
        out.push({ ...block, items: rows });
      } else if (type === 'projects') {
        const rows = await this.db
          .select({ title: caseStudies.title, summary: caseStudies.summary })
          .from(caseStudies)
          .where(
            and(
              eq(caseStudies.organizationId, organizationId),
              eq(caseStudies.approved, true),
            ),
          )
          .orderBy(desc(caseStudies.createdAt))
          .limit(limit);
        out.push({ ...block, items: rows });
      }
    }
    // Data blocks with nothing to show are left out of the public page.
    return out.filter((b) => {
      if (
        b.type === 'products' ||
        b.type === 'testimonials' ||
        b.type === 'projects'
      ) {
        return Array.isArray(b.items) && b.items.length > 0;
      }
      if (b.type === 'gallery')
        return Array.isArray(b.images) && b.images.length > 0;
      return true;
    });
  }

  private async productItems(
    organizationId: string,
    block: SiteBlock,
    limit: number,
  ) {
    const ids = Array.isArray(block.productIds)
      ? (block.productIds as string[])
      : [];
    const conditions = [
      eq(products.organizationId, organizationId),
      eq(products.isActive, true),
      isNull(products.deletedAt),
    ];
    if (block.source === 'pick' && ids.length)
      conditions.push(inArray(products.id, ids));
    if (block.source === 'category' && typeof block.categoryId === 'string') {
      conditions.push(eq(products.categoryId, block.categoryId));
    }
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        pricingType: products.pricingType,
        images: products.images,
        category: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(and(...conditions))
      // "Featured": products with photos first, newest first — uses the org index, LIMIT keeps it small.
      .orderBy(
        desc(sql`jsonb_array_length(${products.images}) > 0`),
        desc(products.updatedAt),
      )
      .limit(block.source === 'pick' && ids.length ? ids.length : limit);
    const ordered =
      block.source === 'pick' && ids.length
        ? ids
            .map((id) => rows.find((r) => r.id === id))
            .filter((r): r is (typeof rows)[number] => Boolean(r))
        : rows;
    return ordered.map((p) => {
      const image = firstImage(p.images);
      const price = Number(p.basePrice);
      return {
        id: p.id,
        name: p.name,
        description: (p.description || '').slice(0, 300),
        category: p.category,
        price:
          block.showPrices !== false && price > 0
            ? formatPrice(price, p.currency, p.unit, p.pricingType)
            : null,
        imageUrl: image ? this.mediaUrl(image) : null,
      };
    });
  }

  /** Stored keys become public URLs; absolute URLs pass through. */
  /** Public URL of a stored file (CDN or local), as the site serves it. */
  mediaUrl(value: string): string {
    return /^https?:\/\//i.test(value)
      ? value
      : this.storage.getPublicUrl(value);
  }

  /**
   * Nightly: refresh the data in every published site's snapshot (prices, new photos and
   * reviews) from the published block settings — never from unpublished drafts.
   */
  async refreshPublishedSnapshots(batchSize = 50): Promise<number> {
    let refreshed = 0;
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const batch = await this.db
        .select({
          id: sites.id,
          organizationId: sites.organizationId,
          subdomain: sites.subdomain,
        })
        .from(sites)
        .where(and(eq(sites.status, 'published'), sql`${sites.id} > ${after}`))
        .orderBy(asc(sites.id))
        .limit(batchSize);
      if (!batch.length) break;
      for (const site of batch) {
        try {
          const pages = await this.db
            .select({
              id: sitePages.id,
              publishedBlocks: sitePages.publishedBlocks,
            })
            .from(sitePages)
            .where(
              and(eq(sitePages.siteId, site.id), eq(sitePages.hidden, false)),
            );
          for (const page of pages) {
            if (
              !page.publishedBlocks?.some(
                (b) =>
                  DATA_BLOCKS.has(b.type as BlockType) || b.type === 'hero',
              )
            ) {
              continue;
            }
            const resolved = await this.resolveBlocks(
              site.organizationId,
              page.publishedBlocks,
            );
            await this.db
              .update(sitePages)
              .set({ publishedBlocks: resolved })
              .where(eq(sitePages.id, page.id));
          }
          await this.invalidate(site.subdomain);
          refreshed += 1;
        } catch (err) {
          this.logger.warn(
            `Snapshot refresh failed for site ${site.id}: ${(err as Error).message}`,
          );
        }
      }
      after = batch[batch.length - 1].id;
    }
    return refreshed;
  }

  // ---------------------------------------------------------------- public

  private async invalidate(subdomain: string) {
    try {
      await this.redis.getClient().del(cacheKey(subdomain));
    } catch (err) {
      this.logger.warn(
        `Site cache invalidation failed for ${subdomain}: ${(err as Error).message}`,
      );
    }
  }

  /** The whole published site in one object, cached in Redis — a page view costs one GET. */
  private async loadPublic(subdomain: string): Promise<CachedSite | null> {
    const key = cacheKey(subdomain);
    try {
      const cached = await this.redis.get(key);
      if (cached === 'null') return null;
      if (cached) return JSON.parse(cached) as CachedSite;
    } catch (err) {
      this.logger.warn(`Site cache read failed: ${(err as Error).message}`);
    }

    const [site] = await this.db
      .select()
      .from(sites)
      .where(
        and(eq(sites.subdomain, subdomain), eq(sites.status, 'published')),
      );
    if (!site) {
      await this.redis
        .set(key, 'null', MISSING_CACHE_TTL)
        .catch(() => undefined);
      return null;
    }
    const [profile] = await this.db
      .select({ companyName: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, site.organizationId));
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.siteId, site.id), eq(sitePages.hidden, false)))
      .orderBy(asc(sitePages.sortOrder), asc(sitePages.createdAt));

    const payload: CachedSite = {
      site: {
        name: profile?.companyName || site.subdomain,
        subdomain: site.subdomain,
        theme: site.theme,
        brand: site.brand,
        contact: site.contact,
        seo: site.seo,
        version: site.version,
        publishedAt: site.publishedAt?.toISOString() ?? null,
        refCode: await this.siteRefCode(site.organizationId),
        domain:
          site.domainState?.status === 'live' &&
          site.domainState.mode !== 'path'
            ? site.customDomain
            : null,
        blogOrigin:
          site.domainState?.status === 'live' &&
          site.domainState.mode === 'path'
            ? `https://${site.customDomain}`
            : null,
      },
      nav: [
        ...pages
          .filter((p) => p.showInNav && p.publishedBlocks)
          .map((p) => ({ title: p.title, path: pagePath(p.slug) })),
        // The blog shows in the menu once it has a live post (G9.1).
        ...((await this.blog?.hasLive(site.organizationId)) &&
        !pages.some((p) => pagePath(p.slug) === '/blog')
          ? [{ title: 'Blog', path: '/blog' }]
          : []),
        // Local pages (G9.5) get one menu entry for all the cities.
        ...((await this.local?.hasLive(site.organizationId)) &&
        !pages.some((p) => pagePath(p.slug) === '/in')
          ? [{ title: 'Areas we serve', path: '/in' }]
          : []),
      ],
      pages: Object.fromEntries(
        pages
          .filter((p) => p.publishedBlocks)
          .map((p) => [
            pagePath(p.slug),
            {
              title: p.title,
              seo: p.seo,
              blocks: p.publishedBlocks as SiteBlock[],
              updatedAt: (p.publishedAt ?? p.updatedAt).toISOString(),
            },
          ]),
      ),
      _ids: { siteId: site.id, organizationId: site.organizationId },
      _landing: Object.fromEntries(
        pages
          .filter((p) => p.publishedBlocks && p.kind === 'landing')
          .map((p) => [
            pagePath(p.slug),
            { pageId: p.id, campaign: p.campaign ?? {} },
          ]),
      ),
      _pageIds: Object.fromEntries(
        pages
          .filter((p) => p.publishedBlocks)
          .map((p) => [pagePath(p.slug), p.id]),
      ),
      forms: await this.liveForms(
        site.id,
        pages.flatMap((p) => formIdsInBlocks(p.publishedBlocks)),
      ),
    };
    await this.redis
      .set(key, JSON.stringify(payload), PUBLIC_CACHE_TTL)
      .catch(() => undefined);
    return payload;
  }

  /** Active forms (public definition) among these ids, for the cached site. */
  private async liveForms(
    siteId: string,
    ids: string[],
  ): Promise<Record<string, PublicSiteForm>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return {};
    const rows = await this.db
      .select()
      .from(siteForms)
      .where(
        and(
          eq(siteForms.siteId, siteId),
          inArray(siteForms.id, unique),
          eq(siteForms.status, 'active'),
        ),
      );
    return Object.fromEntries(rows.map((f) => [f.id, publicForm(f)]));
  }

  /** The cached published site (internal ids included) — for the forms service. */
  async publicPayload(subdomain: string): Promise<CachedSite | null> {
    return this.loadPublic(subdomain.toLowerCase());
  }

  /** Drop the public cache (a form or a landing page changed). */
  async invalidateSite(organizationId: string) {
    const site = await this.findSite(organizationId);
    if (site) await this.invalidate(site.subdomain);
  }

  /**
   * G11.5: the business's website address a blog post's page sends readers to, or null.
   * Checked before the page, so its address stays a redirect, not a page.
   */
  async publicRedirect(subdomain: string, path: string) {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload || !this.blog) return null;
    const route = blogRoute(normalizePath(path));
    if (route?.kind !== 'post' || payload.pages[normalizePath(path)])
      return null;
    return this.blog.postRedirect(payload._ids.organizationId, route.slug);
  }

  async publicPage(subdomain: string, path: string) {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) throw new NotFoundException('Site not found');
    // The blog (G9.1) is built from posts, not stored pages; a page of its own wins.
    const route = blogRoute(normalizePath(path));
    if (route && this.blog && !payload.pages[normalizePath(path)]) {
      const page = await this.blog.publicPage(
        payload._ids.organizationId,
        route,
        payload.site.name,
      );
      if (!page) throw new NotFoundException('Page not found');
      return {
        site: payload.site,
        nav: payload.nav,
        page,
        path: normalizePath(path),
      };
    }
    // Local pages (G9.5): /in and /in/<city>[/<product>], built from their own table.
    const local = localRoute(normalizePath(path));
    if (local && this.local && !payload.pages[normalizePath(path)]) {
      const page = await this.local.publicPage(
        payload._ids.organizationId,
        local,
        payload.site.name,
      );
      if (!page) throw new NotFoundException('Page not found');
      return {
        site: payload.site,
        nav: payload.nav,
        page,
        path: normalizePath(path),
      };
    }
    const page = payload.pages[normalizePath(path)];
    if (!page) throw new NotFoundException('Page not found');
    return {
      site: payload.site,
      nav: payload.nav,
      page,
      path: normalizePath(path),
      forms: pickForms(payload.forms, page.blocks),
      landing: Boolean(payload._landing?.[normalizePath(path)]),
    };
  }

  /**
   * Paths and dates for sitemap.xml. G11.6: when the blog lives at company.com/blog, its posts
   * are left out here (a sitemap lists one host) and listed by the blog's own sitemap instead.
   */
  async publicSitemap(subdomain: string, part: 'site' | 'blog' = 'site') {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) throw new NotFoundException('Site not found');
    const all = await this.sitemapEntries(payload);
    const isBlog = (p: string) => p === '/blog' || p.startsWith('/blog/');
    if (part === 'blog') return all.filter((e) => isBlog(e.path));
    return payload.site.blogOrigin ? all.filter((e) => !isBlog(e.path)) : all;
  }

  private async sitemapEntries(payload: CachedSite) {
    return [
      ...Object.entries(payload.pages).map(([path, p]) => ({
        path,
        updatedAt: p.updatedAt,
      })),
      ...((await this.blog?.sitemap(payload._ids.organizationId)) ?? []).filter(
        (e) => !payload.pages[e.path],
      ),
      ...(
        (await this.local?.sitemap(payload._ids.organizationId)) ?? []
      ).filter((e) => !payload.pages[e.path]),
    ];
  }

  /** G11.4: the blog's newest posts for its RSS/JSON feed. */
  async publicBlogFeed(subdomain: string) {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) throw new NotFoundException('Site not found');
    return {
      siteName: payload.site.name,
      items: (await this.blog?.feed(payload._ids.organizationId)) ?? [],
    };
  }

  /** G11.4: the site's IndexNow key (served as /indexnow.txt on the site). */
  async publicIndexNowKey(subdomain: string) {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) throw new NotFoundException('Site not found');
    return { key: indexNowKey(payload._ids.siteId) };
  }

  /** The site's public address (its own domain once live, else its Leadhood address). */
  private publicOrigin(site: PublicSitePayload['site']): string {
    if (site.domain) return `https://${site.domain}`;
    const root = (process.env.SITES_ROOT_DOMAIN || '').trim();
    if (root) return `https://${site.subdomain}.${root}`;
    const app = (process.env.FRONTEND_URL || 'https://ventaiq.si').replace(
      /\/+$/,
      '',
    );
    return `${app}/site/${site.subdomain}`;
  }

  /**
   * G12.1: what AI engines read: the owner's choice on AI training (robots.txt) and the site's
   * llms.txt — the business in a line, its key facts, pages, products and articles.
   */
  async publicAi(
    subdomain: string,
  ): Promise<{ aiTraining: AiTraining; llms: string }> {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) throw new NotFoundException('Site not found');
    const { site } = payload;
    const org = payload._ids.organizationId;
    const origin = this.publicOrigin(site);
    const [profile] = await this.db
      .select({
        description: businessProfiles.description,
        industry: businessProfiles.industry,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, org));
    const products = new Map<
      string,
      { name: string; price: string | null; description: string | null }
    >();
    for (const page of Object.values(payload.pages))
      for (const block of page.blocks)
        if (block.type === 'products' && Array.isArray(block.items))
          for (const item of block.items as {
            name?: string;
            price?: string | null;
            description?: string | null;
          }[])
            if (item.name && products.size < 40 && !products.has(item.name))
              products.set(item.name, {
                name: item.name,
                price: item.price ?? null,
                description: item.description ?? null,
              });
    const blogBase = site.blogOrigin ?? origin;
    const posts = ((await this.blog?.feed(org, 50)) ?? []).map((p) => ({
      title: p.title,
      // A post whose page sends readers to the business's website is listed there.
      url: /^https?:\/\//.test(p.path) ? p.path : `${blogBase}${p.path}`,
      excerpt: p.excerpt,
    }));
    const pages = Object.entries(payload.pages)
      .filter(([, p]) => !p.seo.noindex)
      .map(([path, p]) => ({
        title: p.title,
        url: `${origin}${path === '/' ? '/' : path}`,
        description: p.seo.description ?? null,
      }));
    const c = site.contact;
    return {
      aiTraining: site.seo.aiTraining === 'block' ? 'block' : 'allow',
      llms: llmsTxt({
        name: site.name,
        summary: site.seo.description || profile?.description || null,
        origin,
        facts: [
          { label: 'Business', value: profile?.industry ?? '' },
          { label: 'Address', value: c.address ?? '' },
          { label: 'Opening hours', value: c.hours ?? '' },
          {
            label: 'Phone',
            value: c.phone ? `+${c.phone.replace(/^\+/, '')}` : '',
          },
          {
            label: 'WhatsApp',
            value: c.whatsapp ? `https://wa.me/${c.whatsapp}` : '',
          },
          { label: 'Email', value: c.email ?? '' },
          { label: 'Website', value: origin },
        ],
        pages,
        products: [...products.values()],
        posts,
        areas: (await this.local?.hasLive(org))
          ? [{ title: 'Areas we serve', url: `${origin}/in` }]
          : [],
      }),
    };
  }

  /**
   * G12: the business's AI-search setup for MCP and the app: the AI training choice, the
   * llms.txt address and text, and the visits AI answers sent in the last 30 days.
   */
  async aiSearch(organizationId: string) {
    const site = await this.requireSite(organizationId);
    const stats = await this.stats(organizationId, 30);
    const published = site.status === 'published';
    const ai = published ? await this.publicAi(site.subdomain) : null;
    const origin = published
      ? this.publicOrigin((await this.loadPublic(site.subdomain))!.site)
      : null;
    return {
      published,
      aiTraining: site.seo.aiTraining === 'block' ? 'block' : 'allow',
      robotsUrl: origin ? `${origin}/robots.txt` : null,
      llmsUrl: origin ? `${origin}/llms.txt` : null,
      llms: ai?.llms ?? null,
      aiVisits: stats.ai,
    };
  }

  /** G12.1: the owner's AI training choice (search bots are always let in). */
  async setAiTraining(organizationId: string, value: AiTraining) {
    await this.updateSite(organizationId, { seo: { aiTraining: value } });
    return this.aiSearch(organizationId);
  }

  // ---------------------------------------------------------------- preview

  private previewSecret(): string {
    return `${this.config.get<string>('JWT_SECRET') || 'dev'}:site-preview`;
  }

  async previewToken(organizationId: string) {
    const site = await this.requireSite(organizationId);
    const exp = Date.now() + PREVIEW_TTL_MS;
    const body = `${site.id}.${exp}`;
    const sig = createHmac('sha256', this.previewSecret())
      .update(body)
      .digest('base64url');
    return {
      token: `${body}.${sig}`,
      subdomain: site.subdomain,
      expiresAt: new Date(exp).toISOString(),
    };
  }

  private verifyPreview(token: string): string | null {
    const [siteId, exp, sig] = (token || '').split('.');
    if (!siteId || !exp || !sig || Number(exp) < Date.now()) return null;
    const expected = createHmac('sha256', this.previewSecret())
      .update(`${siteId}.${exp}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b) ? siteId : null;
  }

  /** Draft pages rendered live (not cached, not indexed) for the dashboard preview. */
  async previewPage(subdomain: string, path: string, token: string) {
    const siteId = this.verifyPreview(token);
    if (!siteId)
      throw new ForbiddenException(
        'Preview link expired — open it again from the dashboard',
      );
    const [site] = await this.db
      .select()
      .from(sites)
      .where(eq(sites.id, siteId));
    if (!site || site.subdomain !== subdomain.toLowerCase())
      throw new NotFoundException('Site not found');
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.siteId, site.id), eq(sitePages.hidden, false)))
      .orderBy(asc(sitePages.sortOrder), asc(sitePages.createdAt));
    const target = normalizePath(path);
    // A draft landing page (still hidden) can be previewed too.
    const page =
      pages.find((p) => pagePath(p.slug) === target) ??
      (
        await this.db
          .select()
          .from(sitePages)
          .where(
            and(eq(sitePages.siteId, site.id), eq(sitePages.kind, 'landing')),
          )
      ).find((p) => pagePath(p.slug) === target);
    if (!page) throw new NotFoundException('Page not found');
    return this.draftPayload(site, pages, page, page.blocks);
  }

  /**
   * A draft page for the visual editor (G3.4): the given sections (cleaned like any save) or
   * the saved draft, with products, reviews and photos resolved. Nothing is saved.
   */
  async editorPage(organizationId: string, pageId: string, blocks?: unknown) {
    const site = await this.requireSite(organizationId);
    const page = await this.findPage(site.id, pageId);
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.siteId, site.id), eq(sitePages.hidden, false)))
      .orderBy(asc(sitePages.sortOrder), asc(sitePages.createdAt));
    return this.draftPayload(
      site,
      pages,
      page,
      blocks === undefined ? page.blocks : normalizeBlocks(blocks),
    );
  }

  /**
   * G10.5: a blog post as it will look on the site (the saved post plus the editor's unsaved
   * changes), with the site's name, theme, menu and footer. Nothing is saved; never indexed.
   */
  async previewBlogPost(
    organizationId: string,
    postId: string,
    input: PostInput = {},
  ) {
    if (!this.blog) throw new NotFoundException('Blog not available');
    const site = await this.requireSite(organizationId);
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.siteId, site.id), eq(sitePages.hidden, false)))
      .orderBy(asc(sitePages.sortOrder), asc(sitePages.createdAt));
    const [profile] = await this.db
      .select({ companyName: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const name = profile?.companyName || site.subdomain;
    const { path, page } = await this.blog.previewArticle(
      organizationId,
      postId,
      input,
      name,
    );
    return {
      site: {
        name,
        subdomain: site.subdomain,
        theme: site.theme,
        brand: site.brand,
        contact: site.contact,
        seo: site.seo,
        version: site.version,
        publishedAt: site.publishedAt?.toISOString() ?? null,
      },
      nav: [
        ...pages
          .filter((p) => p.showInNav)
          .map((p) => ({ title: p.title, path: pagePath(p.slug) })),
        ...(pages.some((p) => pagePath(p.slug) === '/blog')
          ? []
          : [{ title: 'Blog', path: '/blog' }]),
      ],
      page: { ...page, seo: { ...page.seo, noindex: true, nofollow: true } },
      path,
      preview: true,
    };
  }

  /** G10.5: a shared preview link (no login), while it is valid. */
  async sharedBlogPreview(token: string) {
    const found = await this.blog?.resolvePreviewToken(token);
    if (!found)
      throw new NotFoundException(
        'This preview link has expired or was stopped. Ask for a new one.',
      );
    return this.previewBlogPost(found.organizationId, found.id);
  }

  private async draftPayload(
    site: SiteRow,
    pages: SitePageRow[],
    page: SitePageRow,
    blocks: SiteBlock[],
  ) {
    const [profile] = await this.db
      .select({ companyName: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, site.organizationId));
    return {
      site: {
        name: profile?.companyName || site.subdomain,
        subdomain: site.subdomain,
        theme: site.theme,
        brand: site.brand,
        contact: site.contact,
        seo: site.seo,
        version: site.version,
        publishedAt: site.publishedAt?.toISOString() ?? null,
      },
      nav: pages
        .filter((p) => p.showInNav)
        .map((p) => ({ title: p.title, path: pagePath(p.slug) })),
      page: {
        title: page.title,
        seo: page.seo,
        blocks: await this.resolveBlocks(site.organizationId, blocks),
        updatedAt: page.updatedAt.toISOString(),
      },
      path: pagePath(page.slug),
      preview: true,
      forms: await this.liveForms(site.id, formIdsInBlocks(blocks)),
      landing: page.kind === 'landing',
    };
  }

  // ---------------------------------------------------------------- events & leads

  private async rateLimited(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<boolean> {
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, windowSeconds);
      return n > limit;
    } catch {
      return false; // never block visitors because Redis hiccuped
    }
  }

  /** Count a visit/click: one Redis HINCRBY; flushed to site_daily_stats every few minutes. */
  async recordEvent(
    subdomain: string,
    path: string,
    kind: SiteEventKind,
    ip: string,
    /** G12.3: where the visit came from, to count visits sent by AI answers. */
    source: { ref?: string; utm?: string } = {},
  ) {
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) return { ok: false };
    if (
      await this.rateLimited(
        `site:rl:ev:${payload._ids.siteId}:${ip}`,
        EVENT_RATE_PER_MIN,
        60,
      )
    ) {
      return { ok: true };
    }
    const target = normalizePath(path);
    if (!(await this.countable(payload, target))) return { ok: false };
    const day = new Date().toISOString().slice(0, 10);
    const field = (k: string) =>
      [payload._ids.siteId, payload._ids.organizationId, target, k].join('|');
    // G12.3: a visit an AI answer sent (ChatGPT, Perplexity, Gemini…): its view, and any
    // WhatsApp / call / form contact during that visit, are also counted per engine.
    const engine = aiEngineOf(source.ref, source.utm);
    try {
      const client = this.redis.getClient();
      await client.hincrby(statsKey(day), field(kind), 1);
      // A download (price list, catalogue) is not a contact, so it is not counted as one.
      if (engine && kind !== 'download_click')
        await client.hincrby(
          statsKey(day),
          field(kind === 'view' ? `ai:${engine}` : `ai_lead:${engine}`),
          1,
        );
      await client.expire(statsKey(day), 3 * 86_400);
    } catch (err) {
      this.logger.warn(`Site stat not recorded: ${(err as Error).message}`);
    }
    return { ok: true };
  }

  /**
   * Pages whose visits are counted: the site's own pages, and (G12.3) the blog and city pages,
   * which are built from posts and so are not in the page list. A post or city page must exist,
   * so made-up addresses add no rows.
   */
  private async countable(payload: CachedSite, target: string) {
    if (payload.pages[target]) return true;
    const org = payload._ids.organizationId;
    const blog = blogRoute(target);
    if (blog?.kind === 'list') return true;
    if (blog?.kind === 'post')
      return Boolean(await this.blog?.isLiveSlug(org, blog.slug));
    const local = localRoute(target);
    if (local?.kind === 'list') return Boolean(await this.local?.hasLive(org));
    if (local?.kind === 'page')
      return Boolean(await this.local?.isLiveSlug(org, local.slug));
    return false;
  }

  /**
   * Move counters from Redis to Postgres. The hash is renamed first, so increments that
   * arrive during the flush land in a fresh hash and are never lost or double-counted.
   */
  async flushStats(): Promise<number> {
    const client = this.redis.getClient();
    let rows = 0;
    const days = [0, 1].map((d) =>
      new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10),
    );
    for (const day of days) {
      const live = statsKey(day);
      const flushing = `${live}:flushing:${Date.now()}`;
      try {
        await client.rename(live, flushing);
      } catch {
        continue; // nothing to flush (key missing)
      }
      const hash = await client.hgetall(flushing);
      const values = Object.entries(hash)
        .map(([field, count]) => {
          const [siteId, organizationId, path, kind] = field.split('|');
          return {
            siteId,
            organizationId,
            day,
            path: path.slice(0, 200),
            kind,
            count: Number(count) || 0,
          };
        })
        .filter((v) => v.siteId && v.count > 0);
      for (let i = 0; i < values.length; i += 500) {
        const chunk = values.slice(i, i + 500);
        await this.db
          .insert(siteDailyStats)
          .values(chunk)
          .onConflictDoUpdate({
            target: [
              siteDailyStats.siteId,
              siteDailyStats.day,
              siteDailyStats.path,
              siteDailyStats.kind,
            ],
            set: { count: sql`${siteDailyStats.count} + excluded.count` },
          });
      }
      rows += values.length;
      await client.del(flushing);
    }
    return rows;
  }

  /** Website contact form → a lead (de-duplicated by phone by the leads service). */
  async submitLead(
    subdomain: string,
    dto: SiteLeadDto,
    ip: string,
    userAgent?: string,
  ) {
    // Honeypot: real visitors never fill the hidden field. Pretend success.
    if (dto.website?.trim()) return { ok: true };
    const payload = await this.loadPublic(subdomain.toLowerCase());
    if (!payload) throw new NotFoundException('Site not found');
    if (
      await this.rateLimited(
        `site:rl:lead:${payload._ids.siteId}:${ip}`,
        LEAD_RATE_PER_10_MIN,
        600,
      )
    ) {
      throw new BadRequestException(
        'Too many messages — please try again in a few minutes',
      );
    }
    const phone = digits(dto.phone);
    if (phone.length < 7 || phone.length > 15) {
      throw new BadRequestException('Please enter a valid phone number');
    }
    const path = normalizePath(dto.path || '/');
    let leadId: string | null = null;
    try {
      const lead = await this.leadsService.create(
        payload._ids.organizationId,
        null,
        {
          name: dto.name.trim().slice(0, 120),
          phone,
          ...(dto.email?.trim()
            ? { email: dto.email.trim().slice(0, 200) }
            : {}),
          source: 'website',
          customerData: {
            websiteMessage: (dto.message || '').trim().slice(0, 2000),
            websitePage: path,
            websiteSubmittedAt: new Date().toISOString(),
          },
        },
      );
      leadId = (lead as { id?: string } | null)?.id ?? null;
    } catch (err) {
      // The phone already belongs to an agent's lead: the enquiry still reached the team.
      if (!(err instanceof ConflictException)) throw err;
    }
    // Came from a Meta ad (fbclid / fbc / UTM): keep the click on the lead for Ad ROI and the
    // Conversions API. An existing lead is found by the phone.
    if (dto.click && this.events) {
      const click: MetaWebClickEvent = {
        organizationId: payload._ids.organizationId,
        leadId,
        phone,
        click: dto.click,
        userAgent: userAgent ?? null,
        ip,
        origin: 'site_form',
      };
      this.events.emit(META_WEB_CLICK_EVENT, click);
    }
    await this.recordEvent(subdomain, path, 'form_submit', ip, {
      ref: dto.ref,
      utm: dto.utm,
    });
    return { ok: true };
  }

  // ---------------------------------------------------------------- stats

  async stats(organizationId: string, days = 30) {
    const site = await this.requireSite(organizationId);
    const since = new Date(
      Date.now() - Math.min(365, Math.max(1, days)) * 86_400_000,
    );
    const sinceDay = since.toISOString().slice(0, 10);
    const daily = await this.db
      .select({
        day: siteDailyStats.day,
        kind: siteDailyStats.kind,
        count: sql<number>`sum(${siteDailyStats.count})::int`,
      })
      .from(siteDailyStats)
      .where(
        and(
          eq(siteDailyStats.siteId, site.id),
          gte(siteDailyStats.day, sinceDay),
        ),
      )
      .groupBy(siteDailyStats.day, siteDailyStats.kind)
      .orderBy(asc(siteDailyStats.day));
    const topPages = await this.db
      .select({
        path: siteDailyStats.path,
        views: sql<number>`sum(${siteDailyStats.count})::int`,
      })
      .from(siteDailyStats)
      .where(
        and(
          eq(siteDailyStats.siteId, site.id),
          gte(siteDailyStats.day, sinceDay),
          eq(siteDailyStats.kind, 'view'),
        ),
      )
      .groupBy(siteDailyStats.path)
      .orderBy(desc(sql`sum(${siteDailyStats.count})`))
      .limit(10);
    const [leadRow] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leads.source, 'website'),
          gte(leads.createdAt, since),
        ),
      );
    const totals: Record<string, number> = {};
    for (const row of daily)
      totals[row.kind] = (totals[row.kind] ?? 0) + Number(row.count);
    return {
      days,
      totals,
      daily,
      topPages,
      leads: leadRow?.n ?? 0,
      ai: await this.aiVisits(site.id, sinceDay, totals),
    };
  }

  /**
   * G12.3: visits AI answers sent (ChatGPT, Perplexity, Gemini, Copilot, Claude…), per engine,
   * with the WhatsApp / call / form contacts made on those visits, and the pages they landed on.
   */
  private async aiVisits(
    siteId: string,
    sinceDay: string,
    totals: Record<string, number>,
  ) {
    const engines = AI_ENGINES.map((engine) => ({
      engine,
      visits: totals[`ai:${engine}`] ?? 0,
      contacts: totals[`ai_lead:${engine}`] ?? 0,
    })).filter((e) => e.visits || e.contacts);
    const pages = await this.db
      .select({
        path: siteDailyStats.path,
        visits: sql<number>`sum(${siteDailyStats.count})::int`,
      })
      .from(siteDailyStats)
      .where(
        and(
          eq(siteDailyStats.siteId, siteId),
          gte(siteDailyStats.day, sinceDay),
          sql`${siteDailyStats.kind} LIKE 'ai:%'`,
        ),
      )
      .groupBy(siteDailyStats.path)
      .orderBy(desc(sql`sum(${siteDailyStats.count})`))
      .limit(10);
    return {
      visits: engines.reduce((n, e) => n + e.visits, 0),
      contacts: engines.reduce((n, e) => n + e.contacts, 0),
      engines: engines.sort((a, b) => b.visits - a.visits) as {
        engine: AiEngine;
        visits: number;
        contacts: number;
      }[],
      pages,
    };
  }

  /** Product search for the block editor's picker (bounded for big catalogues). */
  /**
   * Product picker: the 20 newest matching `q`; with `idsRaw` (comma-separated) exactly those
   * products, so a screen can show the ones it already uses (storyboard thumbnails).
   */
  async searchProducts(organizationId: string, q: string, idsRaw?: string) {
    const term = q.trim();
    const ids = String(idsRaw ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[0-9a-f-]{36}$/i.test(s))
      .slice(0, 50);
    return this.db
      .select({ id: products.id, name: products.name, images: products.images })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
          ids.length ? inArray(products.id, ids) : undefined,
          !ids.length && term
            ? sql`${products.name} ILIKE ${`%${term.replace(/[%_]/g, '\\$&')}%`}`
            : undefined,
        ),
      )
      .orderBy(desc(products.updatedAt))
      .limit(ids.length ? 50 : 20)
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          imageUrl: firstImage(r.images),
        })),
      );
  }

  async categories(organizationId: string) {
    return this.db
      .select({ id: productCategories.id, name: productCategories.name })
      .from(productCategories)
      .where(eq(productCategories.organizationId, organizationId))
      .orderBy(asc(productCategories.name))
      .limit(200);
  }

  /** Other orgs' subdomains, for uniqueness when generating. */
  async subdomainTaken(
    subdomain: string,
    exceptOrgId?: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(
        and(
          eq(sites.subdomain, subdomain),
          exceptOrgId ? ne(sites.organizationId, exceptOrgId) : undefined,
        ),
      );
    return Boolean(row);
  }
}

/** The forms a page's blocks place, from the site's live forms. */
function pickForms(
  forms: Record<string, PublicSiteForm> | undefined,
  blocks: SiteBlock[],
): Record<string, PublicSiteForm> {
  const out: Record<string, PublicSiteForm> = {};
  for (const id of formIdsInBlocks(blocks)) if (forms?.[id]) out[id] = forms[id];
  return out;
}

/** '/About/' → '/about'; '' → '/'. */
export function normalizePath(path: string): string {
  const slug = normalizePageSlug((path || '').split('?')[0]);
  return pagePath(slug);
}

function digits(value: string | undefined | null): string {
  return (value || '').replace(/\D/g, '').slice(0, 15);
}

function cleanSeo(seo: SiteSeo): SiteSeo {
  return {
    title: (seo.title || '').trim().slice(0, 70) || undefined,
    description: (seo.description || '').trim().slice(0, 160) || undefined,
    ogImage: safeImageUrl(seo.ogImage) || undefined,
    ...(seo.aiTraining === 'block' || seo.aiTraining === 'allow'
      ? { aiTraining: seo.aiTraining }
      : {}),
  };
}
