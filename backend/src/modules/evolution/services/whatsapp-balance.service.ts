import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { DoubletickApiClient } from '../providers/doubletick-api.client.js';
import { MetaCloudApiClient, metaGraphErrorMessage } from '../providers/meta-cloud-api.client.js';
import { META_CLOUD_PROVIDER } from '../providers/meta-cloud-env.js';

type InstanceRow = typeof whatsappInstances.$inferSelect;

/** Provider reads are cached this long so page loads do not hit DoubleTick / Meta every time. */
export const WHATSAPP_BALANCE_CACHE_MS = 5 * 60 * 1000;

/** Where owners add money. DoubleTick keeps the wallet inside its web app. */
export const DOUBLETICK_RECHARGE_URL = 'https://app.doubletick.io/';

/** Meta Billing & payments for one WhatsApp account (payment method / prepaid funds / invoices). */
export function metaRechargeUrl(wabaId?: string | null): string {
  const id = String(wabaId || '').trim();
  return id
    ? `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${encodeURIComponent(id)}`
    : 'https://business.facebook.com/billing_hub/payment_settings/';
}

/**
 * - wallet: DoubleTick prepaid wallet (balance is money left).
 * - credit_line: Meta credit line the token can read (balance = credit left).
 * - postpaid: Meta bills a card / payment method; only this month's spend is known.
 * - none: no provider credits (WhatsApp Web via Evolution).
 */
export type WhatsappBalanceKind = 'wallet' | 'credit_line' | 'postpaid' | 'none';

export interface WhatsappBalanceView {
  instanceId: string;
  name: string;
  phoneNumber: string | null;
  provider: string;
  kind: WhatsappBalanceKind;
  /** Money (wallet) or credit (credit line) left. Null when the provider does not say. */
  balance: number | null;
  /** Credit line limit (credit_line only). */
  creditLimit: number | null;
  currency: string | null;
  /** Meta: what the WhatsApp account was charged since the 1st of this month (UTC). */
  spentThisMonth: number | null;
  /** Meta: paid + free messages delivered since the 1st of this month (UTC). */
  messagesThisMonth: number | null;
  /** Meta: false = no payment method on the WhatsApp account, paid messages are blocked. */
  hasPaymentMethod: boolean | null;
  rechargeUrl: string | null;
  /** Plain English line for the card. */
  note: string;
  /** Provider read failed (key wrong, permission missing...). The rest of the fields are empty. */
  error: string | null;
  checkedAt: string;
}

/**
 * Provider balance / credits per connected WhatsApp number, read-only. DoubleTick: GET
 * /wallet/balance (one wallet per DoubleTick account, shared by its numbers). Meta Cloud API: the
 * WhatsApp account's currency, payment method, credit line (when readable) and this month's spend
 * from pricing_analytics. Evolution (WhatsApp Web) has no credits.
 */
@Injectable()
export class WhatsappBalanceService {
  private readonly logger = new Logger(WhatsappBalanceService.name);
  private readonly cache = new Map<string, { at: number; view: WhatsappBalanceView }>();
  /** DoubleTick numbers that share an API key share one wallet: read it once. */
  private readonly walletCache = new Map<string, { at: number; value: Promise<{ balance: number | null; currencyCode: string | null }> }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly doubletick: DoubletickApiClient,
    private readonly meta: MetaCloudApiClient,
    @Optional() private readonly metaTokens?: MetaTokenService,
  ) {}

  /** Every number of the org. `refresh` skips the 5-minute cache. */
  async list(organizationId: string, refresh = false) {
    const rows = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId))
      .orderBy(asc(whatsappInstances.createdAt));
    const numbers = await Promise.all(rows.map((r) => this.viewOf(r, refresh)));
    return {
      numbers,
      /** True when at least one number has provider credits to show. */
      anyCredits: numbers.some((n) => n.kind !== 'none'),
      cacheSeconds: WHATSAPP_BALANCE_CACHE_MS / 1000,
    };
  }

  async get(organizationId: string, instanceId: string, refresh = false) {
    const [row] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.id, instanceId), eq(whatsappInstances.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new NotFoundException('WhatsApp number not found');
    return this.viewOf(row, refresh);
  }

  private async viewOf(row: InstanceRow, refresh: boolean): Promise<WhatsappBalanceView> {
    const hit = this.cache.get(row.id);
    if (!refresh && hit && Date.now() - hit.at < WHATSAPP_BALANCE_CACHE_MS) return hit.view;
    const view = await this.read(row, refresh);
    // Failures are cached too (shorter), so a wrong key is not retried on every page load.
    this.cache.set(row.id, { at: view.error ? Date.now() - WHATSAPP_BALANCE_CACHE_MS + 60_000 : Date.now(), view });
    return view;
  }

  private base(row: InstanceRow): WhatsappBalanceView {
    return {
      instanceId: row.id,
      name: row.name,
      phoneNumber: row.phoneNumber,
      provider: row.provider,
      kind: 'none',
      balance: null,
      creditLimit: null,
      currency: null,
      spentThisMonth: null,
      messagesThisMonth: null,
      hasPaymentMethod: null,
      rechargeUrl: null,
      note: '',
      error: null,
      checkedAt: new Date().toISOString(),
    };
  }

  private async read(row: InstanceRow, refresh: boolean): Promise<WhatsappBalanceView> {
    const view = this.base(row);
    if (row.provider === 'doubletick') return this.readDoubletick(row, view, refresh);
    if (row.provider === META_CLOUD_PROVIDER) return this.readMeta(row, view);
    view.note = 'WhatsApp Web numbers have no provider credits. Nothing to recharge.';
    return view;
  }

  private async readDoubletick(row: InstanceRow, view: WhatsappBalanceView, refresh: boolean) {
    view.kind = 'wallet';
    view.rechargeUrl = DOUBLETICK_RECHARGE_URL;
    const apiKey = String((row.metadata as Record<string, any> | null)?.apiKey || '').trim();
    if (!apiKey) {
      view.error = 'This DoubleTick number has no API key saved. Add it to see the wallet.';
      view.note = view.error;
      return view;
    }
    const keyHash = createHash('sha256').update(apiKey).digest('hex');
    let entry = this.walletCache.get(keyHash);
    // A refresh still shares one read across the numbers of the same account (same request).
    const maxAge = refresh ? 10_000 : WHATSAPP_BALANCE_CACHE_MS;
    if (!entry || Date.now() - entry.at >= maxAge) {
      entry = { at: Date.now(), value: this.doubletick.getWalletBalance(apiKey) };
      this.walletCache.set(keyHash, entry);
    }
    try {
      const wallet = await entry.value;
      view.balance = wallet.balance;
      view.currency = wallet.currencyCode;
      view.note =
        wallet.balance === null
          ? 'DoubleTick says this account has no wallet yet. Open DoubleTick to set it up.'
          : 'DoubleTick wallet. Template messages are paid from it, shared by all numbers on this DoubleTick account.';
    } catch (error: any) {
      this.walletCache.delete(keyHash);
      const status = Number(error?.response?.status);
      view.error =
        status === 401 || status === 403
          ? 'DoubleTick did not accept the saved API key.'
          : 'Could not read the DoubleTick wallet right now. Try again in a minute.';
      view.note = view.error;
      this.logger.warn(`DoubleTick wallet read for ${row.id} failed: ${error?.message || error}`);
    }
    return view;
  }

  private async readMeta(row: InstanceRow, view: WhatsappBalanceView) {
    const meta = (row.metadata || {}) as Record<string, any>;
    const wabaId = String(meta.wabaId || '').trim();
    view.kind = 'postpaid';
    view.rechargeUrl = metaRechargeUrl(wabaId);
    const accessToken =
      (wabaId
        ? (await this.metaTokens?.get(row.organizationId, { waba: wabaId }).catch(() => null))?.token
        : null) || (meta.accessToken ? String(meta.accessToken) : null);
    if (!wabaId || !accessToken) {
      view.error = 'This WhatsApp Cloud API number is missing its connection. Reconnect it.';
      view.note = view.error;
      return view;
    }
    const now = new Date();
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000;
    try {
      const billing = await this.meta.getWabaBilling(accessToken, wabaId, monthStart, Math.floor(now.getTime() / 1000));
      view.currency = billing.currency;
      view.spentThisMonth = billing.cost;
      view.messagesThisMonth = billing.volume;
      view.hasPaymentMethod = !!billing.fundingId;
      if (billing.credit && billing.credit.available !== null) {
        view.kind = 'credit_line';
        view.balance = billing.credit.available;
        view.creditLimit = billing.credit.limit;
        view.currency = billing.credit.currency || view.currency;
        view.note = 'Meta credit line. Messages are charged to it; this is the credit left.';
      } else if (!billing.fundingId) {
        view.note = 'No payment method on this WhatsApp account. Meta blocks paid messages until you add one.';
      } else if (billing.cost === null) {
        view.note = 'Paid through a partner credit line. Meta does not share the cost; check with your provider.';
      } else {
        view.note = 'Meta charges your payment method. Meta has no balance to show, only what was spent this month.';
      }
    } catch (error) {
      view.error = `Could not read billing from Meta: ${metaGraphErrorMessage(error)}`;
      view.note = view.error;
      this.logger.warn(`Meta billing read for ${row.id} failed: ${metaGraphErrorMessage(error)}`);
    }
    return view;
  }
}
