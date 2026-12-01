/**
 * Sale values (package S3): settings, standings and the shapes other code reads. Settings live in
 * `organizations.settings.salesValue` (apart from S1's `settings.sales`). Everything is off by
 * default: with these settings off the ledger behaves exactly as S1 built it.
 */

export const SALES_VALUE_SETTINGS_KEY = 'salesValue';

export type SalesValueDigest = 'off' | 'daily' | 'weekly';
export const SALES_VALUE_DIGESTS: readonly SalesValueDigest[] = [
  'off',
  'daily',
  'weekly',
];

export interface SalesValueSettings {
  /** A sale with no value gets an estimate: quantity × the product or last proforma price. */
  estimateMissing: boolean;
  /** The group bot asks the salesperson once for the rate or the total of a sale entry without one. */
  askInGroup: boolean;
  /** A reminder of sales whose value is estimated or missing. */
  digest: SalesValueDigest;
  digestToSalesperson: boolean;
  digestToOwner: boolean;
  /** Totals also shown in this currency, converted at `fxRates`. Null = no conversion. */
  reportingCurrency: string | null;
  /** 1 unit of the key currency = this many units of the reporting currency. Set by the owner. */
  fxRates: Record<string, number>;
}

export const SALES_VALUE_DEFAULTS: SalesValueSettings = {
  estimateMissing: false,
  askInGroup: false,
  digest: 'off',
  digestToSalesperson: true,
  digestToOwner: true,
  reportingCurrency: null,
  fxRates: {},
};

const CUR = /^[A-Z]{3}$/;
export const MAX_FX_RATES = 30;

export function resolveSalesValueSettings(raw: unknown): SalesValueSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const rates: Record<string, number> = {};
  if (o.fxRates && typeof o.fxRates === 'object') {
    for (const [k, v] of Object.entries(
      o.fxRates as Record<string, unknown>,
    ).slice(0, MAX_FX_RATES)) {
      const n = Number(v);
      if (CUR.test(k) && Number.isFinite(n) && n > 0) rates[k] = n;
    }
  }
  const reporting =
    typeof o.reportingCurrency === 'string' && CUR.test(o.reportingCurrency)
      ? o.reportingCurrency
      : null;
  return {
    estimateMissing: o.estimateMissing === true,
    askInGroup: o.askInGroup === true,
    digest: SALES_VALUE_DIGESTS.includes(o.digest as SalesValueDigest)
      ? (o.digest as SalesValueDigest)
      : 'off',
    digestToSalesperson: o.digestToSalesperson !== false,
    digestToOwner: o.digestToOwner !== false,
    reportingCurrency: reporting,
    fxRates: rates,
  };
}

/** Problems in a settings change, as fixed English sentences (the apps translate them). */
export function settingsPatchError(
  p: Partial<SalesValueSettings>,
): string | null {
  if (p.digest !== undefined && !SALES_VALUE_DIGESTS.includes(p.digest))
    return 'The reminder must be off, daily or weekly';
  if (
    p.reportingCurrency !== undefined &&
    p.reportingCurrency !== null &&
    !CUR.test(String(p.reportingCurrency))
  )
    return 'Currency must be a three-letter code such as INR';
  if (p.fxRates !== undefined) {
    if (!p.fxRates || typeof p.fxRates !== 'object' || Array.isArray(p.fxRates))
      return 'Exchange rates must be a list of currency and rate';
    const entries = Object.entries(p.fxRates);
    if (entries.length > MAX_FX_RATES)
      return 'At most 30 exchange rates can be set';
    for (const [k, v] of entries) {
      if (!CUR.test(k))
        return 'Currency must be a three-letter code such as INR';
      if (!(Number(v) > 0) || !Number.isFinite(Number(v)))
        return 'An exchange rate must be a number above 0';
    }
  }
  return null;
}

/** sales.metadata keys S3 writes (no new columns). */
export interface SaleValueMetadata {
  /** Why there is no estimate (standing missing). */
  valueMissingReason?: string | null;
  /** The estimate's lines, for the basis in plain words. */
  valueBasis?: {
    text: string;
    lines: unknown[];
    estimatedAt: string;
  } | null;
  /** Who gave or confirmed the value, and how. */
  valueGivenBy?: {
    userId: string | null;
    name: string | null;
    phone: string | null;
    via: 'whatsapp_group' | 'web' | 'mobile' | 'mcp' | 'mark_customer';
    at: string;
    text?: string | null;
    confirmedEstimate?: boolean;
  } | null;
  /** The group bot's one question for this sale. */
  valueAsk?: {
    askedAt: string;
    groupId: string | null;
    groupJid: string;
    instance: string;
    messageId: string | null;
    askedPhone: string | null;
    askedName: string | null;
    /** sent | silent (shadow group, not sent) | failed */
    state: 'sent' | 'silent' | 'failed';
  } | null;
  /** "Mark as customer" without an amount, chosen on purpose. */
  valueSkipped?: boolean;
}

/** Group bot: how long after a sale entry the question waits (the bot's own "saved" reply goes first). */
export const ASK_DELAYS_MS = [20_000, 90_000];
/** An ask stays answerable without quoting it for this long (quoting works for 7 days). */
export const ASK_OPEN_SECONDS = 24 * 3600;
export const ASK_QUOTE_SECONDS = 7 * 24 * 3600;
