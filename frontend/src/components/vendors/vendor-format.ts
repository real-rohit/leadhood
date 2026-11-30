/** Shared labels, colours and formatters for the vendor suite (web). Colours are Mantine semantic names. */
import type { AppT } from '@/i18n/app';
import type {
  VendorCatalogueRunStatus,
  VendorCatalogueStatus,
  VendorKind,
  VendorOfferingStatus,
  VendorOutreachOutcome,
  VendorProfileSource,
  VendorProfileStatus,
  VendorVerdict,
} from '@/services/vendors.service';

export function vendorName(
  v: { company?: string | null; leadName?: string | null; contactName?: string | null; name?: string | null },
  t: AppT,
): string {
  return v.company || v.name || v.leadName || v.contactName || t('webMore.vendors.unknownVendor');
}

const CURRENCY_SIGN: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ' };

export function formatRate(o: { rate: string | number | null; rateUnit?: string | null; currency?: string | null }): string | null {
  if (o.rate == null || o.rate === '') return null;
  const n = Number(o.rate);
  const cur = !o.currency ? '₹' : CURRENCY_SIGN[o.currency.toUpperCase()] ?? `${o.currency} `;
  const amount = Number.isFinite(n) ? n.toLocaleString('en-IN') : String(o.rate);
  return `${cur}${amount}${o.rateUnit ? ` / ${o.rateUnit}` : ''}`;
}

export function timeAgo(iso: string | null | undefined, t: AppT): string {
  if (!iso) return '—';
  const d = Date.now() - new Date(iso).getTime();
  const days = Math.floor(d / 86400000);
  if (days <= 0) return t('app.today');
  if (days === 1) return t('app.yesterday');
  if (days < 30) return t('webMore.vendors.daysAgo', { n: days });
  const months = Math.floor(days / 30);
  return months < 12 ? t('webMore.vendors.monthsAgo', { n: months }) : t('webMore.vendors.yearsAgo', { n: Math.floor(months / 12) });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const OFFERING_STATUS_COLOR: Record<VendorOfferingStatus, string> = {
  ai_draft: 'caution',
  confirmed: 'success',
  rejected: 'neutral',
};

export function offeringStatusLabel(s: VendorOfferingStatus, t: AppT): string {
  if (s === 'confirmed') return t('webMore.vendors.stConfirmed');
  if (s === 'rejected') return t('webMore.vendors.stRejected');
  return t('webMore.vendors.stAiDraft');
}

export function kindOptions(t: AppT): Array<{ value: VendorKind; label: string }> {
  return [
    { value: 'goods', label: t('webMore.vendors.kindGoods') },
    { value: 'service', label: t('webMore.vendors.kindService') },
    { value: 'other', label: t('webMore.vendors.kindOther') },
  ];
}

export const VERDICT_COLOR: Record<VendorVerdict, string> = {
  goods_vendor: 'success',
  service_vendor: 'success',
  buyer: 'warning',
  auto_reply: 'neutral',
  spam: 'danger',
  peer_business: 'info',
  unclear: 'caution',
};

export function verdictLabel(v: VendorVerdict, t: AppT): string {
  switch (v) {
    case 'goods_vendor':
      return t('webMore.vendors.vGoods');
    case 'service_vendor':
      return t('webMore.vendors.vService');
    case 'buyer':
      return t('webMore.vendors.vBuyer');
    case 'auto_reply':
      return t('webMore.vendors.vAutoReply');
    case 'spam':
      return t('webMore.vendors.vSpam');
    case 'peer_business':
      return t('webMore.vendors.vPeer');
    default:
      return t('webMore.vendors.vUnclear');
  }
}

export function verdictOptions(t: AppT): Array<{ value: VendorVerdict; label: string }> {
  return (['goods_vendor', 'service_vendor', 'buyer', 'auto_reply', 'spam', 'peer_business', 'unclear'] as const).map((v) => ({
    value: v,
    label: verdictLabel(v, t),
  }));
}

export const PROFILE_STATUS_COLOR: Record<VendorProfileStatus, string> = {
  active: 'success',
  needs_check: 'caution',
  suggested_remove: 'warning',
  removed: 'neutral',
};

export function profileStatusLabel(s: VendorProfileStatus, t: AppT): string {
  switch (s) {
    case 'needs_check':
      return t('webMore.vendors.psNeedsCheck');
    case 'suggested_remove':
      return t('webMore.vendors.psSuggestedRemove');
    case 'removed':
      return t('webMore.vendors.psRemoved');
    default:
      return t('webMore.vendors.psActive');
  }
}

export function sourceLabel(s: VendorProfileSource, t: AppT): string {
  switch (s) {
    case 'chat':
      return t('webMore.vendors.srcChat');
    case 'label':
      return t('webMore.vendors.srcLabel');
    case 'customer_type':
      return t('webMore.vendors.srcCustomerType');
    case 'group':
      return t('webMore.vendors.srcGroup');
    case 'capture':
      return t('webMore.vendors.srcCapture');
    case 'import':
      return t('webMore.vendors.srcImport');
    default:
      return t('webMore.vendors.srcManual');
  }
}

export function sourceOptions(t: AppT): Array<{ value: VendorProfileSource; label: string }> {
  return (['chat', 'label', 'customer_type', 'group', 'capture', 'import', 'manual'] as const).map((s) => ({
    value: s,
    label: sourceLabel(s, t),
  }));
}

export const CATALOGUE_STATUS_COLOR: Record<VendorCatalogueStatus, string> = {
  none: 'neutral',
  requested: 'caution',
  received: 'success',
};

export function catalogueStatusLabel(s: VendorCatalogueStatus, t: AppT): string {
  if (s === 'requested') return t('webMore.vendors.catRequested');
  if (s === 'received') return t('webMore.vendors.catReceived');
  return t('webMore.vendors.catNone');
}

export const CATALOGUE_RUN_COLOR: Record<VendorCatalogueRunStatus, string> = {
  queued: 'neutral',
  reading: 'info',
  done: 'success',
  failed: 'danger',
};

export function catalogueRunLabel(s: VendorCatalogueRunStatus, t: AppT): string {
  switch (s) {
    case 'reading':
      return t('webMore.vendors.runReading');
    case 'done':
      return t('webMore.vendors.runDone');
    case 'failed':
      return t('webMore.vendors.runFailed');
    default:
      return t('webMore.vendors.runQueued');
  }
}

export function outcomeLabel(o: VendorOutreachOutcome | string, t: AppT): string {
  switch (o) {
    case 'catalogue_received':
      return t('webMore.vendors.ocCatalogue');
    case 'no_answer':
      return t('webMore.vendors.ocNoAnswer');
    case 'not_interested':
      return t('webMore.vendors.ocNotInterested');
    case 'wrong_number':
      return t('webMore.vendors.ocWrongNumber');
    default:
      return o;
  }
}

export function skipReasonLabel(reason: string, t: AppT): string {
  switch (reason) {
    case 'removed':
      return t('webMore.vendors.skipRemoved');
    case 'no_phone':
      return t('webMore.vendors.skipNoPhone');
    case 'open_outreach_task':
      return t('webMore.vendors.skipOpenTask');
    case 'deleted_lead':
      return t('webMore.vendors.skipDeletedLead');
    case 'limit':
      return t('webMore.vendors.skipLimit');
    default:
      return reason;
  }
}

/** Roles that may decide verdicts, merge and run outreach campaigns (server checks too). */
export function isVendorManager(role: string | null | undefined, isSuperAdmin: boolean): boolean {
  return isSuperAdmin || role === 'owner' || role === 'admin' || role === 'manager';
}

export function isVendorAdmin(role: string | null | undefined, isSuperAdmin: boolean): boolean {
  return isSuperAdmin || role === 'owner' || role === 'admin';
}

/** Readable error text for a toast. */
export function errText(err: unknown, t: AppT): string {
  return (err as { message?: string } | null)?.message || t('app.unknown');
}

export const RATE_UNITS = ['sqft', 'sqm', 'running ft', 'ton', 'kg', 'piece', 'box', 'slab', 'block', 'truck', 'trip', 'day'];
export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED'];
