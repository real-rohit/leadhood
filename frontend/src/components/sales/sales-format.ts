import { useQuery } from '@tanstack/react-query';
import type { AppKey, AppT } from '@/i18n/app';
import {
  SALES_KEYS,
  SalesService,
  type SaleItem,
  type SaleListItem,
  type SaleSource,
  type SaleStatus,
} from '@/services/sales.service';
import { formatMoney } from '@/components/proformas/status';

/** Badge colour (theme colour names) and label per sale status. */
export const SALE_STATUS: Record<SaleStatus, { color: string; label: AppKey }> = {
  booked: { color: 'blue', label: 'webSalesLedger.st.booked' },
  dispatched: { color: 'violet', label: 'webSalesLedger.st.dispatched' },
  paid: { color: 'green', label: 'webSalesLedger.st.paid' },
  cancelled: { color: 'gray', label: 'webSalesLedger.st.cancelled' },
};

export const SALE_STATUSES: SaleStatus[] = ['booked', 'dispatched', 'paid', 'cancelled'];
export const SALE_SOURCES: SaleSource[] = ['form_entry', 'proforma', 'trade_deal', 'manual', 'import'];

export const sourceLabel = (t: AppT, s: SaleSource | string) =>
  (SALE_SOURCES as string[]).includes(s) ? t(`webSalesLedger.src.${s}` as AppKey) : s;

/** Money with no decimals when whole (calm table numbers). */
export function saleMoney(value: number | null | undefined, currency = 'INR') {
  const s = formatMoney(value ?? 0, currency);
  return s.endsWith('.00') ? s.slice(0, -3) : s;
}

export function saleDay(iso: string | null | undefined, locale?: string) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(locale || 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Granite Black × 120 sqft, +2 more" */
export function itemsSummary(t: AppT, items: SaleItem[] | null | undefined) {
  const list = (items ?? []).filter((i) => i.name || i.lotRef || i.family);
  if (!list.length) return '';
  const first = list[0];
  const name = first.name || first.lotRef || first.family || '';
  const qty = first.quantity ? ` × ${first.quantity}${first.unit ? ` ${first.unit}` : ''}` : '';
  const more = list.length > 1 ? ` ${t('webSalesLedger.items.more', { n: list.length - 1 })}` : '';
  return `${name}${qty}${more}`;
}

export const customerOf = (s: SaleListItem) => s.customerDisplayName || s.customerName || s.leadName || s.customerPhone || '—';

/** Sales settings (moduleOn etc.): readable by every member, cached for the session. */
export function useSalesSettings(enabled = true) {
  return useQuery({
    queryKey: SALES_KEYS.settings,
    queryFn: () => SalesService.settings(),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
