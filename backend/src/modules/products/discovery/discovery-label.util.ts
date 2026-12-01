/**
 * "Check AI matches": what a label means, accuracy from labels, replay scoring and the small
 * settings grid "Suggest better settings" tries. Pure functions; the service feeds them rows.
 *
 * Verdicts (one per search):
 * - right          the first product shown was the right one
 * - wrong_product  the right product is `correctProductId` (shown lower, or not at all)
 * - not_have       we do not sell it: the right answer was "not in the catalog"
 * - not_product    the customer photo shows no product: the right answer was "not a product"
 */
import type { ProductDiscoverySettings } from './product-discovery-settings.util.js';

export type LabelVerdict =
  'right' | 'wrong_product' | 'not_have' | 'not_product';
export type LabelKind = 'photo' | 'text';
export const LABEL_VERDICTS: readonly LabelVerdict[] = [
  'right',
  'wrong_product',
  'not_have',
  'not_product',
];

/** The answer a search should have given. */
export type Expected = { productId: string | null; empty: boolean };

export function expectedAnswer(input: {
  verdict: LabelVerdict;
  correctProductId?: string | null;
  shownIds: string[];
}): Expected {
  if (input.verdict === 'not_have' || input.verdict === 'not_product')
    return { productId: null, empty: true };
  if (input.verdict === 'right')
    return {
      productId: input.correctProductId || input.shownIds[0] || null,
      empty: false,
    };
  return { productId: input.correctProductId || null, empty: false };
}

/** 1-based place of the expected product in what was shown; 0 = not shown. */
export function rankOf(shownIds: string[], productId: string | null): number {
  if (!productId) return 0;
  const i = shownIds.indexOf(productId);
  return i < 0 ? 0 : i + 1;
}

/** Same product under another lot / spelling counts as found: `sameItem` maps an id to its group. */
export type SameItem = (id: string) => string;

/** Did a result get this case right, at 1 and within 3? */
export function judge(
  expected: Expected,
  shownIds: string[],
  sameItem: SameItem = (id) => id,
): { top1: boolean; top3: boolean; rank: number } {
  if (expected.empty) {
    const ok = shownIds.length === 0;
    return { top1: ok, top3: ok, rank: ok ? 1 : 0 };
  }
  if (!expected.productId) return { top1: false, top3: false, rank: 0 };
  const want = sameItem(expected.productId);
  const i = shownIds.findIndex(
    (id) => id === expected.productId || sameItem(id) === want,
  );
  const rank = i < 0 ? 0 : i + 1;
  return { top1: rank === 1, top3: rank >= 1 && rank <= 3, rank };
}

export type LabelledCase = {
  id: string;
  kind: LabelKind;
  verdict: LabelVerdict;
  expected: Expected;
};

export type Accuracy = {
  photo: {
    labelled: number;
    top1: number;
    top3: number;
    top1Pct: number | null;
    top3Pct: number | null;
  };
  text: {
    labelled: number;
    right: number;
    wrong: number;
    rightPct: number | null;
  };
  /** Photo top-1 and text right together: the one number the 90% goal is about. */
  overall: { labelled: number; right: number; rightPct: number | null };
};

const pct = (a: number, b: number): number | null =>
  b > 0 ? Math.round((a / b) * 1000) / 10 : null;

/** Accuracy of a set of results against the labelled answers. `shown` per case id. */
export function accuracyOf(
  cases: LabelledCase[],
  shown: Map<string, string[]>,
  sameItem: SameItem = (id) => id,
): Accuracy {
  let p = 0;
  let p1 = 0;
  let p3 = 0;
  let t = 0;
  let tRight = 0;
  for (const c of cases) {
    const ids = shown.get(c.id);
    if (!ids) continue;
    const j = judge(c.expected, ids, sameItem);
    if (c.kind === 'photo') {
      p++;
      if (j.top1) p1++;
      if (j.top3) p3++;
    } else {
      t++;
      if (j.top1) tRight++;
    }
  }
  return {
    photo: {
      labelled: p,
      top1: p1,
      top3: p3,
      top1Pct: pct(p1, p),
      top3Pct: pct(p3, p),
    },
    text: {
      labelled: t,
      right: tRight,
      wrong: t - tRight,
      rightPct: pct(tRight, t),
    },
    overall: {
      labelled: p + t,
      right: p1 + tRight,
      rightPct: pct(p1 + tRight, p + t),
    },
  };
}

/** Labels as given: what the customer really got (the shown list stored with the label). */
export function accuracyFromLabels(
  rows: Array<{
    id: string;
    kind: LabelKind;
    verdict: LabelVerdict;
    correctProductId: string | null;
    shownIds: string[];
  }>,
  sameItem?: SameItem,
): Accuracy {
  const cases = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    verdict: r.verdict,
    expected: expectedAnswer(r),
  }));
  return accuracyOf(
    cases,
    new Map(rows.map((r) => [r.id, r.shownIds])),
    sameItem,
  );
}

export type AccuracyChange = {
  before: Accuracy;
  after: Accuracy;
  /** Cases right before and wrong after (and the other way). */
  broke: string[];
  fixed: string[];
  /** The change makes labelled searches worse overall (more broke than fixed). */
  worse: boolean;
};

export function compareRuns(
  cases: LabelledCase[],
  before: Map<string, string[]>,
  after: Map<string, string[]>,
  sameItem: SameItem = (id) => id,
): AccuracyChange {
  const broke: string[] = [];
  const fixed: string[] = [];
  for (const c of cases) {
    const b = before.get(c.id);
    const a = after.get(c.id);
    if (!b || !a) continue;
    const jb = judge(c.expected, b, sameItem);
    const ja = judge(c.expected, a, sameItem);
    if (jb.top1 && !ja.top1) broke.push(c.id);
    if (!jb.top1 && ja.top1) fixed.push(c.id);
  }
  return {
    before: accuracyOf(cases, before, sameItem),
    after: accuracyOf(cases, after, sameItem),
    broke,
    fixed,
    worse: broke.length > fixed.length,
  };
}

/** One point of the grid "Suggest better settings" tries. */
export type SettingsPatch = Partial<
  Pick<
    ProductDiscoverySettings,
    | 'photoStrictness'
    | 'photoAiMinScore'
    | 'textStrictness'
    | 'nameWeight'
    | 'keywordWeight'
    | 'meaningWeight'
  >
>;

const WEIGHT_PRESETS: SettingsPatch[] = [
  { nameWeight: 100, keywordWeight: 60, meaningWeight: 40 },
  { nameWeight: 100, keywordWeight: 40, meaningWeight: 70 },
  { nameWeight: 100, keywordWeight: 80, meaningWeight: 20 },
];

/**
 * A small grid over the main knobs (≤ 27 points without the AI check, ≤ 81 with it). Photo knobs
 * only matter with photo labels, text knobs only with text labels, so the grid shrinks to what the
 * labelled set can judge.
 */
export function settingsGrid(opts: {
  photo: boolean;
  text: boolean;
  aiCheck: boolean;
}): SettingsPatch[] {
  const photo: SettingsPatch[] = opts.photo
    ? (['strict', 'balanced', 'loose'] as const).flatMap((photoStrictness) =>
        opts.aiCheck
          ? [4, 5, 6].map((photoAiMinScore) => ({
              photoStrictness,
              photoAiMinScore,
            }))
          : [{ photoStrictness }],
      )
    : [{}];
  const text: SettingsPatch[] = opts.text
    ? (['strict', 'balanced', 'loose'] as const).flatMap((textStrictness) =>
        WEIGHT_PRESETS.map((w) => ({ textStrictness, ...w })),
      )
    : [{}];
  return photo.flatMap((p) => text.map((t) => ({ ...p, ...t })));
}

/** Higher is better: overall right, then photo top-3, then fewer changes from the current settings. */
export function gridScore(a: Accuracy, changes: number): number {
  return a.overall.right * 1000 + a.photo.top3 * 10 - changes * 0.01;
}

export function patchChanges(
  base: ProductDiscoverySettings,
  patch: SettingsPatch,
): number {
  return Object.entries(patch).filter(
    ([k, v]) => (base as Record<string, unknown>)[k] !== v,
  ).length;
}

/** Only the keys that differ from the current settings. */
export function patchDiff(
  base: ProductDiscoverySettings,
  patch: SettingsPatch,
): SettingsPatch {
  return Object.fromEntries(
    Object.entries(patch).filter(
      ([k, v]) => (base as Record<string, unknown>)[k] !== v,
    ),
  );
}

export type WeekPoint = {
  weekStart: string;
  searches: number;
  zeroResults: number;
  zeroResultPct: number | null;
  labelled: number;
  right: number;
  rightPct: number | null;
};

/**
 * A drop worth an alert: this week vs the average of the weeks before (at least 2 of them), by
 * at least `points` percentage points, with enough data on both sides.
 */
export function detectDrops(
  weeks: WeekPoint[],
  points: number,
): Array<{ metric: 'accuracy' | 'found'; now: number; before: number }> {
  if (weeks.length < 3) return [];
  const [current, ...earlier] = [...weeks].sort((a, b) =>
    b.weekStart.localeCompare(a.weekStart),
  );
  const prior = earlier.slice(0, 4);
  const out: Array<{
    metric: 'accuracy' | 'found';
    now: number;
    before: number;
  }> = [];
  const accPrior = prior.filter((w) => w.labelled >= 5 && w.rightPct !== null);
  if (
    current.labelled >= 5 &&
    current.rightPct !== null &&
    accPrior.length >= 2
  ) {
    const before =
      accPrior.reduce((n, w) => n + w.rightPct!, 0) / accPrior.length;
    if (before - current.rightPct >= points)
      out.push({
        metric: 'accuracy',
        now: current.rightPct,
        before: Math.round(before * 10) / 10,
      });
  }
  const foundPrior = prior.filter(
    (w) => w.searches >= 20 && w.zeroResultPct !== null,
  );
  if (
    current.searches >= 20 &&
    current.zeroResultPct !== null &&
    foundPrior.length >= 2
  ) {
    const now = 100 - current.zeroResultPct;
    const before =
      foundPrior.reduce((n, w) => n + (100 - w.zeroResultPct!), 0) /
      foundPrior.length;
    if (before - now >= points)
      out.push({
        metric: 'found',
        now: Math.round(now * 10) / 10,
        before: Math.round(before * 10) / 10,
      });
  }
  return out;
}
