import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/index.js';
import { decryptToken, encryptToken } from '../../social/accounts/social-crypto.util.js';
import { isValidRazorpayWebhook } from '../../billing/razorpay.client.js';

interface StoredRazorpay {
  keyId?: string | null;
  keySecretEnc?: string | null;
  webhookSecretEnc?: string | null;
  hasSecret?: boolean;
  hasWebhookSecret?: boolean;
}

export interface RazorpayPaymentLink {
  id: string;
  short_url: string;
  status: string;
  amount: number;
}

/**
 * The ORG's own Razorpay account for trading PIs (not Leadhood's billing account). Key id lives in
 * settings.trading.razorpay.keyId; the key secret and webhook secret are stored encrypted
 * (AES-256-GCM, social-crypto.util) next to it and are never returned by any route.
 */
@Injectable()
export class TradeRazorpayService {
  constructor(private readonly db: DatabaseService) {}

  private async stored(orgId: string): Promise<{ settings: Record<string, any>; rp: StoredRazorpay }> {
    const [org] = await this.db.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new NotFoundException('Organization not found.');
    const settings = (org.settings ?? {}) as Record<string, any>;
    return { settings, rp: ((settings.trading ?? {}).razorpay ?? {}) as StoredRazorpay };
  }

  /** Save keys. Blank / missing secrets keep the stored ones. Returns only what is set, never a secret. */
  async saveKeys(orgId: string, body: { keyId?: string; keySecret?: string; webhookSecret?: string }) {
    const keyId = typeof body?.keyId === 'string' ? body.keyId.trim() : '';
    if (keyId && !/^rzp_(live|test)_[A-Za-z0-9]{6,40}$/.test(keyId)) throw new BadRequestException('Razorpay key id looks wrong. It starts with rzp_live_ or rzp_test_.');
    const { settings, rp } = await this.stored(orgId);
    const secret = typeof body?.keySecret === 'string' ? body.keySecret.trim() : '';
    const hook = typeof body?.webhookSecret === 'string' ? body.webhookSecret.trim() : '';
    if (secret && secret.length < 8) throw new BadRequestException('Razorpay key secret looks too short.');
    if (hook && hook.length < 6) throw new BadRequestException('Webhook secret looks too short.');
    const next: StoredRazorpay = {
      keyId: keyId || rp.keyId || null,
      keySecretEnc: secret ? encryptToken(secret) : rp.keySecretEnc ?? null,
      webhookSecretEnc: hook ? encryptToken(hook) : rp.webhookSecretEnc ?? null,
    };
    next.hasSecret = !!next.keySecretEnc;
    next.hasWebhookSecret = !!next.webhookSecretEnc;
    const trading = { ...(settings.trading ?? {}), razorpay: next };
    await this.db.db.update(organizations).set({ settings: { ...settings, trading } as any, updatedAt: new Date() }).where(eq(organizations.id, orgId));
    return { keyId: next.keyId, hasSecret: next.hasSecret, hasWebhookSecret: next.hasWebhookSecret, webhookPath: `/api/webhooks/razorpay/trading/${orgId}` };
  }

  async configured(orgId: string): Promise<boolean> {
    const { rp } = await this.stored(orgId);
    return !!(rp.keyId && rp.keySecretEnc);
  }

  async verifyWebhook(orgId: string, rawBody: Buffer | string | undefined, signature: string | undefined): Promise<boolean> {
    const { rp } = await this.stored(orgId).catch(() => ({ rp: {} as StoredRazorpay }));
    const secret = decryptToken(rp.webhookSecretEnc ?? null) ?? '';
    return isValidRazorpayWebhook(rawBody, signature, secret);
  }

  /** POST /payment_links on the org's account. Amount in INR. */
  async createPaymentLink(
    orgId: string,
    input: { amount: number; description: string; referenceId: string; customerName?: string | null; customerPhone?: string | null; expireBy?: Date; notes?: Record<string, string> },
  ): Promise<RazorpayPaymentLink> {
    const { rp } = await this.stored(orgId);
    const secret = decryptToken(rp.keySecretEnc ?? null);
    if (!rp.keyId || !secret) throw new BadRequestException('Add your Razorpay keys first (Trading settings).');
    const phone = (input.customerPhone ?? '').replace(/[^\d+]/g, '');
    const body: Record<string, unknown> = {
      amount: Math.round(input.amount * 100),
      currency: 'INR',
      description: input.description.slice(0, 2048),
      reference_id: input.referenceId.slice(0, 40),
      reminder_enable: true,
      notify: { sms: false, email: false },
      notes: input.notes ?? {},
      ...(input.expireBy ? { expire_by: Math.floor(input.expireBy.getTime() / 1000) } : {}),
      ...(input.customerName || phone ? { customer: { ...(input.customerName ? { name: input.customerName.slice(0, 100) } : {}), ...(phone ? { contact: phone } : {}) } } : {}),
    };
    const res = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${rp.keyId}:${secret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !json?.id) throw new BadRequestException('Razorpay did not create the payment link. Check your Razorpay keys.');
    return json as RazorpayPaymentLink;
  }
}
