import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gte, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { products } from '../../core/database/schema/products.js';
import {
  siteLocalPages,
  sites,
  type SiteBlock,
  type SiteSeo,
} from '../../core/database/schema/sites.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { sitePublicCacheKey } from './site-blog.service.js';
import {
  LOCAL_PAGES_PER_MONTH,
  MAX_CITIES,
  cleanCity,
  cleanFaqs,
  localQuality,
  localRoute,
  localSlug,
  type LocalProof,
} from './site-local.util.js';
import { firstImage, formatPrice } from './sites.service.js';

type LocalRow = typeof siteLocalPages.$inferSelect;
type LocalRoute = NonNullable<ReturnType<typeof localRoute>>;

export interface LocalInput {
  title?: string;
  intro?: string;
  localWork?: string;
  deliveryNote?: string;
  faqs?: { q: string; a: string }[];
}

type OrgSettings = { local?: { cities?: string[] } } & Record<string, unknown>;

/**
 * G9.5: local pages for the cities a business serves. Each shows the owner's own words, the
 * product's real price, and how many customers in that city bought (a number, never a name).
 * A person publishes each page; pages without enough of their own stay out of Google; and only
 * a few can be made a month.
 */
@Injectable()
export class SiteLocalService {
  constructor(
    private readonly database: DatabaseService,
    private readonly links: MarketingLinksService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ------------------------------------------------------------------ cities

  async cities(organizationId: string): Promise<string[]> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return ((org?.settings ?? {}) as OrgSettings).local?.cities ?? [];
  }

  async setCities(organizationId: string, input: string[]) {
    const seen = new Set<string>();
    const cities: string[] = [];
    for (const raw of input ?? []) {
      const city = cleanCity(raw);
      if (!city || seen.has(city.toLowerCase())) continue;
      seen.add(city.toLowerCase());
      cities.push(city);
    }
    if (cities.length > MAX_CITIES)
      throw new BadRequestException(`At most ${MAX_CITIES} cities`);
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{local}', coalesce(${organizations.settings}->'local', '{}'::jsonb) || ${JSON.stringify({ cities })}::jsonb)`,
      })
      .where(eq(organizations.id, organizationId));
    return { cities };
  }

  /**
   * Enquiries and buyers per city, from the city on the lead (or the place the AI noted from the
   * chat). Counts only.
   */
  async proof(
    organizationId: string,
    cities: string[],
  ): Promise<Map<string, LocalProof>> {
    const out = new Map<string, LocalProof>();
    if (!cities.length) return out;
    const rows = (await this.db.execute(sql`
      SELECT c.city,
        count(DISTINCT l.id)::int AS enquiries,
        count(DISTINCT l.id) FILTER (WHERE st.kind = 'won' OR cp.id IS NOT NULL)::int AS customers
      FROM unnest(string_to_array(${cities.join('|')}, '|')) AS c(city)
      LEFT JOIN leads l ON l.organization_id = ${organizationId} AND l.deleted_at IS NULL
        AND (lower(trim(coalesce(l.customer_data->>'city', ''))) = lower(c.city)
             OR lower(coalesce(l.ai_memory->>'location', '')) LIKE '%' || lower(c.city) || '%')
      LEFT JOIN lead_stages st ON st.id = l.stage_id
      LEFT JOIN customer_purchases cp ON cp.lead_id = l.id
      GROUP BY c.city
    `)) as unknown as { city: string; enquiries: number; customers: number }[];
    for (const r of rows) {
      out.set(r.city.toLowerCase(), {
        enquiries: Number(r.enquiries),
        customers: Number(r.customers),
      });
    }
    return out;
  }

  // ------------------------------------------------------------------- pages

  private async site(organizationId: string) {
    const [site] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (!site) throw new NotFoundException('Make your website first');
    return site;
  }

  private async row(organizationId: string, id: string): Promise<LocalRow> {
    const [row] = await this.db
      .select()
      .from(siteLocalPages)
      .where(
        and(
          eq(siteLocalPages.id, id),
          eq(siteLocalPages.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Local page not found');
    return row;
  }

  /** G12.3: whether a published city page has this address (for counting its visits). */
  async isLiveSlug(organizationId: string, slug: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: siteLocalPages.id })
      .from(siteLocalPages)
      .where(
        and(
          eq(siteLocalPages.organizationId, organizationId),
          eq(siteLocalPages.slug, slug),
          eq(siteLocalPages.status, 'published'),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  private async all(organizationId: string) {
    return this.db
      .select({
        page: siteLocalPages,
        productName: products.name,
      })
      .from(siteLocalPages)
      .leftJoin(products, eq(products.id, siteLocalPages.productId))
      .where(eq(siteLocalPages.organizationId, organizationId))
      .orderBy(asc(siteLocalPages.city), asc(siteLocalPages.title));
  }

  private async refreshSite(organizationId: string) {
    const [site] = await this.db
      .select({ subdomain: sites.subdomain })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (site)
      await this.redis
        .getClient()
        .del(sitePublicCacheKey(site.subdomain))
        .catch(() => 0);
  }

  /** How many pages were made this calendar month (the limit counts creations, not edits). */
  private async madeThisMonth(organizationId: string) {
    const start = new Date();
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
    const [r] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(siteLocalPages)
      .where(
        and(
          eq(siteLocalPages.organizationId, organizationId),
          gte(siteLocalPages.createdAt, start),
        ),
      )) as { n: number }[];
    return Number(r?.n ?? 0);
  }

  /** Every local page with its checks, the CRM numbers for its city, and its results. */
  async list(organizationId: string) {
    const [rows, cities, made] = await Promise.all([
      this.all(organizationId),
      this.cities(organizationId),
      this.madeThisMonth(organizationId),
    ]);
    const proof = await this.proof(organizationId, [
      ...new Set([...cities, ...rows.map((r) => r.page.city)]),
    ]);
    const stats = (await this.db.execute(sql`
      SELECT p.id,
        coalesce((SELECT sum(s.count) FROM site_daily_stats s
                  WHERE s.organization_id = p.organization_id AND s.kind = 'view'
                    AND s.path = '/in/' || p.slug), 0)::int AS views,
        coalesce(l.clicks, 0)::int AS clicks,
        (SELECT count(*) FROM marketing_attributions a WHERE a.link_id = p.link_id)::int AS enquiries
      FROM site_local_pages p LEFT JOIN marketing_links l ON l.id = p.link_id
      WHERE p.organization_id = ${organizationId}
    `)) as unknown as {
      id: string;
      views: number;
      clicks: number;
      enquiries: number;
    }[];
    const byId = new Map(stats.map((s) => [s.id, s]));
    return {
      cities,
      limit: { perMonth: LOCAL_PAGES_PER_MONTH, madeThisMonth: made },
      cityNumbers: cities.map((city) => ({
        city,
        ...(proof.get(city.toLowerCase()) ?? { enquiries: 0, customers: 0 }),
      })),
      pages: rows.map(({ page, productName }) => {
        const s = byId.get(page.id);
        return {
          ...this.view(page, productName),
          ...this.quality(page, rows, proof),
          views: Number(s?.views ?? 0),
          whatsappClicks: Number(s?.clicks ?? 0),
          enquiries: Number(s?.enquiries ?? 0),
        };
      }),
    };
  }

  private quality(
    page: LocalRow,
    rows: { page: LocalRow; productName: string | null }[],
    proof: Map<string, LocalProof>,
  ) {
    const cityProof = proof.get(page.city.toLowerCase()) ?? {
      enquiries: 0,
      customers: 0,
    };
    const q = localQuality(
      page,
      cityProof,
      rows
        .filter((r) => r.page.id !== page.id)
        .map((r) => ({ ...r.page, title: r.page.title })),
    );
    return { proof: cityProof, ...q };
  }

  private view(page: LocalRow, productName: string | null) {
    return {
      id: page.id,
      city: page.city,
      productId: page.productId,
      productName,
      slug: page.slug,
      path: `/in/${page.slug}`,
      title: page.title,
      intro: page.intro,
      localWork: page.localWork,
      deliveryNote: page.deliveryNote,
      faqs: page.faqs,
      status: page.status,
      publishedAt: page.publishedAt,
      updatedAt: page.updatedAt,
    };
  }

  async get(organizationId: string, id: string) {
    const page = (await this.list(organizationId)).pages.find(
      (p) => p.id === id,
    );
    if (!page) throw new NotFoundException('Local page not found');
    return page;
  }

  async create(
    organizationId: string,
    input: { city: string; productId?: string | null },
  ) {
    const site = await this.site(organizationId);
    const city = cleanCity(input.city);
    const served = (await this.cities(organizationId)).find(
      (c) => c.toLowerCase() === city?.toLowerCase(),
    );
    if (!city || !served) {
      throw new BadRequestException(
        'Add the city to the cities you serve first',
      );
    }
    if ((await this.madeThisMonth(organizationId)) >= LOCAL_PAGES_PER_MONTH) {
      throw new BadRequestException(
        `${LOCAL_PAGES_PER_MONTH} new local pages a month is the limit, so each one gets real local detail. Improve the ones you have, or add more next month.`,
      );
    }
    let productName: string | null = null;
    if (input.productId) {
      const [p] = await this.db
        .select({ name: products.name })
        .from(products)
        .where(
          and(
            eq(products.id, input.productId),
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        );
      if (!p) throw new BadRequestException('Pick one of your products');
      productName = p.name;
    }
    const [business] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const title = (
      productName
        ? `${productName} in ${served}`
        : `${business?.name?.trim() || 'Our business'} in ${served}`
    ).slice(0, 160);
    const slug = localSlug(served, productName);
    const [row] = await this.db
      .insert(siteLocalPages)
      .values({
        siteId: site.id,
        organizationId,
        city: served,
        productId: input.productId || null,
        slug,
        title,
      })
      .onConflictDoNothing()
      .returning({ id: siteLocalPages.id });
    if (!row) throw new BadRequestException('There is already a page for this');
    return this.get(organizationId, row.id);
  }

  async update(organizationId: string, id: string, input: LocalInput) {
    const current = await this.row(organizationId, id);
    const text = (v: string | undefined, max: number) =>
      v === undefined
        ? undefined
        : v.replace(/\r\n/g, '\n').trim().slice(0, max);
    const set: Partial<typeof siteLocalPages.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.title !== undefined) {
      const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 160);
      if (!title) throw new BadRequestException('Give the page a title');
      set.title = title;
    }
    if (input.intro !== undefined) set.intro = text(input.intro, 4000);
    if (input.localWork !== undefined)
      set.localWork = text(input.localWork, 4000);
    if (input.deliveryNote !== undefined)
      set.deliveryNote = text(input.deliveryNote, 1500);
    if (input.faqs !== undefined) set.faqs = cleanFaqs(input.faqs);
    await this.db
      .update(siteLocalPages)
      .set(set)
      .where(eq(siteLocalPages.id, id));
    if (current.status === 'published') await this.refreshSite(organizationId);
    return this.get(organizationId, id);
  }

  /** A person approves the page: it goes live (and into Google only if it passes the checks). */
  async publish(organizationId: string, userId: string | null, id: string) {
    const page = await this.row(organizationId, id);
    if (!page.intro.trim()) {
      throw new BadRequestException(
        'Write a few lines about this city first: what you do there and how it works.',
      );
    }
    let linkId = page.linkId;
    if (!linkId) {
      const link = await this.links.localLink(
        organizationId,
        page.title,
        `Hi, I saw your page "${page.title.slice(0, 80)}" and would like to know more`,
      );
      linkId = link?.id ?? null;
    }
    await this.db
      .update(siteLocalPages)
      .set({
        status: 'published',
        publishedAt: page.publishedAt ?? new Date(),
        approvedBy: userId,
        linkId,
        updatedAt: new Date(),
      })
      .where(eq(siteLocalPages.id, id));
    await this.refreshSite(organizationId);
    return this.get(organizationId, id);
  }

  async unpublish(organizationId: string, id: string) {
    await this.row(organizationId, id);
    await this.db
      .update(siteLocalPages)
      .set({ status: 'draft', updatedAt: new Date() })
      .where(eq(siteLocalPages.id, id));
    await this.refreshSite(organizationId);
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    const page = await this.row(organizationId, id);
    await this.db.delete(siteLocalPages).where(eq(siteLocalPages.id, id));
    if (page.status === 'published') await this.refreshSite(organizationId);
    return { ok: true };
  }

  // ------------------------------------------------------------------ public

  /** Live pages with their checks (for the public site and the sitemap). */
  private async live(organizationId: string) {
    const rows = await this.all(organizationId);
    const proof = await this.proof(organizationId, [
      ...new Set(rows.map((r) => r.page.city)),
    ]);
    return rows
      .filter((r) => r.page.status === 'published')
      .map((r) => ({ ...r, ...this.quality(r.page, rows, proof) }));
  }

  /** Paths for the sitemap: only pages that passed the checks. */
  async sitemap(organizationId: string) {
    const good = (await this.live(organizationId)).filter((r) => r.indexable);
    if (!good.length) return [];
    return [
      { path: '/in', updatedAt: new Date().toISOString() },
      ...good.map((r) => ({
        path: `/in/${r.page.slug}`,
        updatedAt: r.page.updatedAt.toISOString(),
      })),
    ];
  }

  async publicPage(
    organizationId: string,
    route: LocalRoute,
    siteName: string,
  ): Promise<{
    title: string;
    seo: SiteSeo;
    blocks: SiteBlock[];
    updatedAt: string;
  } | null> {
    const live = await this.live(organizationId);
    if (!live.length) return null;
    if (route.kind === 'list') {
      return {
        title: 'Areas we serve',
        seo: {
          title: `Areas we serve | ${siteName}`.slice(0, 70),
          description:
            `Cities ${siteName} serves: ${[...new Set(live.map((r) => r.page.city))].join(', ')}.`.slice(
              0,
              170,
            ),
          ...(live.some((r) => r.indexable) ? {} : { noindex: true }),
        },
        blocks: [
          {
            id: 'local-list',
            type: 'blog_list',
            heading: 'Areas we serve',
            posts: live.map((r) => ({
              title: r.page.title,
              path: `/in/${r.page.slug}`,
              excerpt: r.page.intro.slice(0, 180),
              coverUrl: null,
            })),
          },
        ],
        updatedAt: new Date().toISOString(),
      };
    }
    const hit = live.find((r) => r.page.slug === route.slug);
    if (!hit) return null;
    const { page } = hit;
    let product: {
      name: string;
      description: string;
      price: string | null;
      imageUrl: string | null;
    } | null = null;
    if (page.productId) {
      const [p] = await this.db
        .select({
          name: products.name,
          description: products.description,
          basePrice: products.basePrice,
          currency: products.currency,
          unit: products.unit,
          pricingType: products.pricingType,
          images: products.images,
        })
        .from(products)
        .where(
          and(
            eq(products.id, page.productId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        );
      if (p) {
        const image = firstImage(p.images);
        const price = Number(p.basePrice);
        product = {
          name: p.name,
          description: (p.description || '').slice(0, 600),
          price:
            price > 0
              ? formatPrice(price, p.currency, p.unit, p.pricingType)
              : null,
          imageUrl: image
            ? /^https?:\/\//i.test(image)
              ? image
              : this.storage.getPublicUrl(image)
            : null,
        };
      }
    }
    const [link] = page.linkId
      ? ((await this.db.execute(
          sql`SELECT code FROM marketing_links WHERE id = ${page.linkId}`,
        )) as unknown as { code: string }[])
      : [];
    const description = (
      page.intro.replace(/\s+/g, ' ').trim() || page.title
    ).slice(0, 160);
    return {
      title: page.title,
      seo: {
        title: `${page.title} | ${siteName}`.slice(0, 70),
        description,
        ...(product?.imageUrl ? { ogImage: product.imageUrl } : {}),
        // Thin or copied pages stay out of Google until they have enough of their own.
        ...(hit.indexable ? {} : { noindex: true }),
      },
      blocks: [
        {
          id: 'local-page',
          type: 'local_page',
          title: page.title,
          city: page.city,
          intro: page.intro,
          localWork: page.localWork,
          deliveryNote: page.deliveryNote,
          faqs: page.faqs,
          product,
          customers: hit.proof.customers,
          whatsappUrl: link ? this.links.linkUrl(link.code) : null,
          others: live
            .filter((r) => r.page.id !== page.id)
            .slice(0, 8)
            .map((r) => ({ title: r.page.title, path: `/in/${r.page.slug}` })),
        },
      ],
      updatedAt: page.updatedAt.toISOString(),
    };
  }

  async hasLive(organizationId: string) {
    const [r] = await this.db
      .select({ id: siteLocalPages.id })
      .from(siteLocalPages)
      .where(
        and(
          eq(siteLocalPages.organizationId, organizationId),
          eq(siteLocalPages.status, 'published'),
        ),
      )
      .limit(1);
    return Boolean(r);
  }
}
