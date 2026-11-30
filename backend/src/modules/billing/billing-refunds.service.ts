import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships, platformSettings } from '../../core/database/schema/index.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { formatMoney } from './billing-currency.util.js';
import { duplicateCharges, type PaidInvoice } from './billing.util.js';
import { razorpayConfigured, razorpayRequest } from './razorpay.client.js';

/** platform_settings key: the bank account Razorpay gives for topping up Refund Credits. */
const TOPUP_ACCOUNT_KEY = 'razorpay_topup_account';

export type TopupAccount = {
  name: string;
  accountNumber: string;
  ifsc: string;
  /** UPI id for the top-up, when Razorpay gives one; the console then shows a "Pay by UPI" link. */
  upiId: string;
  /** The account registered with Razorpay: money from any other account is sent back. */
  payFromName: string;
  payFromBank: string;
  payFromAccount: string;
};

type Invoice = {
  payment_id?: string | null;
  status?: string;
  paid_at?: number | null;
  billing_start?: number | null;
};

/**
 * Leadhood plans are not refundable (owner rule 2026-11-24, every country): a cancel only stops the
 * renewal and the plan runs to the end of the paid period. What is left here corrects Leadhood's own
 * billing mistakes, with nobody asking: a double charge for one period, and a renewal charged after
 * the owner had already cancelled. (A plan upgrade also gives back the unused days of the old plan:
 * BillingService.applyPendingChange.)
 */
@Injectable()
export class BillingRefundsService {
  private readonly logger = new Logger(BillingRefundsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Paid invoices with what is already refunded, read from Razorpay. */
  async paidInvoices(subscriptionIds: string[]): Promise<PaidInvoice[]> {
    const out: PaidInvoice[] = [];
    for (const subscriptionId of subscriptionIds) {
      const res = await razorpayRequest<{ items?: Invoice[] }>('GET', `/invoices?subscription_id=${subscriptionId}`);
      for (const inv of res.items ?? []) {
        if (inv.status !== 'paid' || !inv.payment_id) continue;
        const pay = await razorpayRequest<{ amount: number; amount_refunded?: number; created_at?: number; currency?: string }>(
          'GET',
          `/payments/${inv.payment_id}`,
        );
        out.push({
          paymentId: inv.payment_id,
          paidAt: inv.paid_at ?? pay.created_at ?? 0,
          amount: pay.amount,
          refunded: pay.amount_refunded ?? 0,
          currency: pay.currency === 'USD' ? 'USD' : 'INR',
          billingStart: inv.billing_start ?? null,
          subscriptionId,
        });
      }
    }
    return out;
  }

  /**
   * Super admin: what Razorpay can refund right now (current balance + refund credits, from
   * GET /v1/balance) and where to send money to top up. Automatic refunds are paid from it.
   */
  async wallet() {
    let balance: { current: number; refundCredits: number } | null = null;
    let error: string | null = null;
    if (razorpayConfigured()) {
      try {
        const b = await razorpayRequest<{ balance?: number; refund_credits?: number }>('GET', '/balance');
        balance = { current: (b.balance ?? 0) / 100, refundCredits: (b.refund_credits ?? 0) / 100 };
      } catch (e: any) {
        error = e.message;
      }
    } else {
      error = 'Razorpay is not configured';
    }
    return { balance, error, topupAccount: await this.topupAccount() };
  }

  async topupAccount(): Promise<TopupAccount | null> {
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, TOPUP_ACCOUNT_KEY))
      .limit(1);
    const v = row?.value as Partial<TopupAccount> | undefined;
    if (!v?.accountNumber && !v?.upiId) return null;
    return {
      name: v.name ?? '',
      accountNumber: v.accountNumber ?? '',
      ifsc: v.ifsc ?? '',
      upiId: v.upiId ?? '',
      payFromName: v.payFromName ?? '',
      payFromBank: v.payFromBank ?? '',
      payFromAccount: v.payFromAccount ?? '',
    };
  }

  async setTopupAccount(input: Partial<TopupAccount>, adminUserId: string | null) {
    const text = (x: unknown) => String(x ?? '').trim();
    const digits = (x: unknown) => text(x).replace(/\s+/g, '');
    const value: TopupAccount = {
      name: text(input.name),
      accountNumber: digits(input.accountNumber),
      ifsc: text(input.ifsc).toUpperCase(),
      upiId: text(input.upiId),
      payFromName: text(input.payFromName),
      payFromBank: text(input.payFromBank),
      payFromAccount: digits(input.payFromAccount),
    };
    if (!value.accountNumber && !value.upiId) throw new BadRequestException('Enter the account number or the UPI id.');
    if (value.accountNumber && !/^\d{6,20}$/.test(value.accountNumber)) throw new BadRequestException('Account number must be 6–20 digits.');
    if (value.accountNumber && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.ifsc)) throw new BadRequestException('IFSC must look like UTIB0000RAZP.');
    if (value.upiId && !/^[\w.-]{2,}@[a-zA-Z][\w.-]*$/.test(value.upiId)) throw new BadRequestException('UPI id must look like name@bank.');
    if (value.payFromAccount && !/^\d{6,20}$/.test(value.payFromAccount)) throw new BadRequestException('Pay-from account number must be 6–20 digits.');
    await this.db
      .insert(platformSettings)
      .values({ key: TOPUP_ACCOUNT_KEY, value, updatedBy: adminUserId })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: adminUserId, updatedAt: new Date() } });
    return value;
  }

  /** One payment back in full (charge after a cancel). */
  async refundPayment(organizationId: string, paymentId: string, reason: string) {
    try {
      const pay = await razorpayRequest<{ amount: number; amount_refunded?: number; currency?: string }>('GET', `/payments/${paymentId}`);
      const amount = pay.amount - (pay.amount_refunded ?? 0);
      if (amount <= 0) return;
      await razorpayRequest('POST', `/payments/${paymentId}/refund`, { amount, notes: { reason, organizationId } });
      this.logger.warn(`Refunded ${paymentId} for org ${organizationId}: ${reason}`);
      await this.notifyOwners(
        organizationId,
        'Payment refunded',
        `Your plan was cancelled, so the renewal of ${formatMoney(amount / 100, pay.currency === 'USD' ? 'USD' : 'INR')} is being refunded automatically.`,
      );
    } catch (e: any) {
      this.logger.error(`Refund of ${paymentId} failed: ${e.message}`);
    }
  }

  /** After a charge: a second paid invoice for the same period is refunded right away. */
  /** Refunds double charges for one period; returns the payment ids given back. */
  async refundDuplicates(organizationId: string, subscriptionId: string): Promise<string[]> {
    const dupes = duplicateCharges(await this.paidInvoices([subscriptionId])).filter((d) => d.amount - d.refunded > 0);
    const refunded: string[] = [];
    for (const d of dupes) {
      try {
        await razorpayRequest('POST', `/payments/${d.paymentId}/refund`, {
          amount: d.amount - d.refunded,
          notes: { reason: 'Double charge for the same period', organizationId },
        });
        refunded.push(d.paymentId);
        this.logger.warn(`Refunded double charge ${d.paymentId} for org ${organizationId}`);
        await this.notifyOwners(
          organizationId,
          'Double charge refunded',
          `You were charged twice for the same period; ${formatMoney((d.amount - d.refunded) / 100, d.currency ?? 'INR')} is being refunded automatically.`,
        );
      } catch (e: any) {
        this.logger.error(`Double charge refund failed for ${d.paymentId}: ${e.message}`);
      }
    }
    return refunded;
  }

  private async notifyOwners(organizationId: string, title: string, content: string) {
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, organizationId), inArray(organizationMemberships.role, ['owner'])));
    await Promise.all(
      owners.map((o) =>
        this.notifications
          .createNotification(organizationId, o.userId, title, content, 'workflow_alert', { kind: 'billing_refund' })
          .catch((e: any) => this.logger.warn(`Refund notification failed: ${e.message}`)),
      ),
    );
  }
}
