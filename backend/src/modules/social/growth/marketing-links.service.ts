import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  marketingAttributions,
  marketingLinks,
  type MarketingLinkKind,
} from '../../../core/database/schema/marketing_growth.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { sites } from '../../../core/database/schema/sites.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import {
  findRefCode,
  newRefCode,
  waDigits,
  whatsappRedirectUrl,
} from './marketing-link.util.js';

/** A repeat click from the same visitor within this window counts once. */
const CLICK_DEDUPE_SECONDS = 60 * 60;

export interface TrackedLink {
  id: string;
  code: string;
  url: string;
  phoneDigits: string;
}

/**
 * Tracked "chat on WhatsApp" links and first-touch attribution: which post or page started a
 * chat, so marketing is measured by enquiries and sales instead of likes.
 */
@Injectable()
export class MarketingLinksService {
  private readonly logger = new Logger(MarketingLinksService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Public URL of a tracked link. */
  linkUrl(code: string): string {
    const api = (
      this.config.get<string>('API_PUBLIC_URL') ||
      this.config.get<string>('BACKEND_URL') ||
      'http://localhost:4000'
    ).replace(/\/$/, '');
    return `${api}/api/r/${code}`;
  }

  /**
   * The WhatsApp number links open: the number set in Social Media settings, else the
   * website's WhatsApp, else the org's connected default WhatsApp number.
   */
  async businessWhatsapp(organizationId: string): Promise<string | null> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const social = (org?.settings?.social || {}) as { whatsappNumber?: string };
    const fromSettings = waDigits(social.whatsappNumber);
    if (fromSettings) return fromSettings;

    const [site] = await this.db
      .select({ contact: sites.contact })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const fromSite = waDigits(
      (site?.contact as { whatsapp?: string } | undefined)?.whatsapp,
    );
    if (fromSite) return fromSite;

    const instances = await this.db
      .select({
        phone: whatsappInstances.phoneNumber,
        isDefault: whatsappInstances.isDefault,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId))
      .orderBy(desc(whatsappInstances.isDefault));
    for (const row of instances) {
      const digits = waDigits(row.phone);
      if (digits) return digits;
    }
    return null;
  }

  private async createLink(values: {
    organizationId: string;
    kind: MarketingLinkKind;
    phoneDigits: string;
    message: string;
    channel?: string | null;
    label?: string | null;
    socialPostId?: string | null;
    socialPostTargetId?: string | null;
  }): Promise<TrackedLink> {
    // Codes are random; retry the rare collision with an existing one.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newRefCode();
      const [row] = await this.db
        .insert(marketingLinks)
        .values({ ...values, code })
        .onConflictDoNothing()
        .returning({
          id: marketingLinks.id,
          code: marketingLinks.code,
          phoneDigits: marketingLinks.phoneDigits,
        });
      if (row) return { ...row, url: this.linkUrl(row.code) };
      if (values.socialPostTargetId) {
        // Lost a race with another publish of the same target: use its link.
        const existing = await this.linkForTarget(values.socialPostTargetId);
        if (existing) return existing;
      }
    }
    throw new Error('Could not create a tracked link');
  }

  private async linkForTarget(targetId: string): Promise<TrackedLink | null> {
    const [row] = await this.db
      .select({
        id: marketingLinks.id,
        code: marketingLinks.code,
        phoneDigits: marketingLinks.phoneDigits,
      })
      .from(marketingLinks)
      .where(eq(marketingLinks.socialPostTargetId, targetId));
    return row ? { ...row, url: this.linkUrl(row.code) } : null;
  }

  /**
   * The tracked link for one published post target, created once (a retry reuses it).
   * Null when the business has no WhatsApp number to send people to.
   */
  async linkForPostTarget(input: {
    organizationId: string;
    socialPostId: string;
    socialPostTargetId: string;
    channel: string;
    message: string;
    label?: string | null;
  }): Promise<TrackedLink | null> {
    const existing = await this.linkForTarget(input.socialPostTargetId);
    if (existing) return existing;
    const phoneDigits = await this.businessWhatsapp(input.organizationId);
    if (!phoneDigits) return null;
    return this.createLink({
      organizationId: input.organizationId,
      kind: 'social_post',
      phoneDigits,
      message: input.message,
      channel: input.channel,
      label: input.label ?? null,
      socialPostId: input.socialPostId,
      socialPostTargetId: input.socialPostTargetId,
    });
  }

  /**
   * G8.1: a tracked link for an offline campaign (its QR code). Null when the business has
   * no WhatsApp number yet.
   */
  async campaignLink(
    organizationId: string,
    label: string,
    message: string,
  ): Promise<TrackedLink | null> {
    const phoneDigits = await this.businessWhatsapp(organizationId);
    if (!phoneDigits) return null;
    return this.createLink({
      organizationId,
      kind: 'campaign',
      phoneDigits,
      message,
      channel: 'offline',
      label,
    });
  }

  /** G9.1: a tracked link for one blog post's WhatsApp button. Null without a WhatsApp number. */
  async blogLink(
    organizationId: string,
    label: string,
    message: string,
  ): Promise<TrackedLink | null> {
    const phoneDigits = await this.businessWhatsapp(organizationId);
    if (!phoneDigits) return null;
    return this.createLink({
      organizationId,
      kind: 'blog',
      phoneDigits,
      message,
      channel: 'blog',
      label: label.slice(0, 255),
    });
  }

  /** G9.5: the WhatsApp button of one local page ("… in Jaipur"). */
  async localLink(
    organizationId: string,
    label: string,
    message: string,
  ): Promise<TrackedLink | null> {
    const phoneDigits = await this.businessWhatsapp(organizationId);
    if (!phoneDigits) return null;
    return this.createLink({
      organizationId,
      kind: 'local',
      phoneDigits,
      message,
      channel: 'local',
      label: label.slice(0, 255),
    });
  }

  /** The org's website ref code (one per org), so site chats are attributed too. */
  async siteRefCode(organizationId: string): Promise<string> {
    const [existing] = await this.db
      .select({ code: marketingLinks.code })
      .from(marketingLinks)
      .where(
        and(
          eq(marketingLinks.organizationId, organizationId),
          eq(marketingLinks.kind, 'site'),
        ),
      )
      .limit(1);
    if (existing) return existing.code;
    const link = await this.createLink({
      organizationId,
      kind: 'site',
      phoneDigits: (await this.businessWhatsapp(organizationId)) ?? '',
      message: 'Website',
      channel: 'website',
      label: 'Website',
    });
    return link.code;
  }

  /**
   * The tracked link for the business's own (non-Leadhood) website, one per org (G7.2): its
   * WhatsApp button goes through it, so enquiries from that site are attributed too.
   * Null when the business has no WhatsApp number.
   */
  async ownWebsiteLink(
    organizationId: string,
    businessName: string | null,
  ): Promise<TrackedLink | null> {
    const [existing] = await this.db
      .select({
        id: marketingLinks.id,
        code: marketingLinks.code,
        phoneDigits: marketingLinks.phoneDigits,
      })
      .from(marketingLinks)
      .where(
        and(
          eq(marketingLinks.organizationId, organizationId),
          eq(marketingLinks.kind, 'manual'),
          eq(marketingLinks.channel, 'own_website'),
        ),
      )
      .limit(1);
    if (existing) return { ...existing, url: this.linkUrl(existing.code) };
    const phoneDigits = await this.businessWhatsapp(organizationId);
    if (!phoneDigits) return null;
    return this.createLink({
      organizationId,
      kind: 'manual',
      phoneDigits,
      message: businessName
        ? `Hi ${businessName}, I saw your website and would like to know more`
        : 'Hi, I saw your website and would like to know more',
      channel: 'own_website',
      label: 'Own website',
    });
  }

  /**
   * Count a click (once per visitor per hour) and return where to send the browser.
   * Null for an unknown code or a link without a number.
   */
  async click(
    code: string,
    visitor: { ip?: string | null; userAgent?: string | null },
  ): Promise<string | null> {
    const normalized = (code || '').toUpperCase();
    const [link] = await this.db
      .select()
      .from(marketingLinks)
      .where(eq(marketingLinks.code, normalized));
    if (!link?.phoneDigits) return null;

    const visitorKey = createHash('sha256')
      .update(`${visitor.ip || ''}|${visitor.userAgent || ''}`)
      .digest('hex')
      .slice(0, 24);
    let fresh = true;
    try {
      fresh = await this.redis.setIfNotExists(
        `mlink:click:${link.id}:${visitorKey}`,
        '1',
        CLICK_DEDUPE_SECONDS,
      );
    } catch (err) {
      this.logger.warn(`Click dedupe unavailable: ${(err as Error).message}`);
    }
    if (fresh) {
      await this.db
        .update(marketingLinks)
        .set({
          clicks: sql`${marketingLinks.clicks} + 1`,
          lastClickedAt: new Date(),
        })
        .where(eq(marketingLinks.id, link.id));
    }
    return whatsappRedirectUrl(link.phoneDigits, link.message, link.code);
  }

  /**
   * Called for every customer message as it is saved: when it carries a ref code of this
   * org's link and the lead isn't attributed yet, record the first touch. Never throws.
   */
  async attributeFromMessage(input: {
    organizationId: string;
    leadId: string | null | undefined;
    text: string | null | undefined;
    isNewLead: boolean;
  }): Promise<boolean> {
    try {
      if (!input.leadId) return false;
      const code = findRefCode(input.text);
      if (!code) return false;
      const [link] = await this.db
        .select({
          id: marketingLinks.id,
          channel: marketingLinks.channel,
          socialPostId: marketingLinks.socialPostId,
        })
        .from(marketingLinks)
        .where(
          and(
            eq(marketingLinks.code, code),
            eq(marketingLinks.organizationId, input.organizationId),
          ),
        );
      if (!link) return false;
      const inserted = await this.db
        .insert(marketingAttributions)
        .values({
          organizationId: input.organizationId,
          leadId: input.leadId,
          linkId: link.id,
          code,
          channel: link.channel,
          socialPostId: link.socialPostId,
          leadState: input.isNewLead ? 'new_lead' : 'returning',
        })
        .onConflictDoNothing()
        .returning({ id: marketingAttributions.id });
      return inserted.length > 0;
    } catch (err) {
      this.logger.warn(
        `Marketing attribution failed for lead ${input.leadId}: ${(err as Error).message}`,
      );
      return false;
    }
  }
}
