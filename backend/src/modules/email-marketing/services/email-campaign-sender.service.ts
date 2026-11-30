import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, gt, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailCampaignEvents,
  emailCampaignRecipients,
  emailCampaigns,
  type EmailBlock,
} from '../../../core/database/schema/email_marketing.js';
import { products } from '../../../core/database/schema/products.js';
import { EmailSenderService, type RecipientResult } from '../../email/services/email-sender.service.js';
import { firstProductImageUrl } from '../../broadcasts/utils/broadcast-normalize.util.js';
import { renderEmail, type RenderProduct } from '../utils/email-render.util.js';
import {
  batchAllowance,
  isPermanentFailure,
  listUnsubscribeHeaders,
  trackingUrls,
} from '../utils/email-delivery.util.js';
import { EMAIL_SUPPRESSION_CHECK, type EmailSuppressionCheck } from './email-suppression.port.js';
import { EmailMarketingSettingsService, type FromAddress } from './email-marketing-settings.service.js';
import { ColdEmailService } from './cold-email.service.js';
import {
  COLD_STOP_REASONS,
  GUARD_WINDOW,
  coldSendingOn,
  contentForStep,
  guardTrip,
  msUntilWindow,
  nextStepAt,
  startOfLocalDay,
} from '../utils/cold-email.util.js';

export type BatchResult = {
  sent: number;
  failed: number;
  remaining: number;
  allowance: number;
  stopped: boolean;
  /** Cold campaigns: come back after this long (outside the window, cap reached, follow-ups waiting). */
  waitMs?: number;
};

/** Longest wait between two checks of a cold campaign. */
const COLD_MAX_WAIT_MS = 3_600_000;

export type SendableContent = {
  subject: string;
  preheader: string;
  blocks: EmailBlock[];
};

export type OneMail = {
  organizationId: string;
  content: SendableContent;
  from: FromAddress;
  fromName?: string | null;
  replyTo?: string | null;
  to: { email: string; name?: string | null };
  merge: Record<string, string>;
  /** Recipient token: tracking + unsubscribe links. Absent for test sends (no tracking). */
  token?: string | null;
  campaignId?: string | null;
  test?: boolean;
};

/**
 * Renders and sends campaign mail through EmailSenderService, so it uses whatever transport is
 * configured (direct, relay, or the SES mode of workstream A). One recipient per mail: the
 * unsubscribe link and tracking are personal.
 */
@Injectable()
export class EmailCampaignSenderService {
  private readonly logger = new Logger(EmailCampaignSenderService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sender: EmailSenderService,
    private readonly settings: EmailMarketingSettingsService,
    @Inject(EMAIL_SUPPRESSION_CHECK)
    private readonly suppression: EmailSuppressionCheck,
    @Optional() private readonly cold?: ColdEmailService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Product cards for the `products` blocks (name, first photo, price). */
  async productsFor(organizationId: string, blocks: EmailBlock[]): Promise<Record<string, RenderProduct>> {
    const ids = [...new Set(blocks.filter((b) => b.type === 'products').flatMap((b) => (b.productIds as string[]) || []))];
    if (!ids.length) return {};
    const rows = await this.db
      .select({ id: products.id, name: products.name, images: products.images, basePrice: products.basePrice, currency: products.currency, unit: products.unit })
      .from(products)
      .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids), isNull(products.deletedAt)));
    const out: Record<string, RenderProduct> = {};
    for (const p of rows) {
      const price = Number(p.basePrice);
      out[p.id] = {
        name: p.name,
        imageUrl: firstProductImageUrl(p.images),
        price: price > 0 ? `${p.currency === 'INR' ? '₹' : `${p.currency} `}${price.toLocaleString('en-IN')}${p.unit ? ` / ${p.unit}` : ''}` : null,
      };
    }
    return out;
  }

  async render(mail: OneMail, products: Record<string, RenderProduct>) {
    const s = await this.settings.get(mail.organizationId);
    const urls = mail.token ? trackingUrls(mail.token) : null;
    const merge = { ...mail.merge, unsubscribe_url: urls?.unsubscribePageUrl || mail.merge.unsubscribe_url || '' };
    return {
      urls,
      rendered: renderEmail({
        subject: mail.content.subject,
        preheader: mail.content.preheader,
        blocks: mail.content.blocks,
        footer: { businessName: s.businessName, postalAddress: s.postalAddress, note: s.footerNote },
        merge,
        products,
        track: urls && !mail.test ? { clickUrl: urls.clickUrl, openPixelUrl: urls.openPixelUrl } : undefined,
      }),
    };
  }

  async sendOne(mail: OneMail, products?: Record<string, RenderProduct>): Promise<{ ok: boolean; messageId: string | null; result?: RecipientResult; error?: string }> {
    const { urls, rendered } = await this.render(mail, products || (await this.productsFor(mail.organizationId, mail.content.blocks)));
    const headers: Record<string, string> = urls ? listUnsubscribeHeaders(urls.unsubscribeApiUrl) : {};
    if (mail.campaignId) headers['X-Leadhood-Campaign'] = mail.campaignId;
    try {
      const res = await this.sender.send({
        from: { address: mail.from.address, name: mail.fromName || mail.from.displayName || null },
        to: [{ address: mail.to.email, name: mail.to.name || null }],
        replyTo: mail.replyTo ? { address: mail.replyTo } : null,
        subject: mail.test ? `[Test] ${rendered.subject}` : rendered.subject,
        text: rendered.text,
        html: rendered.html,
        headers,
      });
      const r = res.results[0];
      return { ok: res.ok, messageId: res.messageId, result: r, error: r && !r.ok ? r.error : undefined };
    } catch (err: any) {
      return { ok: false, messageId: null, error: err?.message || String(err) };
    }
  }

  /**
   * One throttled batch of a sending campaign. Returns what is left so the worker knows when to
   * come back. Rows are claimed with SKIP LOCKED, so two workers never send the same row.
   */
  async sendBatch(organizationId: string, campaignId: string): Promise<BatchResult> {
    const [campaign] = await this.db
      .select()
      .from(emailCampaigns)
      .where(and(eq(emailCampaigns.id, campaignId), eq(emailCampaigns.organizationId, organizationId)));
    if (!campaign || campaign.status !== 'sending') return { sent: 0, failed: 0, remaining: 0, allowance: 0, stopped: true };
    const s = await this.settings.get(organizationId);
    const from = campaign.fromAddressId
      ? (await this.settings.listFromAddresses(organizationId)).find((a) => a.id === campaign.fromAddressId)
      : undefined;
    if (!from) {
      await this.db
        .update(emailCampaigns)
        .set({ status: 'paused', lastError: 'The sender address is no longer ready to send. Pick another and resume.', updatedAt: new Date() })
        .where(eq(emailCampaigns.id, campaignId));
      return { sent: 0, failed: 0, remaining: 0, allowance: 0, stopped: true };
    }
    const cold = campaign.kind === 'cold';
    let coldLeft = Number.POSITIVE_INFINITY;
    if (cold) {
      // Cold mail: the server switch and the org's switch first; nothing goes out without both.
      const stop = !coldSendingOn() ? COLD_STOP_REASONS.sendingOff : !s.coldEnabled || !this.cold ? COLD_STOP_REASONS.notEnabled : null;
      if (stop) {
        await this.pauseWith(campaignId, stop);
        return { sent: 0, failed: 0, remaining: 0, allowance: 0, stopped: true };
      }
      await this.promoteFollowups(campaignId);
      const tz = await this.cold!.timezoneOf(organizationId);
      const now = new Date();
      const wait = msUntilWindow(now, tz);
      if (wait > 0) {
        return { sent: 0, failed: 0, remaining: await this.remaining(campaignId, true), allowance: 0, stopped: false, waitMs: Math.min(wait, COLD_MAX_WAIT_MS) };
      }
      const today = await this.cold!.leftToday(organizationId, from.id, tz, now);
      if (today.left <= 0) {
        const tomorrow = new Date(startOfLocalDay(now, tz).getTime() + 86_400_000);
        const waitMs = tomorrow.getTime() - now.getTime() + msUntilWindow(tomorrow, tz);
        return { sent: 0, failed: 0, remaining: await this.remaining(campaignId, true), allowance: 0, stopped: false, waitMs: Math.min(waitMs, COLD_MAX_WAIT_MS) };
      }
      coldLeft = today.left;
    }
    const [{ n: sentLastMinute }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.organizationId, organizationId), gt(emailCampaignRecipients.sentAt, new Date(Date.now() - 60_000))));
    const allowance = Math.min(batchAllowance(s.sendRatePerMinute, sentLastMinute), coldLeft);
    let sent = 0;
    let failed = 0;
    if (allowance > 0) {
      const claimed: any = await this.db.execute(sql`
        update email_campaign_recipients set status = 'sending'
        where id in (
          select id from email_campaign_recipients
          where campaign_id = ${campaignId} and status = 'pending'
          order by created_at limit ${allowance}
          for update skip locked
        )
        returning id, email, name, token, merge_data, lead_id, step`);
      const rows: any[] = Array.isArray(claimed) ? claimed : claimed?.rows || [];
      const productCards = await this.productsFor(organizationId, campaign.blocks);
      const content = { subject: campaign.subject, preheader: campaign.preheader, blocks: campaign.blocks };
      for (const r of rows) {
        const step = Number(r.step) || 0;
        const out = await this.sendOne(
          {
            organizationId,
            content: cold ? contentForStep(campaign, step) : content,
            from,
            fromName: campaign.fromName,
            replyTo: campaign.replyTo,
            to: { email: r.email, name: r.name },
            merge: r.merge_data || {},
            token: r.token,
            campaignId,
          },
          productCards,
        );
        if (out.ok) {
          sent++;
          const at = new Date();
          await this.db
            .update(emailCampaignRecipients)
            .set({
              status: 'sent',
              sentAt: at,
              messageId: out.messageId,
              error: null,
              ...(cold ? { nextStepAt: nextStepAt(at, step, campaign.steps || []) } : {}),
            })
            .where(eq(emailCampaignRecipients.id, r.id));
        } else {
          failed++;
          const hard = isPermanentFailure(out.result || { error: out.error });
          await this.db
            .update(emailCampaignRecipients)
            .set({ status: 'failed', error: (out.error || 'failed').slice(0, 500), bouncedAt: hard ? new Date() : null, messageId: out.messageId })
            .where(eq(emailCampaignRecipients.id, r.id));
          if (hard) await this.suppression.record(organizationId, r.email, 'bounce', out.error);
        }
      }
    }
    if (cold && sent > 0) {
      await this.cold!.markWarmupStarted(from.id);
      const trip = await this.guard(campaignId);
      if (trip) {
        await this.pauseWith(campaignId, COLD_STOP_REASONS[trip]);
        this.logger.warn(`Cold campaign ${campaignId} paused: ${trip}`);
        return { sent, failed, remaining: await this.remaining(campaignId, true), allowance, stopped: true };
      }
    }
    const remaining = await this.remaining(campaignId, cold);
    if (!remaining) {
      await this.db
        .update(emailCampaigns)
        .set({ status: 'sent', completedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(emailCampaigns.id, campaignId), eq(emailCampaigns.status, 'sending')));
    }
    if (sent || failed) this.logger.log(`Campaign ${campaignId}: sent ${sent}, failed ${failed}, ${remaining} left`);
    const waitMs = cold && remaining ? await this.coldWait(campaignId) : undefined;
    return { sent, failed, remaining, allowance, stopped: false, ...(waitMs !== undefined ? { waitMs } : {}) };
  }

  private async pauseWith(campaignId: string, reason: string) {
    await this.db
      .update(emailCampaigns)
      .set({ status: 'paused', lastError: reason, updatedAt: new Date() })
      .where(eq(emailCampaigns.id, campaignId));
  }

  /** Who may still get a follow-up: no reply, no unsubscribe, no bounce. */
  private followupOpen(campaignId: string) {
    return and(
      eq(emailCampaignRecipients.campaignId, campaignId),
      isNotNull(emailCampaignRecipients.nextStepAt),
      isNull(emailCampaignRecipients.repliedAt),
      isNull(emailCampaignRecipients.unsubscribedAt),
      isNull(emailCampaignRecipients.bouncedAt),
    );
  }

  /** Follow-ups that are due go back in the queue as the next step. */
  private async promoteFollowups(campaignId: string) {
    await this.db
      .update(emailCampaignRecipients)
      .set({ status: 'pending', step: sql`${emailCampaignRecipients.step} + 1`, nextStepAt: null })
      .where(and(this.followupOpen(campaignId), lte(emailCampaignRecipients.nextStepAt, new Date())));
  }

  /** Mails still to go: queued ones, and for cold campaigns the follow-ups still waiting. */
  private async remaining(campaignId: string, cold: boolean): Promise<number> {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, campaignId), inArray(emailCampaignRecipients.status, ['pending', 'sending'])));
    if (!cold) return Number(n);
    const [{ w }] = await this.db
      .select({ w: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .where(this.followupOpen(campaignId));
    return Number(n) + Number(w);
  }

  /** Cold: soon when mail is queued, else when the first waiting follow-up is due (at most an hour). */
  private async coldWait(campaignId: string): Promise<number> {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, campaignId), eq(emailCampaignRecipients.status, 'pending')));
    if (Number(n) > 0) return 5_000;
    const [{ due }] = await this.db
      .select({ due: sql<string | null>`min(${emailCampaignRecipients.nextStepAt})` })
      .from(emailCampaignRecipients)
      .where(this.followupOpen(campaignId));
    const ms = due ? new Date(due).getTime() - Date.now() : COLD_MAX_WAIT_MS;
    return Math.min(COLD_MAX_WAIT_MS, Math.max(60_000, ms));
  }

  /** Spam reports and bounces among the campaign's last 200 sends. */
  private async guard(campaignId: string) {
    const last: any = await this.db.execute(sql`
      select count(*)::int as sent, count(bounced_at)::int as bounced from (
        select bounced_at from email_campaign_recipients
        where campaign_id = ${campaignId} and sent_at is not null
        order by sent_at desc limit ${GUARD_WINDOW}
      ) t`);
    const row = (Array.isArray(last) ? last : last?.rows || [])[0] || { sent: 0, bounced: 0 };
    const [{ c }] = await this.db
      .select({ c: sql<number>`count(*)::int` })
      .from(emailCampaignEvents)
      .where(and(eq(emailCampaignEvents.campaignId, campaignId), eq(emailCampaignEvents.type, 'complaint')));
    return guardTrip({ sent: Number(row.sent), bounced: Number(row.bounced), complaints: Number(c) });
  }
}
