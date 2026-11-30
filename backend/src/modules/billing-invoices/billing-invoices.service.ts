import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  billingInvoices,
  businessProfiles,
  organizationMemberships,
  organizations,
  users,
} from '../../core/database/schema/index.js';
import type { InvoiceParty } from '../../core/database/schema/billing_invoices.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { htmlToPdf } from '../documents/html-to-pdf.util.js';
import { EmailSenderService } from '../email/services/email-sender.service.js';
import { mailServerConfig } from '../email/utils/mail-server-config.util.js';
import {
  type BillingDetails,
  INVOICE_SELLER,
  cleanBillingDetails,
  exportTax,
  financialYear,
  invoiceNumber,
  invoiceSac,
  renderInvoiceHtml,
  splitGst,
} from '../billing/billing-invoice.util.js';

/** Emitted by BillingService (plan / custom plan charges) and AiTopupsService (top-ups). */
export const BILLING_PAYMENT_CAPTURED = 'billing.payment.captured';

export type PaymentCaptured = {
  organizationId: string;
  paymentId: string;
  /** What Razorpay charged in the smallest unit of `currency`: paise with GST, or US cents (no GST). */
  amountPaise: number;
  /** Missing = INR. */
  currency?: 'INR' | 'USD';
  kind: 'plan' | 'custom' | 'topup';
  description: string;
  /** Email Razorpay has for the payer (used when the workspace saved none). */
  payerEmail?: string | null;
};

/**
 * GST tax invoices for Leadhood's own payments. One invoice per Razorpay payment (idempotent on the
 * payment id), numbered VIQ/<financial year>/<seq>, saved as a PDF and emailed to the workspace.
 */
@Injectable()
export class BillingInvoicesService {
  private readonly logger = new Logger(BillingInvoicesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly sender: EmailSenderService,
  ) {}

  private get db() {
    return this.database.db;
  }

  @OnEvent(BILLING_PAYMENT_CAPTURED, { async: true })
  async onPayment(e: PaymentCaptured) {
    try {
      await this.issue(e);
    } catch (err: any) {
      this.logger.error(`Invoice for payment ${e.paymentId} (org ${e.organizationId}) failed: ${err.message}`);
    }
  }

  /** Create the invoice for a payment (once), then make its PDF and email it. */
  async issue(e: PaymentCaptured) {
    if (!e.paymentId || !(e.amountPaise > 0)) return null;
    const [existing] = await this.db
      .select({ id: billingInvoices.id })
      .from(billingInvoices)
      .where(eq(billingInvoices.razorpayPaymentId, e.paymentId))
      .limit(1);
    if (existing) return existing.id;

    const details = await this.getDetails(e.organizationId);
    const buyer = await this.buyerParty(e.organizationId, details, e.payerEmail);
    const currency = e.currency === 'USD' ? 'USD' : 'INR';
    // Outside India: export of services, the whole amount is the invoice value and no GST is added.
    const tax = currency === 'USD' ? exportTax(e.amountPaise) : splitGst(e.amountPaise, buyer.stateCode);
    const issuedAt = new Date();
    const fy = financialYear(issuedAt);

    const id = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`billing_invoice_${fy}`}))`);
      const [again] = await tx
        .select({ id: billingInvoices.id })
        .from(billingInvoices)
        .where(eq(billingInvoices.razorpayPaymentId, e.paymentId))
        .limit(1);
      if (again) return again.id;
      const [row] = await tx
        .select({ max: sql<number>`coalesce(max(${billingInvoices.seq}), 0)` })
        .from(billingInvoices)
        .where(eq(billingInvoices.financialYear, fy));
      const seq = Number(row?.max || 0) + 1;
      const [inserted] = await tx
        .insert(billingInvoices)
        .values({
          organizationId: e.organizationId,
          number: invoiceNumber(fy, seq),
          financialYear: fy,
          seq,
          kind: e.kind,
          razorpayPaymentId: e.paymentId,
          description: e.description.slice(0, 300),
          sac: invoiceSac(),
          taxablePaise: tax.taxablePaise,
          cgstPaise: tax.cgstPaise,
          sgstPaise: tax.sgstPaise,
          igstPaise: tax.igstPaise,
          totalPaise: tax.totalPaise,
          currency,
          seller: INVOICE_SELLER,
          buyer,
          emailTo: buyer.email ?? null,
          issuedAt,
        })
        .returning({ id: billingInvoices.id });
      return inserted.id;
    });

    const pdf = await this.ensurePdf(id).catch((err: any) => {
      this.logger.warn(`Invoice PDF ${id} not made: ${err.message}`);
      return null;
    });
    await this.email(id, pdf).catch((err: any) => this.logger.warn(`Invoice ${id} email failed: ${err.message}`));
    return id;
  }

  /** The workspace's saved buyer details (Plan & Billing → Billing details). */
  async getDetails(organizationId: string): Promise<BillingDetails> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) throw new NotFoundException('Workspace not found');
    const d = ((org.settings as Record<string, any>) || {}).billingDetails || {};
    return {
      legalName: d.legalName ?? null,
      gstin: d.gstin ?? null,
      address: d.address ?? null,
      stateCode: d.stateCode ?? null,
      email: d.email ?? null,
    };
  }

  async saveDetails(organizationId: string, input: BillingDetails) {
    const { details, error } = cleanBillingDetails(input || {});
    if (error) throw new BadRequestException(error);
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{billingDetails}', ${JSON.stringify(details)}::jsonb, true)`,
      })
      .where(eq(organizations.id, organizationId));
    return this.getDetails(organizationId);
  }

  async list(organizationId: string) {
    const rows = await this.db
      .select({
        id: billingInvoices.id,
        number: billingInvoices.number,
        kind: billingInvoices.kind,
        description: billingInvoices.description,
        taxablePaise: billingInvoices.taxablePaise,
        totalPaise: billingInvoices.totalPaise,
        currency: billingInvoices.currency,
        cgstPaise: billingInvoices.cgstPaise,
        sgstPaise: billingInvoices.sgstPaise,
        igstPaise: billingInvoices.igstPaise,
        issuedAt: billingInvoices.issuedAt,
        emailTo: billingInvoices.emailTo,
        emailedAt: billingInvoices.emailedAt,
      })
      .from(billingInvoices)
      .where(eq(billingInvoices.organizationId, organizationId))
      .orderBy(desc(billingInvoices.issuedAt))
      .limit(200);
    return rows.map((r) => ({
      ...r,
      taxable: r.taxablePaise / 100,
      gst: (r.cgstPaise + r.sgstPaise + r.igstPaise) / 100,
      total: r.totalPaise / 100,
    }));
  }

  /** A one-hour download link for the invoice PDF (made now when missing). */
  async pdfLink(organizationId: string, id: string) {
    const inv = await this.own(organizationId, id);
    const pdf = await this.ensurePdf(inv.id);
    const url = await this.storage.signedDownloadUrl(pdf.key, {
      fileName: pdf.fileName,
      contentType: 'application/pdf',
      expiresInSeconds: 3600,
    });
    if (!url) throw new BadRequestException('The invoice file is not ready. Try again in a minute.');
    return { url, fileName: pdf.fileName };
  }

  /** Send the invoice again, to the saved billing email (or the owners). */
  async resend(organizationId: string, id: string) {
    const inv = await this.own(organizationId, id);
    const details = await this.getDetails(organizationId);
    const to = details.email || (await this.ownerEmails(organizationId)).join(', ') || inv.emailTo;
    if (to && to !== inv.emailTo) {
      await this.db.update(billingInvoices).set({ emailTo: to }).where(eq(billingInvoices.id, inv.id));
    }
    const ok = await this.email(inv.id, await this.ensurePdf(inv.id));
    return { ok, to };
  }

  private async own(organizationId: string, id: string) {
    const [inv] = await this.db
      .select()
      .from(billingInvoices)
      .where(and(eq(billingInvoices.id, id), eq(billingInvoices.organizationId, organizationId)))
      .limit(1);
    if (!inv) throw new NotFoundException('Invoice not found');
    return inv;
  }

  private fileName(number: string) {
    return `Leadhood-invoice-${number.replace(/\//g, '-')}.pdf`;
  }

  private async ensurePdf(id: string): Promise<{ key: string; fileName: string; buffer?: Buffer }> {
    const [inv] = await this.db.select().from(billingInvoices).where(eq(billingInvoices.id, id)).limit(1);
    if (!inv) throw new NotFoundException('Invoice not found');
    const fileName = this.fileName(inv.number);
    if (inv.pdfKey) return { key: inv.pdfKey, fileName };
    const html = renderInvoiceHtml({
      number: inv.number,
      issuedAt: inv.issuedAt,
      description: inv.description,
      sac: inv.sac,
      paymentId: inv.razorpayPaymentId,
      currency: inv.currency === 'USD' ? 'USD' : 'INR',
      seller: inv.seller,
      buyer: inv.buyer,
      tax: {
        taxablePaise: inv.taxablePaise,
        cgstPaise: inv.cgstPaise,
        sgstPaise: inv.sgstPaise,
        igstPaise: inv.igstPaise,
        totalPaise: inv.totalPaise,
        intraState: inv.igstPaise === 0,
        placeOfSupply: inv.buyer.stateCode || inv.seller.stateCode || '08',
      },
    });
    const buffer = await htmlToPdf(html);
    const key = this.storage.buildObjectKey('outbound', inv.organizationId, 'invoices', fileName);
    await this.storage.uploadBuffer(key, buffer, 'application/pdf');
    await this.db.update(billingInvoices).set({ pdfKey: key }).where(eq(billingInvoices.id, id));
    return { key, fileName, buffer };
  }

  private async email(id: string, pdf: { key: string; fileName: string; buffer?: Buffer } | null): Promise<boolean> {
    const [inv] = await this.db.select().from(billingInvoices).where(eq(billingInvoices.id, id)).limit(1);
    if (!inv?.emailTo) return false;
    const to = inv.emailTo
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);
    if (!to.length) return false;
    const cfg = mailServerConfig();
    const usd = inv.currency === 'USD';
    const total = usd
      ? `$${(inv.totalPaise / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
      : `₹${(inv.totalPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    const lines = [
      `Hello ${inv.buyer.name},`,
      `Thank you for your payment of ${total} to Leadhood. Your ${usd ? 'invoice' : 'GST tax invoice'} ${inv.number} is attached.`,
      `${inv.description}.`,
      usd
        ? 'You can download all your invoices any time in Leadhood: Settings → Plan & Billing → Invoices. To add your company name and address to future invoices, fill in Billing details on the same page.'
        : 'You can download all your invoices any time in Leadhood: Settings → Plan & Billing → Invoices. To add your GSTIN or company name to future invoices, fill in Billing details on the same page.',
      'Team Leadhood',
    ];
    const attachments = pdf
      ? [pdf.buffer ? { content: pdf.buffer, fileName: pdf.fileName, mimeType: 'application/pdf' } : { key: pdf.key, fileName: pdf.fileName, mimeType: 'application/pdf' }]
      : [];
    const result = await this.sender.send({
      from: { address: cfg.systemFrom, name: cfg.systemFromName },
      to: to.map((address) => ({ address })),
      replyTo: { address: INVOICE_SELLER.email || cfg.systemFrom },
      subject: `Your Leadhood invoice ${inv.number}`,
      text: lines.join('\n\n'),
      html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">${lines
        .map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`)
        .join('')}</div>`,
      attachments,
      headers: { 'Auto-Submitted': 'auto-generated', 'X-Leadhood-No-Forward': '1' },
    });
    if (result.ok) {
      await this.db.update(billingInvoices).set({ emailedAt: new Date() }).where(eq(billingInvoices.id, id));
    } else {
      this.logger.warn(`Invoice ${inv.number} email not delivered to ${to.join(', ')}`);
    }
    return result.ok;
  }

  private async ownerEmails(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ email: users.email })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(and(eq(organizationMemberships.organizationId, organizationId), eq(organizationMemberships.role, 'owner')));
    return [...new Set(rows.map((r) => r.email).filter((x): x is string => !!x))];
  }

  private async buyerParty(organizationId: string, d: BillingDetails, payerEmail?: string | null): Promise<InvoiceParty> {
    let name = d.legalName?.trim() || null;
    if (!name) {
      const [p] = await this.db
        .select({ companyName: businessProfiles.companyName })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, organizationId))
        .limit(1);
      name = p?.companyName?.trim() || null;
    }
    if (!name) {
      const [o] = await this.db
        .select({ slug: organizations.slug })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      name = o?.slug || 'Customer';
    }
    const email = d.email || (await this.ownerEmails(organizationId)).join(', ') || payerEmail || null;
    return {
      name,
      address: d.address || null,
      gstin: d.gstin || null,
      stateCode: d.gstin ? d.gstin.slice(0, 2) : d.stateCode || null,
      email,
    };
  }
}
