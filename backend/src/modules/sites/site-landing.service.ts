import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { sitePages, type SitePageRow } from '../../core/database/schema/sites.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { writerSystemPrompt } from '../social/content/content-prompt.util.js';
import { isSocialApprover } from '../social/social.util.js';
import { SitesService, type SiteActor } from './sites.service.js';
import { SiteFormsService } from './site-forms.service.js';
import { normalizeBlocks, normalizePageSlug, pagePath } from './site-blocks.util.js';
import {
  LANDING_COPY_SCHEMA,
  MAX_LANDING_PAGES,
  campaignLink,
  landingBlocks,
  landingSlug,
  normalizeCampaign,
  type LandingCopy,
} from './site-landing.util.js';

export interface LandingInput {
  title?: string;
  slug?: string;
  blocks?: unknown[];
  campaign?: unknown;
  seo?: { title?: string; description?: string; noindex?: boolean };
}

/** Workstream D: campaign landing pages (site_pages kind 'landing'), each published on its own. */
@Injectable()
export class SiteLandingService {
  private readonly logger = new Logger(SiteLandingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sites: SitesService,
    private readonly forms: SiteFormsService,
    @Optional() private readonly ai?: AiCoreService,
    @Optional() private readonly content?: SocialContentService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async siteOf(organizationId: string) {
    const site = await this.sites.findSite(organizationId);
    if (!site) throw new NotFoundException('No website yet — create one first');
    return site;
  }

  private async load(organizationId: string, id: string): Promise<SitePageRow> {
    const [page] = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.id, id), eq(sitePages.organizationId, organizationId), eq(sitePages.kind, 'landing')));
    if (!page) throw new NotFoundException('Landing page not found');
    return page;
  }

  private origin(site: { subdomain: string; customDomain: string | null; domainState: { status?: string; mode?: string } }) {
    if (site.customDomain && site.domainState?.status === 'live' && site.domainState.mode !== 'path')
      return `https://${site.customDomain}`;
    const root = (process.env.SITES_ROOT_DOMAIN || '').trim();
    if (root) return `https://${site.subdomain}.${root}`;
    return `${(process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '')}/site/${site.subdomain}`;
  }

  private view(page: SitePageRow, origin: string) {
    const path = pagePath(page.slug);
    return {
      id: page.id,
      title: page.title,
      slug: page.slug,
      path,
      live: !page.hidden && Boolean(page.publishedBlocks),
      hasChanges: !page.hidden && (!page.publishedAt || page.updatedAt > page.publishedAt),
      campaign: page.campaign ?? {},
      blocks: page.blocks,
      seo: page.seo,
      url: `${origin}${path === '/' ? '' : path}`,
      campaignUrl: campaignLink(origin, path.slice(1), page.campaign ?? {}),
      publishedAt: page.publishedAt,
      updatedAt: page.updatedAt,
    };
  }

  async list(organizationId: string) {
    const site = await this.siteOf(organizationId);
    const pages = await this.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.siteId, site.id), eq(sitePages.kind, 'landing')))
      .orderBy(desc(sitePages.updatedAt));
    const origin = this.origin(site);
    const conv = await this.forms.conversion(organizationId, 30);
    const stats = new Map(conv.pages.map((p) => [p.pageId, p]));
    return {
      sitePublished: site.status === 'published',
      pages: pages.map((p) => ({
        ...this.view(p, origin),
        stats: stats.get(p.id) ?? { views: 0, submissions: 0, rate: 0 },
      })),
    };
  }

  async get(organizationId: string, id: string) {
    const site = await this.siteOf(organizationId);
    return this.view(await this.load(organizationId, id), this.origin(site));
  }

  private async freeSlug(siteId: string, wanted: string, exceptId?: string) {
    let slug = normalizePageSlug(wanted) || 'offer';
    for (let i = 2; i < 60; i++) {
      const [taken] = await this.db
        .select({ id: sitePages.id })
        .from(sitePages)
        .where(and(eq(sitePages.siteId, siteId), eq(sitePages.slug, slug)));
      if (!taken || taken.id === exceptId) return slug;
      slug = `${normalizePageSlug(wanted).slice(0, 55)}-${i}`;
    }
    throw new ConflictException('Pick another address for the page');
  }

  async create(organizationId: string, input: LandingInput) {
    const site = await this.siteOf(organizationId);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(sitePages)
      .where(and(eq(sitePages.siteId, site.id), eq(sitePages.kind, 'landing')));
    if (n >= MAX_LANDING_PAGES)
      throw new BadRequestException(`A site can have up to ${MAX_LANDING_PAGES} landing pages`);
    const title = (input.title || '').trim().slice(0, 200);
    if (!title) throw new BadRequestException('Give the landing page a name');
    const campaign = normalizeCampaign(input.campaign);
    if (campaign.formId) await this.forms.get(organizationId, campaign.formId);
    const slug = await this.freeSlug(site.id, input.slug || landingSlug(title));
    const blocks = normalizeBlocks(
      input.blocks ??
        (campaign.formId
          ? landingBlocks(campaign.goal || title, campaign.formId, {}, site.contact)
          : [{ type: 'hero', heading: title }]),
    );
    const [page] = await this.db
      .insert(sitePages)
      .values({
        siteId: site.id,
        organizationId,
        slug,
        title,
        kind: 'landing',
        blocks,
        campaign,
        seo: input.seo?.noindex ? { noindex: true } : {},
        showInNav: false,
        // A draft until it is published on its own.
        hidden: true,
        sortOrder: 1000,
      })
      .returning();
    return this.view(page, this.origin(site));
  }

  async update(organizationId: string, id: string, input: LandingInput) {
    const site = await this.siteOf(organizationId);
    const page = await this.load(organizationId, id);
    const patch: Partial<typeof sitePages.$inferInsert> = { updatedAt: new Date() };
    if (input.title !== undefined) patch.title = input.title.trim().slice(0, 200) || page.title;
    if (input.slug !== undefined) {
      const slug = normalizePageSlug(input.slug);
      if (!slug) throw new BadRequestException('Give the page an address');
      if (slug !== page.slug) patch.slug = await this.freeSlug(site.id, slug, page.id);
    }
    if (input.blocks !== undefined) patch.blocks = normalizeBlocks(input.blocks);
    if (input.campaign !== undefined) {
      const campaign = normalizeCampaign(input.campaign);
      if (campaign.formId) await this.forms.get(organizationId, campaign.formId);
      patch.campaign = campaign;
    }
    if (input.seo !== undefined) {
      patch.seo = {
        ...page.seo,
        title: input.seo.title?.trim().slice(0, 70) || undefined,
        description: input.seo.description?.trim().slice(0, 160) || undefined,
        noindex: input.seo.noindex === true || undefined,
      };
    }
    const [row] = await this.db.update(sitePages).set(patch).where(eq(sitePages.id, page.id)).returning();
    if (!page.hidden) await this.sites.invalidateSite(organizationId);
    return this.view(row, this.origin(site));
  }

  /** Put this one page live (owner/admin). The website itself must be published. */
  async publish(organizationId: string, id: string, actor: SiteActor) {
    if (!isSocialApprover(actor.role))
      throw new ForbiddenException('Only the owner or an admin can publish a landing page');
    const site = await this.siteOf(organizationId);
    if (site.status !== 'published')
      throw new BadRequestException('Publish your website first, then its landing pages');
    const page = await this.load(organizationId, id);
    if (!page.blocks.length) throw new BadRequestException('The page is empty');
    const now = new Date();
    const resolved = await this.sites.resolveBlocks(organizationId, page.blocks);
    const [row] = await this.db
      .update(sitePages)
      .set({ hidden: false, publishedBlocks: resolved, publishedAt: now, updatedAt: now })
      .where(eq(sitePages.id, page.id))
      .returning();
    await this.sites.invalidateSite(organizationId);
    return this.view(row, this.origin(site));
  }

  async unpublish(organizationId: string, id: string, actor: SiteActor) {
    if (!isSocialApprover(actor.role))
      throw new ForbiddenException('Only the owner or an admin can take a landing page offline');
    const site = await this.siteOf(organizationId);
    const page = await this.load(organizationId, id);
    const [row] = await this.db
      .update(sitePages)
      .set({ hidden: true, publishedBlocks: null, updatedAt: new Date() })
      .where(eq(sitePages.id, page.id))
      .returning();
    await this.sites.invalidateSite(organizationId);
    return this.view(row, this.origin(site));
  }

  async remove(organizationId: string, id: string, actor: SiteActor) {
    if (!isSocialApprover(actor.role))
      throw new ForbiddenException('Only the owner or an admin can delete a landing page');
    const page = await this.load(organizationId, id);
    await this.db.delete(sitePages).where(eq(sitePages.id, page.id));
    await this.sites.invalidateSite(organizationId);
    return { ok: true, id };
  }

  /**
   * A draft landing page from a goal ("Kitchen granite enquiries in Jaipur this Diwali"): a
   * form (made when none is given), AI copy from the business's own facts (template without AI),
   * and the campaign's UTM tags. Nothing goes live.
   */
  async generate(
    organizationId: string,
    userId: string | null,
    input: { goal: string; formId?: string; title?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string; useAi?: boolean },
  ) {
    const goal = (input.goal || '').trim().slice(0, 300);
    if (goal.length < 5) throw new BadRequestException('Describe the goal of the page in a few words');
    const site = await this.siteOf(organizationId);
    let formId = input.formId;
    if (formId) await this.forms.get(organizationId, formId);
    else
      formId = (
        await this.forms.create(organizationId, userId, {
          name: `${(input.title || goal).slice(0, 100)} form`,
          routing: { tags: ['landing page'], ...(input.utmCampaign ? { sourceLabel: input.utmCampaign } : {}) },
        })
      ).id;
    let copy: LandingCopy = {};
    let usedAi = false;
    if (input.useAi !== false && this.ai && this.content) {
      try {
        copy = await this.aiCopy(organizationId, goal);
        usedAi = true;
      } catch (err) {
        this.logger.warn(`Landing page AI copy failed, using the template: ${(err as Error).message}`);
      }
    }
    const title = (input.title || copy.title || goal).trim().slice(0, 200);
    const page = await this.create(organizationId, {
      title,
      slug: landingSlug(title),
      blocks: landingBlocks(goal, formId, copy, site.contact),
      campaign: {
        goal,
        formId,
        utmSource: input.utmSource,
        utmMedium: input.utmMedium,
        utmCampaign: input.utmCampaign || landingSlug(title).replace(/-/g, '_'),
      },
    });
    if (copy.seoTitle || copy.seoDescription)
      await this.update(organizationId, page.id, { seo: { title: copy.seoTitle, description: copy.seoDescription } });
    return { ...(await this.get(organizationId, page.id)), usedAi, formId };
  }

  private async aiCopy(organizationId: string, goal: string): Promise<LandingCopy> {
    const ctx = await this.content!.buildContext(organizationId);
    const prompt = [
      'Write the copy for ONE campaign landing page of this business. Plain, specific and warm — the owner talking, not an agency.',
      `The page's goal: ${goal}`,
      'Use ONLY the FACTS. No invented numbers, prices, discounts, dates, awards or claims. If the goal mentions an offer, repeat it as given, nothing more.',
      'title: a short name for the page (max 6 words). heroHeading: max 9 words. heroSubheading: 1–2 sentences.',
      'benefits: 3 short reasons to enquire now, each grounded in a fact. formHeading/formText: what the visitor gets by leaving their number.',
      'faq: 2–4 questions a buyer asks before enquiring, answered only from the facts (skip rather than guess).',
      'ctaHeading: a short line above the call / WhatsApp buttons. seoTitle ≤ 60 chars; seoDescription ≤ 155 chars.',
      `FACTS\n${ctx.facts.map((f) => `[${f.id}] (${f.kind}) ${f.label}${f.text ? ` — ${f.text.slice(0, 300)}` : ''}`).join('\n')}`,
    ].join('\n\n');
    return this.ai!.generateStructured<LandingCopy>(
      organizationId,
      MARKETING_OPS.siteCopy,
      prompt,
      LANDING_COPY_SCHEMA,
      writerSystemPrompt(ctx),
    );
  }
}
