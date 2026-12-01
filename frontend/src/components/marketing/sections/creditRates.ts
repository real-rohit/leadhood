/**
 * What one AI credit buys on the website pricing section (cards, "What credits buy", calculator).
 * Approximate credits per job at today's margin, from `ai_usage_logs` averages — see
 * docs/billing/ai-credits-plan.md (§ "what one credit buys"). Change them here only.
 */
export const CREDIT_RATES = {
  /** One customer chat handled end to end by AI (reply + checks + notes). */
  chat: 3,
  /** One AI product photo. */
  photo: 10,
  /** One 30-second product video (voice + photos). */
  shortVideo: 30,
  /** One 8-second AI-generated video clip. */
  aiClip: 100,
} as const;

/** Calculator days per month (chats are asked per day). */
export const DAYS_PER_MONTH = 30;

export type CreditPlanId = 'starter' | 'growth' | 'business';
export type TopupPack = { priceInr: number; credits: number };

/** Rounds down to two significant digits: 2,333 → 2,300, 233 → 230 (the "that's about" line). */
export function aboutCount(credits: number, rate: number): number {
  const n = Math.floor(credits / rate);
  if (n < 100) return n;
  const step = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.floor(n / step) * step;
}

export function monthlyCredits(chatsPerDay: number, photos: number, videos: number): number {
  return chatsPerDay * DAYS_PER_MONTH * CREDIT_RATES.chat + photos * CREDIT_RATES.photo + videos * CREDIT_RATES.shortVideo;
}

export type CreditPick =
  | { kind: 'plan'; plan: CreditPlanId }
  /** Business plus top-ups worth `priceInr` (one pack when `packs` is 1). */
  | { kind: 'topup'; priceInr: number; packs: number };

/**
 * Smallest plan whose monthly credits cover `need`; above Business, the cheapest single pack that
 * covers the gap, else enough of the biggest pack.
 */
export function pickPlan(
  need: number,
  credits: Record<CreditPlanId, number>,
  packs: TopupPack[],
): CreditPick {
  const order: CreditPlanId[] = ['starter', 'growth', 'business'];
  const plan = order.find((id) => credits[id] >= need);
  if (plan) return { kind: 'plan', plan };
  const gap = need - credits.business;
  const sorted = [...packs].filter((p) => p.credits > 0).sort((a, b) => a.priceInr - b.priceInr);
  if (!sorted.length) return { kind: 'plan', plan: 'business' };
  const one = sorted.find((p) => p.credits >= gap);
  if (one) return { kind: 'topup', priceInr: one.priceInr, packs: 1 };
  const biggest = sorted.reduce((a, b) => (b.credits > a.credits ? b : a));
  const count = Math.ceil(gap / biggest.credits);
  return { kind: 'topup', priceInr: count * biggest.priceInr, packs: count };
}
