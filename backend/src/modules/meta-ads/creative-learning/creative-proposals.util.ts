import type { CreativeProposalKind } from '../../../core/database/schema/meta_creative_learning.js';
import {
  checkClaims,
  type BusinessFacts,
  type ClaimsResult,
} from './claims-check.util.js';
import type { VarietyRead } from './creative-checks.util.js';
import type {
  AttributeGroup,
  CreativeOutcomeRow,
} from './creative-insights.util.js';
import type {
  SellableProduct,
  SellingItem,
} from './creative-learning.repository.js';
import {
  assertCorrelationWording,
  type Verdict,
} from './creative-stats.util.js';
import { normaliseText, tagValue } from './creative-tags.util.js';

/**
 * Creative proposals (package M3). Briefs are built only from the business's own records: what
 * sold (sales ledger), what is in stock with a photo (truth cards / products), proof counts
 * (deliveries, visits) and what the ads' leads did. Every line of proposed copy passes the claims
 * check; removed lines are kept in `claims.removed` so the owner sees what was taken out and why.
 * Nothing here publishes anything: a person accepting a brief makes a Leadhood draft.
 */

export interface CreativeBrief {
  productId: string | null;
  productName: string | null;
  family: string | null;
  format: 'image' | 'video' | 'carousel';
  hookType: string;
  destination: 'whatsapp' | 'form';
  headline: string;
  primaryText: string;
  mediaUrl: string | null;
  /** What a person still has to do before it can run (e.g. shoot a video). */
  todo: string[];
  /** Notes for the person writing the ad: approved best-seller lines (P9 playbook). */
  sellerNotes: string[];
}

export interface ProposalDraft {
  kind: CreativeProposalKind;
  subjectKey: string;
  adId?: string | null;
  adsetId?: string | null;
  title: string;
  reason: string;
  brief: CreativeBrief | Record<string, unknown>;
  evidence: Record<string, unknown>;
  claims: {
    headline?: ClaimsResult;
    primaryText?: ClaimsResult;
    removed: Array<{ sentence: string; why: string; kind?: string | null }>;
  };
}

export interface ProposalInput {
  facts: BusinessFacts & { sellable: SellableProduct[] };
  selling: { items: SellingItem[]; families: SellingItem[] };
  groups: AttributeGroup[];
  rows: CreativeOutcomeRow[];
  variety: VarietyRead[];
  sellerLines: Array<{ text: string; family: string | null }>;
  maxNewBriefs: number;
  minLeads: number;
  currency: string;
}

const RANK: Record<Verdict, number> = {
  clearly_better: 0,
  leaning_better: 1,
  about_the_same: 2,
  not_enough_data: 3,
  leaning_worse: 4,
  clearly_worse: 5,
};

function bestValue(
  groups: AttributeGroup[],
  key: 'format' | 'hookType',
  allowed: string[],
  fallback: string,
): { value: string; group: AttributeGroup | null } {
  const g = groups
    .filter(
      (x) =>
        x.key === key &&
        allowed.includes(x.value) &&
        x.qualified.verdict !== 'leaning_worse' &&
        x.qualified.verdict !== 'clearly_worse',
    )
    .sort(
      (a, b) =>
        RANK[a.qualified.verdict] - RANK[b.qualified.verdict] ||
        (b.outcome.qualifiedRate.rate ?? 0) -
          (a.outcome.qualifiedRate.rate ?? 0),
    )[0];
  return g && g.qualified.verdict !== 'not_enough_data'
    ? { value: g.value, group: g }
    : { value: fallback, group: g ?? null };
}

const money = (v: number, currency: string) =>
  currency === 'INR'
    ? `₹${Math.round(v).toLocaleString('en-IN')}`
    : `${currency} ${Math.round(v)}`;
const unitText = (u: string | null) =>
  // business-words: ok (unit spelling)
  u ? u.replace(/^sq\.?\s?ft$/i, 'sqft') : null;

/** Template copy from facts only (English; the owner can edit it in the draft). */
export function templateCopy(
  p: SellableProduct,
  family: string | null,
  hookType: string,
  facts: BusinessFacts,
  currency: string,
): { headline: string; primaryText: string } {
  const lines: string[] = [];
  const unit = unitText(p.unit);
  const priceLine = p.price
    ? `${p.name} at ${money(p.price, currency)}${unit ? ` per ${unit}` : ''}.`
    : null;
  const stockLine =
    p.stockQty && p.stockQty > 0
      ? `${p.name}: ${Math.round(p.stockQty)}${unit ? ` ${unit}` : ''} in stock.`
      : p.inStock
        ? `${p.name} is in stock.`
        : null;
  if (hookType === 'price' && priceLine) lines.push(priceLine);
  else if (hookType === 'stock' && stockLine) lines.push(stockLine);
  else if (hookType === 'factory_direct')
    lines.push(`${family ?? p.name} straight from our factory.`);
  else lines.push(family ? `${p.name}, ${family}.` : `${p.name}.`);
  if (hookType !== 'price' && priceLine) lines.push(priceLine);
  if (hookType !== 'stock' && stockLine) lines.push(stockLine);
  if (facts.deliveries >= 10)
    lines.push(`${facts.deliveries} orders delivered so far.`);
  if (facts.visits >= 10) lines.push(`${facts.visits} customer visits so far.`);
  lines.push('Message us on WhatsApp for photos and the rate for your area.');
  return {
    headline: `${p.name}${stockLine ? ' — in stock' : ''}`.slice(0, 80),
    primaryText: lines.join('\n'),
  };
}

/** Runs the claims check on a brief's copy; failing lines are dropped and listed. */
export function checkBrief(
  brief: CreativeBrief,
  facts: BusinessFacts,
): { brief: CreativeBrief; claims: ProposalDraft['claims'] } {
  const scope = {
    productIds: brief.productId ? [brief.productId] : [],
    families: brief.family ? [brief.family] : [],
  };
  const headline = checkClaims(brief.headline, facts, scope);
  const primaryText = checkClaims(brief.primaryText, facts, scope);
  const removed = [...headline.removed, ...primaryText.removed].map((r) => ({
    sentence: r.sentence,
    why: r.why,
    kind: r.claims.find((c) => !c.ok)?.kind ?? null,
  }));
  return {
    brief: {
      ...brief,
      headline: headline.text || brief.productName || brief.family || 'New ad',
      primaryText: primaryText.text,
    },
    claims: { headline, primaryText, removed },
  };
}

function pickProduct(
  family: string,
  sellable: SellableProduct[],
  items: SellingItem[],
): SellableProduct | null {
  const fam = normaliseText(family);
  const inFamily = sellable.filter(
    (s) => s.imageUrl && normaliseText(s.family) === fam,
  );
  const stocked = inFamily.filter(
    (s) => s.inStock === true || (s.stockQty ?? 0) > 0,
  );
  const soldIds = new Set(
    items.filter((i) => i.productId).map((i) => i.productId),
  );
  const pick = (list: SellableProduct[]) =>
    list.find((s) => soldIds.has(s.productId)) ?? list[0] ?? null;
  if (stocked.length) return pick(stocked);
  // No stock on record for any lot of this family (truth cards not filled): offer a lot with a
  // photo whose stock is unknown, never one marked out of stock. The brief says to check stock.
  const anyKnown = inFamily.some(
    (s) => s.inStock !== null || s.stockQty !== null,
  );
  return anyKnown ? null : pick(inFamily.filter((s) => s.inStock !== false));
}

export function newCreativeProposals(input: ProposalInput): ProposalDraft[] {
  const out: ProposalDraft[] = [];
  const { facts, selling, groups } = input;
  const shownFamilies = new Map<string, number>();
  for (const r of input.rows) {
    const f = tagValue(r.tags, 'family');
    if (f && r.outcome.spend > 0)
      shownFamilies.set(f, (shownFamilies.get(f) ?? 0) + r.outcome.spend);
  }
  const format = bestValue(
    groups,
    'format',
    ['image', 'video', 'carousel'],
    'image',
  );
  for (const fam of selling.families) {
    if (out.length >= input.maxNewBriefs) break;
    const p = pickProduct(fam.family!, facts.sellable, selling.items);
    if (!p) continue;
    const hookAllowed = [
      'stock',
      'price',
      'quality',
      ...(/(factory|manufactur)/i.test(facts.profileText)
        ? ['factory_direct']
        : []),
    ];
    const hook = bestValue(
      groups,
      'hookType',
      hookAllowed,
      (p.stockQty ?? 0) > 0 || p.inStock
        ? 'stock'
        : p.price
          ? 'price'
          : 'quality',
    );
    const copy = templateCopy(p, fam.family, hook.value, facts, input.currency);
    const fmt = format.value as CreativeBrief['format'];
    const draft: CreativeBrief = {
      productId: p.productId,
      productName: p.name,
      family: fam.family,
      format: fmt,
      hookType: hook.value,
      destination: 'whatsapp',
      headline: copy.headline,
      primaryText: copy.primaryText,
      mediaUrl: p.imageUrl,
      todo: [
        ...(fmt === 'video'
          ? [
              'Shoot a short video of this lot (the draft starts with its photo).',
            ]
          : fmt === 'carousel'
            ? ['Add more photos of the lot as carousel cards in Ads Manager.']
            : []),
        ...(p.inStock !== true && !((p.stockQty ?? 0) > 0)
          ? ['Stock of this lot is not on record: check it before the ad runs.']
          : []),
      ],
      sellerNotes: input.sellerLines
        .filter((l) => !l.family || l.family === fam.family)
        .slice(0, 3)
        .map((l) => l.text),
    };
    const checked = checkBrief(draft, facts);
    const spentOnIt = shownFamilies.get(fam.family!) ?? 0;
    const bestHook = groups
      .filter(
        (g) =>
          g.key === 'hookType' &&
          (g.qualified.verdict === 'clearly_better' ||
            g.qualified.verdict === 'leaning_better'),
      )
      .sort((x, y) => RANK[x.qualified.verdict] - RANK[y.qualified.verdict])[0];
    const hookLine =
      hook.group && hook.group.qualified.verdict !== 'not_enough_data'
        ? ` Ads opening with a ${hook.value.replace('_', ' ')} line went with a ${hook.group.qualified.label.toLowerCase()} qualified rate (${hook.group.qualified.group.k} of ${hook.group.qualified.group.n} leads).`
        : bestHook
          ? ` Ads opening with a ${bestHook.value.replace('_', ' ')} line went with a ${bestHook.qualified.label.toLowerCase()} qualified rate (${bestHook.qualified.group.k} of ${bestHook.qualified.group.n} leads); this brief opens with what the records back, so a person can rewrite the opening that way.`
          : ` Not enough ad data yet to say which opening line goes with better leads.`;
    const reason = assertCorrelationWording(
      `${fam.family} sold ${fam.sales} time${fam.sales === 1 ? '' : 's'} in the sales record, and ${p.name} has a photo${p.inStock === true || (p.stockQty ?? 0) > 0 ? ' and is in stock' : ' (stock not on record)'}.` +
        (spentOnIt > 0
          ? ` Current ads spent ${money(spentOnIt, input.currency)} showing it.`
          : ' No current ad shows it.') +
        hookLine,
    );
    out.push({
      kind: 'new_creative',
      subjectKey: `family:${fam.family}`,
      title: `New ad: ${p.name} (${fam.family})`,
      reason,
      brief: checked.brief,
      evidence: {
        familySales: fam.sales,
        familySaleValue: fam.value,
        product: {
          id: p.productId,
          stockQty: p.stockQty,
          inStock: p.inStock,
          price: p.price,
        },
        deliveries: facts.deliveries,
        visits: facts.visits,
        adSpendShowingFamily: spentOnIt,
        format: format.group
          ? {
              value: format.value,
              verdict: format.group.qualified.verdict,
              k: format.group.qualified.group.k,
              n: format.group.qualified.group.n,
            }
          : { value: format.value, verdict: 'not_enough_data' },
        hookType: hook.group
          ? {
              value: hook.value,
              verdict: hook.group.qualified.verdict,
              k: hook.group.qualified.group.k,
              n: hook.group.qualified.group.n,
            }
          : { value: hook.value, verdict: 'not_enough_data' },
        sellerLines: draft.sellerNotes.length,
        smallSample: fam.sales < 5,
      },
      claims: checked.claims,
    });
  }
  return out;
}

/** Pause or refresh suggestions for tired or junk-heavy creatives. */
export function pauseAndRefreshProposals(
  input: ProposalInput,
): ProposalDraft[] {
  const out: ProposalDraft[] = [];
  for (const r of input.rows) {
    if (r.outcome.spend <= 0 || r.fatigue.state === 'stopped') continue;
    const name = r.adName ?? r.adId;
    const junkBad =
      (r.vsRest.junk.verdict === 'clearly_worse' ||
        r.vsRest.junk.verdict === 'leaning_worse') &&
      (r.outcome.junkRate.rate ?? 0) >= 0.3;
    const qualBad =
      r.vsRest.qualified.verdict === 'clearly_worse' &&
      r.outcome.qualified === 0;
    if (junkBad || qualBad) {
      const why = junkBad
        ? `${r.outcome.junk} of ${r.outcome.leads} leads from this ad were junk, against ${Math.round((r.vsRest.junk.rest.rate ?? 0) * 100)}% for the other ads (${r.vsRest.junk.label.toLowerCase()}).`
        : `None of ${r.outcome.leads} leads from this ad reached qualified, against ${Math.round((r.vsRest.qualified.rest.rate ?? 0) * 100)}% for the other ads (${r.vsRest.qualified.label.toLowerCase()}).`;
      out.push({
        kind: 'pause',
        subjectKey: `ad:${r.adId}`,
        adId: r.adId,
        adsetId: r.adsetId,
        title: `Pause: ${name}`,
        reason: assertCorrelationWording(why),
        brief: { action: 'pause', adId: r.adId },
        evidence: {
          leads: r.outcome.leads,
          junk: r.outcome.junk,
          qualified: r.outcome.qualified,
          spend: r.outcome.spend,
          junkWhy: r.junkWhy,
          verdicts: {
            junk: r.vsRest.junk.verdict,
            qualified: r.vsRest.qualified.verdict,
          },
        },
        claims: { removed: [] },
      });
      continue;
    }
    if (r.fatigue.state === 'tired' || r.fatigue.state === 'tiring') {
      const curFormat = tagValue(r.tags, 'format');
      const curHook = tagValue(r.tags, 'hookType');
      const fam = tagValue(r.tags, 'family');
      const productId = r.tags.product?.ref ?? null;
      const p =
        (productId &&
          input.facts.sellable.find(
            (s) => s.productId === productId && s.imageUrl,
          )) ||
        (fam
          ? pickProduct(fam, input.facts.sellable, input.selling.items)
          : null);
      const format = (
        curFormat === 'video' ? 'image' : 'video'
      ) as CreativeBrief['format'];
      const hookType = curHook === 'stock' ? 'price' : 'stock';
      const brief: CreativeBrief | null = p
        ? {
            productId: p.productId,
            productName: p.name,
            family: p.family,
            format,
            hookType,
            destination:
              tagValue(r.tags, 'destination') === 'form' ? 'form' : 'whatsapp',
            ...templateCopy(p, p.family, hookType, input.facts, input.currency),
            mediaUrl: p.imageUrl,
            todo:
              format === 'video'
                ? [
                    'Shoot a short video of this lot (the draft starts with its photo).',
                  ]
                : [],
            sellerNotes: [],
          }
        : null;
      const checked = brief ? checkBrief(brief, input.facts) : null;
      out.push({
        kind: 'refresh',
        subjectKey: `ad:${r.adId}`,
        adId: r.adId,
        adsetId: r.adsetId,
        title: `Refresh: ${name}`,
        reason: assertCorrelationWording(
          `${r.fatigue.state === 'tired' ? 'This ad looks tired' : 'This ad may be tiring'}: ${r.fatigue.reasons.join(' ')}`,
        ),
        brief: checked?.brief ?? {
          action: 'refresh',
          adId: r.adId,
          note: 'No product with a photo is known for this ad; make a new picture or video in Ads Manager.',
        },
        evidence: {
          fatigue: r.fatigue,
          spend: r.outcome.spend,
          leads: r.outcome.leads,
        },
        claims: checked?.claims ?? { removed: [] },
      });
    }
  }
  return out;
}

/** Ad sets whose creatives look alike, with what kind of different creative is missing. */
export function varietyProposals(input: ProposalInput): ProposalDraft[] {
  return input.variety
    .filter((v) => v.flagged)
    .map((v) => {
      const top = v.suggestions[0];
      const reason = assertCorrelationWording(
        `${v.duplicatePairs.length} of ${v.pairs} pairs of ads in this ad set look alike (same picture, same text, or same product, format and opening line). Meta may treat near-identical ads as one.` +
          (top ? ` Missing: ${top.why}` : ''),
      );
      return {
        kind: 'variety' as const,
        subjectKey: `adset:${v.adsetId}`,
        adsetId: v.adsetId,
        title: `More variety: ${v.adsetName ?? v.adsetId}`,
        reason,
        brief: {
          suggestions: v.suggestions,
          lookAlikeGroups: v.lookAlikeGroups,
        },
        evidence: {
          creatives: v.creatives,
          pairs: v.pairs,
          duplicatePairs: v.duplicatePairs,
          formats: v.formats,
          hookTypes: v.hookTypes,
          families: v.families,
        },
        claims: { removed: [] },
      };
    });
}

/** The campaign-builder draft spec for an accepted brief (Leadhood only; nothing goes to Meta). */
export function draftSpecFromBrief(brief: CreativeBrief): {
  name: string;
  spec: Record<string, unknown>;
} {
  return {
    name: `Creative idea: ${brief.productName ?? brief.family ?? 'new ad'}`.slice(
      0,
      200,
    ),
    spec: {
      objective: brief.destination === 'form' ? 'instant_form' : 'whatsapp',
      creative: {
        sourceType: brief.productId ? 'product' : null,
        sourceId: brief.productId,
        mediaType: 'image',
        mediaUrl: brief.mediaUrl,
        primaryText: brief.primaryText,
        headline: brief.headline,
      },
    },
  };
}

export function isBrief(b: unknown): b is CreativeBrief {
  return Boolean(
    b &&
    typeof b === 'object' &&
    typeof (b as any).headline === 'string' &&
    typeof (b as any).primaryText === 'string',
  );
}
