import type { AppKey } from '@/i18n/app';
import type { ProformaStatus } from '@/services/documents.service';

/** Badge colour (theme colour names) and label per PI status. */
export const PROFORMA_STATUS: Record<ProformaStatus, { color: string; label: AppKey }> = {
  draft: { color: 'gray', label: 'webDocs.st.draft' },
  pending_approval: { color: 'orange', label: 'webDocs.st.pendingApproval' },
  approved: { color: 'blue', label: 'webDocs.st.approved' },
  sent: { color: 'indigo', label: 'webDocs.st.sent' },
  viewed: { color: 'violet', label: 'webDocs.st.viewed' },
  accepted: { color: 'green', label: 'webDocs.st.accepted' },
  rejected: { color: 'red', label: 'webDocs.st.rejected' },
  expired: { color: 'yellow', label: 'webDocs.st.expired' },
  cancelled: { color: 'dark', label: 'webDocs.st.cancelled' },
  revised: { color: 'gray', label: 'webDocs.st.revised' },
};

export const STATUS_FILTERS: ProformaStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'viewed',
  'accepted',
  'rejected',
  'expired',
  'cancelled',
];

export function formatMoney(amount: number | string | null | undefined, currency = 'INR') {
  const n = Number(amount) || 0;
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  // Sign goes before the symbol: −₹0.06, not ₹-0.06.
  const v = Math.abs(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = n < 0 ? '−' : '';
  return currency === 'INR' ? `${sign}₹${v}` : `${sign}${currency} ${v}`;
}

export function formatDay(iso?: string | null) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d && m && y ? `${d}-${m}-${y}` : String(iso);
}
