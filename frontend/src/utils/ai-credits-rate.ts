'use client';

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { aiCreditsService } from '@/services/ai-credits.service';

/**
 * Credits are the only AI money users see. The server still prices and logs AI in USD; it sends
 * `creditsPerUsd` (GET /ai/credits, the platform rate: creditsForCostUsd(1)) and screens turn
 * every USD cost or cap into credits with these helpers.
 */

/** Credits a USD cost takes, rounded UP (a paid step never shows as 0). Null while the rate is unknown. */
export function creditsForUsd(usd: number | string | null | undefined, rate: number): number | null {
  if (!(rate > 0)) return null;
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.ceil(n * rate - 1e-9));
}

/** A USD cap (budget, limit) shown as whole credits (rounded to nearest). Null while the rate is unknown. */
export function capCreditsForUsd(usd: number | string | null | undefined, rate: number): number | null {
  if (!(rate > 0)) return null;
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.round(n * rate));
}

/** Credits already used (reports, per-call averages): not rounded up; 4 decimals below 1, 2 below 10, whole above. */
export function spentCreditsForUsd(usd: number | string | null | undefined, rate: number): number | null {
  if (!(rate > 0)) return null;
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const c = n * rate;
  if (c < 1) return Math.round(c * 10_000) / 10_000;
  return c < 10 ? Math.round(c * 100) / 100 : Math.round(c);
}

/** Credits a person typed for a cap → the USD the server stores. */
export function usdForCredits(credits: number | string | null | undefined, rate: number): number {
  const n = Number(credits);
  if (!(rate > 0) || !Number.isFinite(n) || n <= 0) return 0;
  return Math.round((n / rate) * 1_000_000) / 1_000_000;
}

/** The platform's credits per USD (0 until loaded). Shares the ['ai-credits'] query with the banner. */
export function useCreditsPerUsd(): number {
  const { data } = useQuery({
    queryKey: ['ai-credits'],
    queryFn: aiCreditsService.status,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const rate = Number(data?.creditsPerUsd);
  return Number.isFinite(rate) && rate > 0 ? rate : 0;
}

/**
 * `cost(usd)` → "12 credits" (rounded up), `cap(usd)` → "500 credits" (rounded), `spent(usd)` →
 * "0.42 credits" (reports), "…" until the
 * rate has loaded. `rate` for inputs that convert typed credits back to USD.
 */
export function useCreditText() {
  const { t } = useT();
  const rate = useCreditsPerUsd();
  const label = useCallback(
    (n: number | null) =>
      n === null ? '…' : t('webAiCredits.credits', { n: n.toLocaleString('en-IN', { maximumFractionDigits: 4 }) }),
    [t],
  );
  const cost = useCallback((usd: number | string | null | undefined) => label(creditsForUsd(usd, rate)), [label, rate]);
  const cap = useCallback((usd: number | string | null | undefined) => label(capCreditsForUsd(usd, rate)), [label, rate]);
  const spent = useCallback((usd: number | string | null | undefined) => label(spentCreditsForUsd(usd, rate)), [label, rate]);
  return { rate, cost, cap, spent };
}
