import { Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAudiences,
  emailCampaignEvents,
  emailCampaignRecipients,
  emailCampaigns,
} from '../../../core/database/schema/email_marketing.js';
import { leadActivities } from '../../../core/database/schema/leads.js';
import { normalizeEmailAddress, unwrapMessageId } from '../../email/utils/email-address.util.js';
import { fillMergeFields } from '../utils/merge-fields.util.js';
import { isMachineOpen, isRecipientToken, publicAppBase } from '../utils/email-delivery.util.js';
import { EmailAudiencesService } from './email-audiences.service.js';
import { prospectReplyChannel } from '../utils/prospect-reply-channel.util.js';
import { EmailMarketingSettingsService } from './email-marketing-settings.service.js';

/** Public, unauthenticated side of campaigns: open pixel, click redirect, unsubscribe; plus replies. */
@Injectable()
export class EmailTrackingService {
  private readonly logger = new Logger(EmailTrackingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly audiences: EmailAudiencesService,
    private readonly settings: EmailMarketingSettingsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async recipient(token: string) {
    if (!isRecipientToken(token)) return null;
    const [row] = await this.db
      .select({
        id: emailCampaignRecipients.id,
        campaignId: emailCampaignRecipients.campaignId,
        organizationId: emailCampaignRecipients.organizationId,
        leadId: emailCampaignRecipients.leadId,
        email: emailCampaignRecipients.email,
        mergeData: emailCampaignRecipients.mergeData,
        clickedAt: emailCampaignRecipients.clickedAt,
        unsubscribedAt: emailCampaignRecipients.unsubscribedAt,
        campaignName: emailCampaigns.name,
        links: emailCampaigns.links,
      })
      .from(emailCampaignRecipients)
      .innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignRecipients.campaignId))
      .where(eq(emailCampaignRecipients.token, token));
    return row || null;
  }

  private async timeline(organizationId: string, leadId: string | null, description: string, metadata: Record<string, unknown>) {
    if (!leadId) return;
    try {
      await this.db.insert(leadActivities).values({ organizationId, leadId, type: 'email_campaign', description, metadata, via: 'email' });
    } catch (err: any) {
      this.logger.warn(`Lead timeline write failed: ${err?.message || err}`);
    }
  }

  async open(token: string, userAgent?: string): Promise<void> {
    const r = await this.recipient(token);
    if (!r) return;
    const machine = isMachineOpen(userAgent);
    await this.db.insert(emailCampaignEvents).values({ campaignId: r.campaignId, recipientId: r.id, organizationId: r.organizationId, type: 'open', machine });
    if (machine) return;
    await this.db
      .update(emailCampaignRecipients)
      .set({ openCount: sql`${emailCampaignRecipients.openCount} + 1`, openedAt: sql`coalesce(${emailCampaignRecipients.openedAt}, now())` })
      .where(eq(emailCampaignRecipients.id, r.id));
  }

  /** Where a click goes (null = unknown token / link: the caller sends people to the app home). */
  async click(token: string, index: number): Promise<string | null> {
    const r = await this.recipient(token);
    if (!r) return null;
    const raw = (r.links || [])[index];
    if (typeof raw !== 'string') return null;
    const url = fillMergeFields(raw, { ...(r.mergeData || {}), unsubscribe_url: '' });
    if (!/^https?:\/\//i.test(url)) return null;
    await this.db.insert(emailCampaignEvents).values({ campaignId: r.campaignId, recipientId: r.id, organizationId: r.organizationId, type: 'click', url: raw.slice(0, 2000) });
    await this.db
      .update(emailCampaignRecipients)
      .set({
        clickCount: sql`${emailCampaignRecipients.clickCount} + 1`,
        clickedAt: sql`coalesce(${emailCampaignRecipients.clickedAt}, now())`,
        // A click proves the mail was opened (images may be blocked).
        openedAt: sql`coalesce(${emailCampaignRecipients.openedAt}, now())`,
      })
      .where(eq(emailCampaignRecipients.id, r.id));
    if (!r.clickedAt) {
      await this.timeline(r.organizationId, r.leadId, `Clicked a link in the email campaign "${r.campaignName}"`, {
        event: 'click',
        campaignId: r.campaignId,
        url: url.slice(0, 500),
      });
    }
    return url;
  }

  /** What the public unsubscribe page shows. */
  async unsubscribeInfo(token: string) {
    const r = await this.recipient(token);
    if (!r) return { valid: false as const };
    const s = await this.settings.get(r.organizationId);
    const [local, domain] = r.email.split('@');
    return {
      valid: true as const,
      businessName: s.businessName,
      email: `${local.slice(0, 2)}${'•'.repeat(Math.max(1, local.length - 2))}@${domain}`,
      unsubscribed: !!r.unsubscribedAt,
    };
  }

  async unsubscribe(token: string, source: 'unsubscribe_link' | 'one_click', reason?: string) {
    const r = await this.recipient(token);
    if (!r) return { ok: false };
    await this.audiences.setPreference({ organizationId: r.organizationId, userId: null, role: 'system' }, r.email, 'unsubscribed', source, {
      campaignId: r.campaignId,
      reason,
    });
    if (!r.unsubscribedAt) {
      await this.db.update(emailCampaignRecipients).set({ unsubscribedAt: new Date() }).where(eq(emailCampaignRecipients.id, r.id));
      await this.db.insert(emailCampaignEvents).values({ campaignId: r.campaignId, recipientId: r.id, organizationId: r.organizationId, type: 'unsubscribe' });
      await this.timeline(r.organizationId, r.leadId, `Unsubscribed from marketing emails (campaign "${r.campaignName}")`, {
        event: 'unsubscribe',
        campaignId: r.campaignId,
      });
    }
    return { ok: true };
  }

  /**
   * An inbound mail answered a campaign mail (In-Reply-To / References carry our Message-ID).
   * Called by the inbound pipeline; returns true when it matched a campaign recipient.
   */
  async recordReply(input: { organizationId?: string | null; inReplyTo?: string | null; references?: string[]; from?: string | null; snippet?: string | null }): Promise<boolean> {
    const ids = [input.inReplyTo, ...(input.references || [])]
      .filter((v): v is string => !!v)
      .map((v) => unwrapMessageId(v))
      .slice(0, 20);
    if (!ids.length) return false;
    const conds = [sql`${emailCampaignRecipients.messageId} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`];
    if (input.organizationId) conds.push(eq(emailCampaignRecipients.organizationId, input.organizationId));
    const [r] = await this.db
      .select({
        id: emailCampaignRecipients.id,
        campaignId: emailCampaignRecipients.campaignId,
        organizationId: emailCampaignRecipients.organizationId,
        leadId: emailCampaignRecipients.leadId,
        email: emailCampaignRecipients.email,
        repliedAt: emailCampaignRecipients.repliedAt,
        campaignName: emailCampaigns.name,
        prospectListId: emailAudiences.prospectListId,
      })
      .from(emailCampaignRecipients)
      .innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignRecipients.campaignId))
      .leftJoin(emailAudiences, eq(emailAudiences.id, emailCampaigns.audienceId))
      .where(and(...conds))
      .limit(1);
    if (!r) return false;
    const from = normalizeEmailAddress(input.from || '');
    if (from && from !== r.email) this.logger.log(`Campaign reply from ${from} to a mail sent to ${r.email}`);
    await this.db.insert(emailCampaignEvents).values({ campaignId: r.campaignId, recipientId: r.id, organizationId: r.organizationId, type: 'reply' });
    if (!r.repliedAt) {
      await this.db.update(emailCampaignRecipients).set({ repliedAt: new Date() }).where(and(eq(emailCampaignRecipients.id, r.id), isNull(emailCampaignRecipients.repliedAt)));
      // A cold email to a Prospecting list: the person who answered becomes a lead.
      if (!r.leadId && r.prospectListId) {
        try {
          const leadId = await prospectReplyChannel.emit({
            organizationId: r.organizationId,
            prospectListId: r.prospectListId,
            email: r.email,
            campaignName: r.campaignName,
            snippet: (input.snippet || '').slice(0, 300),
          });
          if (leadId) {
            r.leadId = leadId;
            await this.db.update(emailCampaignRecipients).set({ leadId }).where(eq(emailCampaignRecipients.id, r.id));
          }
        } catch (err: any) {
          this.logger.warn(`Prospect reply to lead failed: ${err?.message || err}`);
        }
      }
      await this.timeline(r.organizationId, r.leadId, `Replied to the email campaign "${r.campaignName}"`, {
        event: 'reply',
        campaignId: r.campaignId,
        snippet: (input.snippet || '').slice(0, 300),
      });
    }
    return true;
  }

  unsubscribePageUrl(token: string) {
    return `${publicAppBase()}/unsubscribe/${encodeURIComponent(token)}`;
  }
}
