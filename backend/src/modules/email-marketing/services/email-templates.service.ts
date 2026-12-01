import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { emailTemplates } from '../../../core/database/schema/email_marketing.js';
import { sitePages, sites } from '../../../core/database/schema/sites.js';
import { normalizeEmailBlocks, siteBlocksToEmailBlocks } from '../utils/email-blocks.util.js';
import { assertCanSend, type EmailMarketingActor } from './email-marketing-settings.service.js';

export type TemplateInput = {
  name?: string;
  subject?: string;
  preheader?: string;
  blocks?: unknown;
};

@Injectable()
export class EmailTemplatesService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async list(organizationId: string, opts: { includeArchived?: boolean } = {}) {
    const where = opts.includeArchived
      ? eq(emailTemplates.organizationId, organizationId)
      : and(eq(emailTemplates.organizationId, organizationId), isNull(emailTemplates.archivedAt));
    return this.db.select().from(emailTemplates).where(where).orderBy(desc(emailTemplates.updatedAt)).limit(200);
  }

  async get(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(emailTemplates)
      .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, organizationId)));
    if (!row) throw new NotFoundException('Email template not found');
    return row;
  }

  async create(actor: EmailMarketingActor, input: TemplateInput) {
    const name = (input.name || '').trim().slice(0, 255);
    if (!name) throw new BadRequestException('Template name is required');
    const [row] = await this.db
      .insert(emailTemplates)
      .values({
        organizationId: actor.organizationId,
        name,
        subject: (input.subject || '').trim().slice(0, 255),
        preheader: (input.preheader || '').trim().slice(0, 255),
        blocks: normalizeEmailBlocks(input.blocks),
        createdById: actor.userId,
      })
      .returning();
    return row;
  }

  async update(actor: EmailMarketingActor, id: string, input: TemplateInput) {
    await this.get(actor.organizationId, id);
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (input.name !== undefined) {
      const name = String(input.name).trim().slice(0, 255);
      if (!name) throw new BadRequestException('Template name is required');
      set.name = name;
    }
    if (input.subject !== undefined) set.subject = String(input.subject).trim().slice(0, 255);
    if (input.preheader !== undefined) set.preheader = String(input.preheader).trim().slice(0, 255);
    if (input.blocks !== undefined) set.blocks = normalizeEmailBlocks(input.blocks);
    const [row] = await this.db
      .update(emailTemplates)
      .set(set)
      .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, actor.organizationId)))
      .returning();
    return row;
  }

  async archive(actor: EmailMarketingActor, id: string, archived = true) {
    assertCanSend(actor, 'archive email templates');
    await this.get(actor.organizationId, id);
    const [row] = await this.db
      .update(emailTemplates)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, actor.organizationId)))
      .returning();
    return row;
  }

  async duplicate(actor: EmailMarketingActor, id: string) {
    const t = await this.get(actor.organizationId, id);
    return this.create(actor, { name: `${t.name} (copy)`.slice(0, 255), subject: t.subject, preheader: t.preheader, blocks: t.blocks });
  }

  /** The org's site pages (to reuse a page's blocks in an email). */
  async sitePagesForImport(organizationId: string) {
    return this.db
      .select({ id: sitePages.id, title: sitePages.title, slug: sitePages.slug })
      .from(sitePages)
      .where(eq(sitePages.organizationId, organizationId))
      .limit(100);
  }

  /** Blocks of one site page, turned into email blocks. */
  async blocksFromSitePage(organizationId: string, pageId: string) {
    const [page] = await this.db
      .select({ blocks: sitePages.blocks, slug: sitePages.slug, siteId: sitePages.siteId })
      .from(sitePages)
      .where(and(eq(sitePages.id, pageId), eq(sitePages.organizationId, organizationId)));
    if (!page) throw new NotFoundException('Site page not found');
    const [site] = await this.db
      .select({ subdomain: sites.subdomain, customDomain: sites.customDomain })
      .from(sites)
      .where(eq(sites.id, page.siteId));
    const root = (process.env.SITES_ROOT_DOMAIN || '').trim();
    const host = site?.customDomain || (site && root ? `${site.subdomain}.${root}` : null);
    const url = host ? `https://${host}/${page.slug}`.replace(/\/$/, '') : null;
    return { blocks: siteBlocksToEmailBlocks(page.blocks as any, url) };
  }
}
