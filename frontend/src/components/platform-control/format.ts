import type { AppKey } from '@/i18n/app';
import type { TenantRow } from './api';

/** Platform money is USD (AI provider cost), whole dollars above $10. */
export const fmtUsd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : 0 })}`;

const WEEK = 7 * 86_400_000;

/** Health from the numbers we already have: locked, WhatsApp down, quiet, healthy. */
export function tenantHealth(o: TenantRow): { key: AppKey; color: string } {
  const status = o.subscription?.status ?? 'active';
  if (status === 'expired' || status === 'suspended') return { key: 'webPlatform.health.locked', color: 'danger' };
  if (o.whatsapp.total > o.whatsapp.connected) return { key: 'webPlatform.health.whatsapp', color: 'warning' };
  const last = o.lastActivityAt ? new Date(o.lastActivityAt).getTime() : 0;
  if (Date.now() - last > WEEK) return { key: 'webPlatform.health.quiet', color: 'neutral' };
  return { key: 'webPlatform.health.ok', color: 'success' };
}
