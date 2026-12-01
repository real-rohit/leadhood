import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import type { AdminSubscription } from './types';

dayjs.extend(relativeTime);

export function fromNow(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = dayjs(iso);
  return d.isValid() ? d.fromNow() : '—';
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = dayjs(iso);
  return d.isValid() ? d.format('D MMM YYYY') : '—';
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = dayjs(iso);
  return d.isValid() ? d.format('D MMM YYYY, HH:mm') : '—';
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const plain = new Intl.NumberFormat('en-IN');

export function money(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  return v >= 1000 ? usdWhole.format(v) : usd.format(v);
}

export function num(n: number | null | undefined): string {
  return plain.format(Number(n ?? 0));
}

export function compactNum(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  return v >= 10_000 ? compact.format(v) : plain.format(v);
}

export function subscriptionColor(status?: string | null): string {
  if (status === 'active') return 'success';
  if (status === 'trial') return 'caution';
  if (status === 'expired' || status === 'suspended') return 'danger';
  if (status === 'pending_payment') return 'caution';
  return 'neutral';
}

export function roleColor(role?: string | null): string {
  if (role === 'owner') return 'primary';
  if (role === 'admin') return 'info';
  if (role === 'manager') return 'accent';
  return 'neutral';
}

/** "3d left", "18h left", "Ended 2 days ago" or null when there is no trial clock. */
export function trialNote(sub?: AdminSubscription | null): string | null {
  if (!sub || sub.status !== 'trial') {
    if (sub?.status === 'expired' && sub.trialEndsAt) return `Ended ${fromNow(sub.trialEndsAt)}`;
    return null;
  }
  if (sub.trialStartsOnWhatsApp === true) return 'Starts on first channel connect';
  if (sub.hoursRemaining != null && sub.hoursRemaining <= 48) return `${sub.hoursRemaining}h left`;
  if (sub.daysRemaining != null) return `${sub.daysRemaining}d left`;
  if (sub.trialEndsAt) return `Ends ${fromNow(sub.trialEndsAt)}`;
  return null;
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === 'string' && m) return m;
  }
  return fallback;
}

export const PLAN_OPTIONS = [
  { value: 'trial', label: 'Trial' },
  { value: 'starter', label: 'Starter' },
  { value: 'growth', label: 'Growth' },
  { value: 'business', label: 'Business' },
  { value: 'custom', label: 'Custom' },
];

/** Plans a super admin can switch on by hand (Trial is given with days instead). */
export const PAID_PLAN_OPTIONS = PLAN_OPTIONS.filter((p) => p.value !== 'trial');

export const STATUS_OPTIONS = [
  { value: 'trial', label: 'Trial' },
  { value: 'active', label: 'Active' },
  { value: 'expired', label: 'Expired' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'pending_payment', label: 'Awaiting first payment' },
];

export const ROLE_OPTIONS = [
  { value: 'owner', label: 'Owner' },
  { value: 'admin', label: 'Admin' },
  { value: 'manager', label: 'Manager' },
  { value: 'agent', label: 'Agent' },
];

export function capitalize(s?: string | null): string {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}
