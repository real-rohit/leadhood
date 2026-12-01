import { BadRequestException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiCreditTopups } from '../../../core/database/schema/ai_credits.js';
import { organizations } from '../../../core/database/schema/index.js';
import { billingCurrencyOf, formatMoney, type BillingCurrency } from '../../billing/billing-currency.util.js';
import { razorpayRequest, RazorpayError } from '../../billing/razorpay.client.js';
import { GST_RATE } from '../../billing/billing-plans.js';
import { AiCreditsService } from './ai-credits.service.js';
import { AiPlatformService } from './ai-platform.service.js';

type PaymentLink = { id: string; short_url?: string; status?: string; amount_paid?: number; notes?: Record<string, string> };

/** Event BillingService emits for every Razorpay payment_link.* webhook. */
export const RAZORPAY_PAYMENT_LINK_EVENT = 'razorpay.payment_link';

/**
 * AI credit top-up packs (Settings → Plan & Billing → Buy credits). Paid with a Razorpay payment
 * link; credits are added when Razorpay says it is paid (webhook, or the page's "I have paid"
 * check). Adding is idempotent on the payment link, so a webhook retry never adds twice.
 */
@Injectable()
export class AiTopupsService {
  private readonly logger = new Logger(AiTopupsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly credits: AiCreditsService,
    private readonly platform: AiPlatformService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** INR (India, GST added) or USD (every other country, no GST added). */
  private async currencyOf(organizationId: string): Promise<BillingCurrency> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return billingCurrencyOf((org?.settings || {}) as Record<string, any>);
  }

  /** The packs on sale in a currency: price in its main unit and what is charged in its smallest unit. */
  private async packList(currency: BillingCurrency) {
    const s = await this.platform.credits();
    return currency === 'USD'
      ? s.topupPacksUsd.map((p) => ({ id: p.id, credits: p.credits, price: p.priceUsd, amountMinor: Math.round(p.priceUsd * 100) }))
      : s.topupPacks.map((p) => ({
          id: p.id,
          credits: p.credits,
          price: p.priceInr,
          amountMinor: Math.round(p.priceInr * 100 * (1 + GST_RATE)),
        }));
  }

  /** Packs the org may buy now (empty when its plan must upgrade first). */
  async packsFor(organizationId: string) {
    const s = await this.platform.credits();
    const status = await this.credits.status(organizationId);
    const allowed = s.topupPlans.includes(status.plan);
    const currency = await this.currencyOf(organizationId);
    return {
      allowed,
      plan: status.plan,
      currency,
      validityDays: s.topupValidityDays,
      packs: (await this.packList(currency)).map((p) => ({
        id: p.id,
        credits: p.credits,
        price: p.price,
        /** The amount charged: with 18% GST in rupees, the plain price in US dollars. */
        priceWithGst: p.amountMinor / 100,
      })),
    };
  }

  async list(organizationId: string) {
    return this.db.db
      .select({
        id: aiCreditTopups.id,
        packId: aiCreditTopups.packId,
        credits: aiCreditTopups.credits,
        creditsLeft: aiCreditTopups.creditsLeft,
        priceInr: aiCreditTopups.priceInr,
        currency: aiCreditTopups.currency,
        status: aiCreditTopups.status,
        shortUrl: aiCreditTopups.shortUrl,
        paidAt: aiCreditTopups.paidAt,
        expiresAt: aiCreditTopups.expiresAt,
        createdAt: aiCreditTopups.createdAt,
      })
      .from(aiCreditTopups)
      .where(eq(aiCreditTopups.organizationId, organizationId))
      .orderBy(desc(aiCreditTopups.createdAt))
      .limit(50);
  }

  /** A Razorpay payment link for one pack. */
  async create(organizationId: string, packId: unknown, userId: string | null) {
    const s = await this.platform.credits();
    const { allowed, plan, currency } = await this.packsFor(organizationId);
    const packs = await this.packList(currency);
    const pack = packs.find((p) => p.id === packId);
    if (!pack) throw new BadRequestException(`Unknown pack. Choose one of: ${packs.map((p) => p.id).join(', ')}`);
    if (!allowed) {
      throw new BadRequestException(
        `Credit packs are for the ${s.topupPlans.join(' / ')} plan. Upgrade your plan (now ${plan}) to get more credits every month.`,
      );
    }
    const amountPaise = pack.amountMinor;
    const [row] = await this.db.db
      .insert(aiCreditTopups)
      .values({
        organizationId,
        packId: pack.id,
        credits: pack.credits.toFixed(4),
        creditsLeft: pack.credits.toFixed(4),
        priceInr: pack.price,
        amountPaise,
        currency,
        status: 'pending',
        createdBy: userId,
      })
      .returning({ id: aiCreditTopups.id });
    const base = (process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '');
    let link: PaymentLink;
    try {
      link = await razorpayRequest<PaymentLink>('POST', '/payment_links', {
        amount: amountPaise,
        currency,
        description:
          currency === 'INR'
            ? `Leadhood AI credits: ${pack.credits} credits (includes 18% GST)`
            : `Leadhood AI credits: ${pack.credits} credits (${formatMoney(pack.price, currency)})`,
        notes: { kind: 'ai_topup', organizationId, topupId: row.id, packId: pack.id, currency },
        callback_url: `${base}/dashboard/settings/billing?topup=${row.id}`,
        callback_method: 'get',
        reminder_enable: false,
      });
    } catch (e) {
      await this.db.db.update(aiCreditTopups).set({ status: 'cancelled' }).where(eq(aiCreditTopups.id, row.id));
      if (e instanceof RazorpayError) {
        throw e.status === 503 ? new ServiceUnavailableException(e.message) : new BadRequestException(`Razorpay: ${e.message}`);
      }
      throw e;
    }
    await this.db.db
      .update(aiCreditTopups)
      .set({ razorpayLinkId: link.id, shortUrl: link.short_url ?? null })
      .where(eq(aiCreditTopups.id, row.id));
    return {
      topupId: row.id,
      paymentLink: link.short_url ?? null,
      credits: pack.credits,
      currency,
      amountWithGst: amountPaise / 100,
    };
  }

  /** "I have paid": asks Razorpay for the link's status and adds the credits when it is paid. */
  async refresh(organizationId: string, topupId: string) {
    const [row] = await this.db.db
      .select()
      .from(aiCreditTopups)
      .where(and(eq(aiCreditTopups.id, topupId), eq(aiCreditTopups.organizationId, organizationId)));
    if (!row) throw new NotFoundException('Top-up not found');
    if (row.status === 'pending' && row.razorpayLinkId) {
      const link = await razorpayRequest<PaymentLink & { payments?: Array<{ payment_id: string; status: string }> }>(
        'GET',
        `/payment_links/${row.razorpayLinkId}`,
      ).catch(() => null);
      if (link?.status === 'paid') {
        const paymentId = link.payments?.find((p) => p.status === 'captured')?.payment_id ?? null;
        await this.markPaid(row.razorpayLinkId, paymentId);
      }
    }
    const [after] = await this.db.db.select().from(aiCreditTopups).where(eq(aiCreditTopups.id, topupId));
    return { status: after.status, credits: Number(after.credits), paidAt: after.paidAt };
  }

  /** Razorpay webhook (payment_link.paid). Returns true when credits were added now. */
  async markPaid(linkId: string, paymentId: string | null): Promise<boolean> {
    const s = await this.platform.credits();
    const expiresAt = new Date(Date.now() + s.topupValidityDays * 24 * 3600 * 1000);
    const updated = await this.db.db
      .update(aiCreditTopups)
      .set({ status: 'paid', paidAt: new Date(), expiresAt, razorpayPaymentId: paymentId })
      .where(and(eq(aiCreditTopups.razorpayLinkId, linkId), eq(aiCreditTopups.status, 'pending')))
      .returning({
        organizationId: aiCreditTopups.organizationId,
        credits: aiCreditTopups.credits,
        amountPaise: aiCreditTopups.amountPaise,
        currency: aiCreditTopups.currency,
      });
    if (!updated.length) return false;
    if (paymentId) {
      // GST tax invoice + email (BillingInvoicesService); never blocks the credits.
      try {
        this.events?.emit('billing.payment.captured', {
          organizationId: updated[0].organizationId,
          paymentId,
          amountPaise: Number(updated[0].amountPaise),
          currency: updated[0].currency === 'USD' ? 'USD' : 'INR',
          kind: 'topup',
          description: `Leadhood AI credits top-up, ${Number(updated[0].credits).toLocaleString('en-IN')} credits`,
        });
      } catch (e: any) {
        this.logger.warn(`Invoice event failed for top-up payment ${paymentId}: ${e.message}`);
      }
    }
    await this.credits.invalidate(updated[0].organizationId);
    this.logger.log(`AI top-up paid: org ${updated[0].organizationId} +${updated[0].credits} credits (link ${linkId})`);
    return true;
  }

  @OnEvent(RAZORPAY_PAYMENT_LINK_EVENT, { async: true, promisify: true })
  async onPaymentLink(payload: any) {
    const link = payload?.payload?.payment_link?.entity as PaymentLink | undefined;
    if (!link?.id || link.notes?.kind !== 'ai_topup') return;
    if (payload?.event === 'payment_link.paid' || link.status === 'paid') {
      await this.markPaid(link.id, payload?.payload?.payment?.entity?.id ?? null);
    } else if (payload?.event === 'payment_link.cancelled' || payload?.event === 'payment_link.expired') {
      await this.db.db
        .update(aiCreditTopups)
        .set({ status: 'cancelled' })
        .where(and(eq(aiCreditTopups.razorpayLinkId, link.id), eq(aiCreditTopups.status, 'pending')));
    }
  }

  /** Super admin: every top-up, all orgs (newest first). */
  async listAll(limit = 100) {
    return this.db.db
      .select()
      .from(aiCreditTopups)
      .orderBy(desc(aiCreditTopups.createdAt))
      .limit(Math.min(500, Math.max(1, limit)));
  }

  /** Total paid credits per org (for the usage table). */
  async paidByOrg() {
    return this.db.db
      .select({
        organizationId: aiCreditTopups.organizationId,
        credits: sql<string>`coalesce(sum(${aiCreditTopups.credits}), 0)`,
        left: sql<string>`coalesce(sum(${aiCreditTopups.creditsLeft}) filter (where ${aiCreditTopups.expiresAt} > now()), 0)`,
        rupees: sql<number>`coalesce(sum(${aiCreditTopups.priceInr}) filter (where ${aiCreditTopups.currency} = 'INR'), 0)::int`,
        dollars: sql<number>`coalesce(sum(${aiCreditTopups.priceInr}) filter (where ${aiCreditTopups.currency} = 'USD'), 0)::int`,
      })
      .from(aiCreditTopups)
      .where(eq(aiCreditTopups.status, 'paid'))
      .groupBy(aiCreditTopups.organizationId);
  }
}
