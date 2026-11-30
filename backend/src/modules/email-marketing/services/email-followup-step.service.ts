import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailCampaignRecipients,
  emailCampaigns,
} from '../../../core/database/schema/email_marketing.js';
import { followupCampaigns, leads } from '../../../core/database/schema/leads.js';
import { normalizeEmailAddress } from '../../email/utils/email-address.util.js';
import { collectLinks } from '../utils/email-render.util.js';
import { mergeDataFor } from '../utils/merge-fields.util.js';
import { newRecipientToken } from '../utils/email-delivery.util.js';
import { EmailTemplatesService } from './email-templates.service.js';
import { EmailAudiencesService } from './email-audiences.service.js';
import { EmailCampaignSenderService } from './email-campaign-sender.service.js';
import { EmailMarketingSettingsService } from './email-marketing-settings.service.js';
import { EMAIL_SUPPRESSION_CHECK, type EmailSuppressionCheck } from './email-suppression.port.js';

/**
 * The email step of a follow-up campaign: one template mail to one lead, with the same consent,
 * suppression, footer, unsubscribe and tracking as a campaign. Each follow-up campaign gets one
 * email campaign row (goal `followup_campaign:<id>`) that holds its recipients and report.
 */
@Injectable()
export class EmailFollowupStepService {
  constructor(
    private readonly database: DatabaseService,
    private readonly templates: EmailTemplatesService,
    private readonly audiences: EmailAudiencesService,
    private readonly sender: EmailCampaignSenderService,
    private readonly settings: EmailMarketingSettingsService,
    @Inject(EMAIL_SUPPRESSION_CHECK)
    private readonly suppression: EmailSuppressionCheck,
  ) {}

  private get db() {
    return this.database.db;
  }

  async send(p: { organizationId: string; leadId: string; followupCampaignId: string; emailTemplateId: string | null }): Promise<{ ok: boolean; outcome: string }> {
    if (!p.emailTemplateId) return { ok: false, outcome: 'email_no_template' };
    const [lead] = await this.db
      .select({ name: leads.name, email: leads.email, phone: leads.phone, company: leads.company })
      .from(leads)
      .where(and(eq(leads.id, p.leadId), eq(leads.organizationId, p.organizationId)));
    const email = normalizeEmailAddress(lead?.email);
    if (!lead || !email) return { ok: false, outcome: 'email_no_address' };
    const { unsubscribed, subscribed } = await this.audiences.preferences(p.organizationId, [email]);
    if (unsubscribed.has(email)) return { ok: false, outcome: 'email_unsubscribed' };
    if ((await this.suppression.suppressed(p.organizationId, [email])).has(email)) return { ok: false, outcome: 'email_suppressed' };
    const s = await this.settings.get(p.organizationId);
    if (s.consentMode === 'opt_in_only' && !subscribed.has(email)) return { ok: false, outcome: 'email_no_consent' };
    if (!s.postalAddress.trim() || !s.businessName.trim()) return { ok: false, outcome: 'email_no_footer_address' };
    const fromList = await this.settings.listFromAddresses(p.organizationId);
    const from = fromList.find((a) => a.id === s.defaultFromAddressId) || fromList[0];
    if (!from) return { ok: false, outcome: 'email_no_sender' };
    const template = await this.templates.get(p.organizationId, p.emailTemplateId).catch(() => null);
    if (!template || !template.blocks.length || !template.subject.trim()) return { ok: false, outcome: 'email_template_empty' };

    const holder = await this.holderCampaign(p.organizationId, p.followupCampaignId, from.id);
    // The holder carries the template as it was sent last, so click links resolve.
    await this.db
      .update(emailCampaigns)
      .set({ subject: template.subject, preheader: template.preheader, blocks: template.blocks, links: collectLinks(template.blocks), templateId: template.id, updatedAt: new Date() })
      .where(eq(emailCampaigns.id, holder.id));
    const mergeData = mergeDataFor({ name: lead.name, email, phone: lead.phone, company: lead.company, businessName: s.businessName });
    const [existing] = await this.db
      .select({ id: emailCampaignRecipients.id, token: emailCampaignRecipients.token })
      .from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, holder.id), eq(emailCampaignRecipients.email, email)));
    const token = existing?.token || newRecipientToken();
    const out = await this.sender.sendOne({
      organizationId: p.organizationId,
      content: template,
      from,
      to: { email, name: lead.name },
      merge: mergeData,
      token,
      campaignId: holder.id,
    });
    const values = {
      status: (out.ok ? 'sent' : 'failed') as 'sent' | 'failed',
      sentAt: out.ok ? new Date() : null,
      messageId: out.messageId,
      error: out.ok ? null : (out.error || 'failed').slice(0, 500),
      mergeData,
    };
    if (existing) {
      await this.db.update(emailCampaignRecipients).set(values).where(eq(emailCampaignRecipients.id, existing.id));
    } else {
      await this.db
        .insert(emailCampaignRecipients)
        .values({ campaignId: holder.id, organizationId: p.organizationId, leadId: p.leadId, email, name: lead.name, token, ...values })
        .onConflictDoNothing();
    }
    return out.ok ? { ok: true, outcome: 'email_sent' } : { ok: false, outcome: 'email_failed' };
  }

  private async holderCampaign(organizationId: string, followupCampaignId: string, fromAddressId: string) {
    const goal = `followup_campaign:${followupCampaignId}`;
    const [found] = await this.db
      .select({ id: emailCampaigns.id })
      .from(emailCampaigns)
      .where(and(eq(emailCampaigns.organizationId, organizationId), eq(emailCampaigns.goal, goal)))
      .limit(1);
    if (found) return found;
    const [fc] = await this.db.select({ name: followupCampaigns.name }).from(followupCampaigns).where(eq(followupCampaigns.id, followupCampaignId));
    const [row] = await this.db
      .insert(emailCampaigns)
      .values({
        organizationId,
        name: `Follow-up: ${fc?.name || 'campaign'}`.slice(0, 255),
        goal,
        // Never picked up by the campaign worker: it only sends `sending` campaigns.
        status: 'sent',
        fromAddressId,
        startedAt: new Date(),
      })
      .returning({ id: emailCampaigns.id });
    return row;
  }
}
