/**
 * How the planner learns from results (G1.4). Pure functions so the rules are easy to test
 * and to explain to an owner: enquiries and sales count far more than likes.
 */

export interface PostOutcome {
  format: string | null;
  enquiries: number;
  won: number;
  saves: number;
  shares: number;
  reach: number;
}

/** Below this many measured posts the planner keeps the owner's own weights unchanged. */
export const MIN_POSTS_TO_LEARN = 6;
/** A format needs this many posts before its results move its weight. */
export const MIN_POSTS_PER_FORMAT = 2;
/** Learning nudges, never takes over: weights move at most this far. */
export const FACTOR_MIN = 0.6;
export const FACTOR_MAX = 1.8;

/** One number per post: a sale ≫ an enquiry ≫ a save/share ≫ reach. */
export function outcomeScore(o: PostOutcome): number {
  return (
    o.won * 25 +
    o.enquiries * 10 +
    o.saves +
    o.shares +
    Math.min(o.reach, 50_000) / 200
  );
}

/**
 * Multipliers for the planner's format weights: formats that brought more than the
 * business's average get up to 1.8×, weaker ones down to 0.6×. Smoothed so two lucky
 * posts can't swing the plan.
 */
export function formatFactors(outcomes: PostOutcome[]): Record<string, number> {
  const scored = outcomes.filter((o) => o.format);
  if (scored.length < MIN_POSTS_TO_LEARN) return {};
  const avgAll =
    scored.reduce((sum, o) => sum + outcomeScore(o), 0) / scored.length;
  const byFormat = new Map<string, number[]>();
  for (const o of scored) {
    const list = byFormat.get(o.format!) ?? [];
    list.push(outcomeScore(o));
    byFormat.set(o.format!, list);
  }
  const smoothing = avgAll * 0.5 + 1;
  const out: Record<string, number> = {};
  for (const [format, scores] of byFormat) {
    if (scores.length < MIN_POSTS_PER_FORMAT) continue;
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const factor = (avg + smoothing) / (avgAll + smoothing);
    out[format] =
      Math.round(Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, factor)) * 100) /
      100;
  }
  return out;
}

/** The owner's weight (0 = never) times what was learned. */
export function learnedWeights(
  ownerWeights: Record<string, number>,
  factors: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = { ...ownerWeights };
  for (const [format, factor] of Object.entries(factors)) {
    const base = ownerWeights[format] ?? 1;
    out[format] = base <= 0 ? base : Math.round(base * factor * 100) / 100;
  }
  return out;
}

export interface HourReach {
  hour: number;
  reach: number;
}

/**
 * Hours (0–23, business time zone) whose posts reached the most people. Needs at least 8
 * posts in all and 2 per hour, else nothing is suggested.
 */
export function bestHours(
  posts: HourReach[],
  top = 3,
): { hour: number; avgReach: number; posts: number }[] {
  if (posts.length < 8) return [];
  const byHour = new Map<number, number[]>();
  for (const p of posts) {
    const list = byHour.get(p.hour) ?? [];
    list.push(p.reach);
    byHour.set(p.hour, list);
  }
  return [...byHour.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([hour, list]) => ({
      hour,
      avgReach: Math.round(list.reduce((a, b) => a + b, 0) / list.length),
      posts: list.length,
    }))
    .sort((a, b) => b.avgReach - a.avgReach)
    .slice(0, top);
}
