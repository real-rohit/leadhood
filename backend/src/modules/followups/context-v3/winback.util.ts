/**
 * P14 win-back: decide whether the reason a lead was lost has changed, and say the true reason in one line.
 * A proposal needs real evidence (a lower price now, a matching product added after the loss, a freight
 * change the owner recorded for their city). No evidence → no proposal. Pure.
 */
import type {
  LostReasonCode,
  LostSnapshot,
  WinbackChangeKind,
} from './contracts.js';

export type CurrentProduct = {
  id: string;
  name: string;
  price: number | null;
  isActive: boolean;
  createdAt: Date;
  categoryId: string | null;
  /** Searchable text: name + colour + tags. */
  text: string;
};

export type FreightChange = {
  id: string;
  city: string;
  note: string;
  createdAt: Date;
};

export type WinbackEvidence = {
  kind: WinbackChangeKind;
  /** One true English sentence for the owner and the drafter. */
  reason: string;
  productId?: string | null;
  productName?: string | null;
  oldPrice?: number | null;
  newPrice?: number | null;
  freightChangeId?: string | null;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\d\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Language words only. The business's own kind words (its material, its trade word) come from its data. */
const STOP = new Set([
  'the',
  'and',
  'for',
  'with',
  'chahiye',
  'wala',
  'wali',
  'koi',
  'hai',
  'sir',
  'please',
  'any',
  'have',
  'you',
  'do',
  'need',
]);

/**
 * Meaningful words of what they wanted. `kindWords` = the business's words that name what it sells in
 * general (business-vocabulary.util.ts: a word in several of its category names, e.g. its material);
 * they say nothing about which product, so they are left out like language words.
 */
export function wantedTerms(
  wanted: string | null | undefined,
  kindWords: Iterable<string> = [],
): string[] {
  const kind = new Set<string>();
  for (const k of kindWords) {
    kind.add(k);
    kind.add(`${k}s`);
    kind.add(`${k}es`);
  }
  return norm(String(wanted || ''))
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP.has(w) && !kind.has(w))
    .slice(0, 6);
}

/** Does a product match what they wanted (every meaningful word, or two of three for longer asks)? */
export function matchesWanted(p: CurrentProduct, terms: string[]): boolean {
  if (!terms.length) return false;
  const text = ` ${norm(`${p.name} ${p.text}`)} `;
  const hit = terms.filter((t) => text.includes(` ${t}`)).length;
  return terms.length <= 2
    ? hit === terms.length
    : hit >= Math.ceil((terms.length * 2) / 3);
}

const money = (n: number) =>
  `₹${Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toFixed(2)}`;

export function detectWinbackChange(input: {
  reason: LostReasonCode;
  snapshot: LostSnapshot;
  lostAt: Date;
  products: CurrentProduct[];
  /** Product ids D2 still lists as not stocked for their ask (empty = D2 does not block). */
  stillNotStocked: boolean;
  freightChanges: FreightChange[];
  minDropPercent: number;
  /** The business's kind words (see wantedTerms). */
  kindWords?: Iterable<string>;
}): WinbackEvidence | null {
  const s = input.snapshot || {};
  if (input.reason === 'price_too_high') {
    let best: WinbackEvidence | null = null;
    for (const was of s.products || []) {
      if (was.price == null || was.price <= 0) continue;
      const now = input.products.find((p) => p.id === was.id);
      if (!now || !now.isActive || now.price == null || now.price <= 0)
        continue;
      const drop = ((was.price - now.price) / was.price) * 100;
      if (drop + 1e-9 < input.minDropPercent) continue;
      if (
        !best ||
        (best.oldPrice! - best.newPrice!) / best.oldPrice! < drop / 100
      ) {
        best = {
          kind: 'price_drop',
          reason: `The price of ${now.name} went down from ${money(was.price)} to ${money(now.price)}${was.unit ? ` per ${was.unit}` : ''} since they last asked.`,
          productId: now.id,
          productName: now.name,
          oldPrice: was.price,
          newPrice: now.price,
        };
      }
    }
    return best;
  }
  if (input.reason === 'not_stocked' || input.reason === 'shade_or_design') {
    if (input.stillNotStocked) return null;
    const terms = wantedTerms(s.wanted, input.kindWords);
    const fresh = input.products
      .filter(
        (p) =>
          p.isActive && p.createdAt > input.lostAt && matchesWanted(p, terms),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const p = fresh[0];
    if (!p) return null;
    return {
      kind: input.reason === 'not_stocked' ? 'now_in_stock' : 'new_arrival',
      reason:
        input.reason === 'not_stocked'
          ? `${p.name} is now in stock; they asked for "${String(s.wanted).slice(0, 60)}" and we did not have it then.`
          : `A new lot arrived that matches the look they wanted ("${String(s.wanted).slice(0, 60)}"): ${p.name}.`,
      productId: p.id,
      productName: p.name,
      newPrice: p.price,
    };
  }
  if (input.reason === 'freight_or_distance') {
    const city = norm(String(s.city || ''));
    if (!city) return null;
    const c = input.freightChanges
      .filter((f) => f.createdAt > input.lostAt && norm(f.city) === city)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (!c) return null;
    return {
      kind: 'freight_changed',
      reason: `Freight to ${s.city} changed: ${c.note.slice(0, 140)}`,
      freightChangeId: c.id,
    };
  }
  return null;
}

/** Day key for the daily cap. */
export function dayKey(d: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}
