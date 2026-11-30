/**
 * Pure rules of the product truth card (D1): allowed-list enforcement, reading feed values from
 * products.metadata, the standing rules (a person-confirmed value is never overwritten by the AI
 * or the feed), the filterable summary and the one-line catalog index. No database, no AI.
 */
import { lengthMm, type LengthUnitRule } from '../units/length-units.util.js';
import type {
  AttrDef,
  IncomingFact,
  StoredFact,
  TruthValue,
} from './truth-card.types.js';

const MAX_TEXT = 200;
const MAX_LIST = 20;

const lc = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Every word-ish token of a text ("Epoxy : clear plant" → ["epoxy", "clear", "plant"]). */
const words = (s: string) =>
  lc(s)
    .split(/[^a-z0-9-]+/)
    .filter(Boolean);

/** One select value → its allowed (canonical) form, or null when it is not allowed. */
export function canonicalSelect(def: AttrDef, raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const v = lc(String(raw));
  if (!v || v === 'null' || v === 'unknown' || v === 'n/a') return null;
  const allowed = (def.allowedValues || []).map(lc);
  if (!allowed.length) return v.slice(0, 60);
  if (allowed.includes(v)) return v;
  const syn = def.synonyms || {};
  const bySyn = syn[v] ?? Object.entries(syn).find(([k]) => lc(k) === v)?.[1];
  if (bySyn && allowed.includes(lc(bySyn))) return lc(bySyn);
  // A longer feed text naming exactly one allowed value ("Italian Marble" → marble, "Epoxy : GP at
  // plant" → epoxy). Two different values ("Granite Marble") → not known.
  const tokens = words(v);
  const hits = new Set<string>();
  for (const a of allowed) {
    const aw = words(a);
    if (aw.length && aw.every((w) => tokens.includes(w))) hits.add(a);
  }
  for (const [k, target] of Object.entries(syn)) {
    const kw = words(k);
    if (
      kw.length &&
      kw.every((w) => tokens.includes(w)) &&
      allowed.includes(lc(target))
    )
      hits.add(lc(target));
  }
  return hits.size === 1 ? [...hits][0] : null;
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const m = raw.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Allowed-list enforcement for every type. Returns the canonical value, or null when the value is
 * not allowed / not readable (the caller drops it and counts it).
 */
export function normalizeValue(def: AttrDef, raw: unknown): TruthValue {
  if (raw === null || raw === undefined || raw === '') return null;
  switch (def.type) {
    case 'select':
      return canonicalSelect(def, raw);
    case 'multi': {
      const parts = Array.isArray(raw)
        ? raw
        : typeof raw === 'string'
          ? raw.split(/[,;/]+/)
          : [];
      const out: string[] = [];
      for (const p of parts) {
        const c = canonicalSelect(def, p);
        if (c && !out.includes(c)) out.push(c);
      }
      // "none" only makes sense alone.
      if (out.length > 1 && out.includes('none'))
        return out.filter((x) => x !== 'none');
      return out.length ? out : null;
    }
    case 'number': {
      const n = parseNumber(raw);
      return n === null || n < 0 ? null : n;
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      if (typeof raw !== 'string' && typeof raw !== 'number') return null;
      const v = lc(String(raw));
      if (['true', 'yes', '1', 'y'].includes(v)) return true;
      if (['false', 'no', '0', 'n'].includes(v)) return false;
      return null;
    }
    case 'list': {
      const parts = Array.isArray(raw)
        ? raw
        : typeof raw === 'string'
          ? raw.split(/[,;\n]+/)
          : [];
      const out: string[] = [];
      for (const p of parts) {
        if (typeof p !== 'string') continue;
        const s = p.replace(/\s+/g, ' ').trim().slice(0, 80);
        if (s && !out.some((o) => lc(o) === lc(s))) out.push(s);
        if (out.length >= MAX_LIST) break;
      }
      return out.length ? out : null;
    }
    case 'text':
    default: {
      if (typeof raw !== 'string' && typeof raw !== 'number') return null;
      const s = (typeof raw === 'number' ? raw.toString() : raw)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_TEXT);
      return s && lc(s) !== 'null' && lc(s) !== 'nullxnull' ? s : null;
    }
  }
}

/**
 * Thickness and similar: "18 mm", "2 cm", "17-18mm" (the larger), and a bare "18" / "2".
 * F4: with the business's unit rule (Settings → Product fields → Units) a bare number takes the
 * unit the business set, and nothing when it set none. Without a rule (old callers) a bare small
 * number is still read as cm, as before.
 */
export function parseLengthMm(raw: unknown, rule?: LengthUnitRule): number | null {
  if (rule) {
    const mm = lengthMm(raw, rule);
    return mm === null ? null : Math.round(mm);
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const s = lc(String(raw));
  const nums = (s.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!nums.length) return null;
  const n = Math.max(...nums);
  if (/cm/.test(s)) return Math.round(n * 10);
  if (/mm/.test(s)) return n;
  // A bare small number is centimetres (2 / 3 cm slabs); a bare larger one is millimetres.
  return n <= 5 ? Math.round(n * 10) : n;
}

/** "115x38", "104 X 58 inches", or length / height fields → "115 x 38" (+ unit). */
export function parseSize(
  raw: unknown,
  meta: Record<string, unknown>,
): string | null {
  const s = typeof raw === 'string' ? lc(raw) : '';
  const m = s.match(/(\d+(?:\.\d+)?)\s*[x*×]\s*(\d+(?:\.\d+)?)/);
  if (m) {
    const unit = /cm/.test(s) ? ' cm' : /inch|in\b|"/.test(s) ? ' in' : '';
    return `${m[1]} x ${m[2]}${unit}`;
  }
  // business-words: ok (feed field names of the natural-stone preset feed)
  const l = parseNumber(meta.slab_length ?? meta.length);
  // business-words: ok (feed field names of the natural-stone preset feed)
  const h = parseNumber(meta.slab_height ?? meta.height ?? meta.width);
  return l && h ? `${l} x ${h}` : null;
}

/** Read one feed value from products.metadata for a definition (null = nothing usable). */
export function readFeedValue(
  def: AttrDef,
  meta: Record<string, unknown>,
  product: { basePrice?: string | number | null } = {},
  /** F4: the business's unit rule for lengths (absent = the old reading). */
  lengthRule?: LengthUnitRule,
): TruthValue {
  if (!def.feedKey) return null;
  const raw = meta[def.feedKey];
  switch (def.feedParse) {
    case 'length_mm': {
      const n = parseLengthMm(raw, lengthRule);
      return n === null ? null : normalizeValue(def, n);
    }
    case 'size':
      return normalizeValue(def, parseSize(raw, meta));
    case 'money': {
      const n = parseNumber(raw);
      return n && n > 0 ? n : null;
    }
    case 'price_hidden': {
      // Price on request when the feed hides the price or has none.
      const shown =
        raw === undefined
          ? null
          : normalizeValue({ ...def, type: 'boolean' }, raw);
      const price = parseNumber(meta.price ?? product.basePrice);
      return shown === false || !price || price <= 0;
    }
    case 'number':
      return normalizeValue(def, raw);
    case 'boolean':
      return normalizeValue(def, raw);
    default:
      return normalizeValue(def, raw);
  }
}

const same = (a: TruthValue | undefined, b: TruthValue | undefined) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The standing rules. Given what is stored (or nothing) and a new value from one source, returns
 * the row to store, or null when nothing changes.
 *
 * - person, owner / admin → confirmed (clears the review).
 * - person, anyone else  → a suggestion; the value is unchanged and the field goes to review.
 * - feed → replaces feed and AI values; never a confirmed value (the feed is kept as a
 *   suggestion and the field goes to review when it differs).
 * - ai   → never replaces a confirmed or a feed value (it is kept in aiValue; a different value
 *   sends the field to review as a conflict). Replaces an older AI value. Below `reviewBelow` the
 *   field goes to review as low confidence.
 */
export function applyIncoming(
  current: StoredFact | null,
  attrKey: string,
  incoming: IncomingFact,
  opts: { reviewBelow: number },
): StoredFact | null {
  const base: StoredFact = current ?? {
    attrKey,
    value: null,
    standing: 'feed',
    confidence: 0,
    reviewStatus: 'none',
  };

  if (incoming.kind === 'person') {
    if (incoming.canConfirm) {
      return {
        ...base,
        value: incoming.value,
        standing: 'confirmed',
        confidence: 1,
        sourceDetail: incoming.via,
        setById: incoming.userId,
        confirmedById: incoming.userId,
        confirmedAt: new Date(),
        suggestedValue: null,
        suggestedById: null,
        suggestionNote: incoming.note ?? null,
        reviewStatus:
          base.reviewStatus === 'pending' ? 'resolved' : base.reviewStatus,
        reviewReason:
          base.reviewStatus === 'pending' ? base.reviewReason : null,
      };
    }
    if (current && same(current.value, incoming.value)) return null;
    return {
      ...base,
      // A suggestion on an empty field keeps the field empty until a person confirms it.
      standing: current ? base.standing : 'ai',
      suggestedValue: incoming.value,
      suggestedById: incoming.userId,
      suggestionNote: incoming.note ?? null,
      reviewStatus: 'pending',
      reviewReason: 'staff_suggestion',
    };
  }

  if (incoming.kind === 'feed') {
    if (incoming.value === null) return null; // the feed is silent: keep what we have
    if (current?.standing === 'confirmed') {
      if (same(current.value, incoming.value)) return null;
      if (same(current.suggestedValue, incoming.value)) return null;
      return {
        ...current,
        suggestedValue: incoming.value,
        suggestedById: null,
        suggestionNote: `Catalog feed (${incoming.sourceDetail}) says this`,
        reviewStatus: 'pending',
        reviewReason: 'conflict',
      };
    }
    if (
      current &&
      current.standing === 'feed' &&
      same(current.value, incoming.value)
    )
      return null;
    // The earlier AI read is kept for the record (accuracy check).
    const settles =
      base.reviewStatus === 'pending' &&
      base.reviewReason !== 'staff_suggestion';
    return {
      ...base,
      value: incoming.value,
      standing: 'feed',
      confidence: 1,
      sourceDetail: incoming.sourceDetail,
      aiValue:
        current?.standing === 'ai' ? current.value : (base.aiValue ?? null),
      aiConfidence:
        current?.standing === 'ai'
          ? current.confidence
          : (base.aiConfidence ?? null),
      setById: null,
      // An open low-confidence / conflict review about the AI value is settled by the feed.
      reviewStatus: settles ? 'resolved' : base.reviewStatus,
    };
  }

  // incoming.kind === 'ai'
  const conf = Math.max(0, Math.min(1, incoming.confidence));
  if (incoming.value === null) return null;
  if (
    current &&
    (current.standing === 'confirmed' || current.standing === 'feed') &&
    current.value !== null
  ) {
    const next: StoredFact = {
      ...current,
      aiValue: incoming.value,
      aiConfidence: conf,
    };
    // A suggestion a person already dismissed (kept in suggestedValue, review resolved) is not reopened.
    const dismissed =
      current.reviewStatus === 'resolved' &&
      same(current.suggestedValue, incoming.value);
    if (
      !dismissed &&
      !same(current.value, incoming.value) &&
      conf >= opts.reviewBelow &&
      current.standing === 'feed'
    ) {
      // A confident read that disagrees with the feed: a person decides.
      next.suggestedValue = incoming.value;
      next.suggestedById = null;
      next.suggestionNote = `Photo reader (${incoming.sourceDetail}) sees this`;
      next.reviewStatus = 'pending';
      next.reviewReason = 'conflict';
    }
    return next;
  }
  const low = conf < opts.reviewBelow;
  const keepSuggestion =
    base.reviewReason === 'staff_suggestion' && base.reviewStatus === 'pending';
  return {
    ...base,
    value: incoming.value,
    standing: 'ai',
    confidence: conf,
    sourceDetail: incoming.sourceDetail,
    aiValue: incoming.value,
    aiConfidence: conf,
    setById: null,
    reviewStatus: keepSuggestion ? 'pending' : low ? 'pending' : 'none',
    reviewReason: keepSuggestion
      ? 'staff_suggestion'
      : low
        ? 'low_confidence'
        : null,
  };
}

/** A fact is usable for search and filters when a person confirmed it, it came from the feed, or the AI is sure. */
export function isUsable(
  f: StoredFact | undefined,
  reviewBelow: number,
): boolean {
  if (!f || f.value === null || f.value === undefined) return false;
  if (Array.isArray(f.value) && !f.value.length) return false;
  if (f.standing === 'confirmed' || f.standing === 'feed') return true;
  return (
    f.confidence >= reviewBelow &&
    !(f.reviewStatus === 'pending' && f.reviewReason === 'conflict')
  );
}

export const displayValue = (def: AttrDef, v: TruthValue): string => {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return def.unit ? `${v} ${def.unit}` : String(v);
  return v;
};

export type CardSummary = {
  facets: Record<string, string | string[] | boolean>;
  measures: Record<string, number>;
  priceAmount: number | null;
  priceOnRequest: boolean;
  inStock: boolean | null;
  stockQty: number | null;
  status: 'empty' | 'filled' | 'needs_review' | 'confirmed';
};

/** The SQL-filterable summary of a card (only usable facts count). */
export function summarizeCard(
  defs: AttrDef[],
  facts: Map<string, StoredFact>,
  reviewBelow: number,
): CardSummary {
  const facets: CardSummary['facets'] = {};
  const measures: CardSummary['measures'] = {};
  const usable = (k: string) => {
    const f = facts.get(k);
    return isUsable(f, reviewBelow) ? f!.value : null;
  };
  for (const def of defs) {
    const v = usable(def.key);
    if (v === null) continue;
    if (def.type === 'number' && typeof v === 'number') {
      measures[def.key] = v;
    } else if (
      def.useAsFilter &&
      (typeof v === 'string' || typeof v === 'boolean' || Array.isArray(v))
    ) {
      facets[def.key] = v;
    }
  }
  const num = (k: string) => {
    const v = usable(k);
    return typeof v === 'number' ? v : null;
  };
  const offer = num('offer_price');
  const price = num('price');
  const por =
    usable('price_on_request') === true || (price === null && offer === null);
  const status = usable('stock_status');
  const pieces = num('pieces');
  const qty = num('stock_qty');
  const inStock =
    status === 'sold'
      ? false
      : pieces !== null || qty !== null
        ? (pieces ?? 0) > 0 || (qty ?? 0) > 0
        : status === 'available' || status === 'hold'
          ? true
          : null;
  const all = [...facts.values()];
  const hasAny = all.some((f) => f.value !== null && f.value !== undefined);
  const pending = all.some((f) => f.reviewStatus === 'pending');
  const visionDefs = defs.filter(
    (x) => x.fill === 'vision' || x.fill === 'feed_vision',
  );
  const allConfirmed =
    visionDefs.length > 0 &&
    visionDefs.every((x) => {
      const f = facts.get(x.key);
      return !f || f.standing === 'confirmed' || f.standing === 'feed';
    }) &&
    all.some((f) => f.standing === 'confirmed');
  return {
    facets,
    measures,
    priceAmount: por ? null : (offer ?? price),
    priceOnRequest: por,
    inStock,
    stockQty: qty ?? pieces,
    status: !hasAny
      ? 'empty'
      : pending
        ? 'needs_review'
        : allConfirmed
          ? 'confirmed'
          : 'filled',
  };
}

/**
 * One line per lot for the catalog index the reply brain keeps in its prompt (D3):
 * name | facts marked "in index" | price | stock. Unconfirmed low-confidence values are left out.
 */
export function buildIndexLine(
  productName: string,
  defs: AttrDef[],
  facts: Map<string, StoredFact>,
  summary: CardSummary,
  opts: { reviewBelow: number; currency?: string; unit?: string | null },
): string {
  const parts: string[] = [productName.trim()];
  const skip = new Set([
    'price',
    'offer_price',
    'price_on_request',
    'pieces',
    'stock_qty',
    'stock_status',
  ]);
  for (const def of [...defs].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!def.useInIndex || skip.has(def.key)) continue;
    const f = facts.get(def.key);
    if (!isUsable(f, opts.reviewBelow)) continue;
    const s = displayValue(def, f!.value);
    if (s)
      parts.push(
        def.groupKey === 'look' && def.type === 'multi'
          ? `${def.label.toLowerCase()} ${s}`
          : s,
      );
  }
  const cur =
    opts.currency === 'INR' || !opts.currency ? '₹' : `${opts.currency} `;
  parts.push(
    summary.priceOnRequest || summary.priceAmount === null
      ? 'price on request'
      : `${cur}${summary.priceAmount}${opts.unit ? `/${opts.unit}` : ''}`,
  );
  const pieces = summary.stockQty;
  if (summary.inStock === false) parts.push('out of stock');
  else {
    const p = facts.get('pieces');
    const q = facts.get('stock_qty');
    const bits: string[] = [];
    if (p && typeof p.value === 'number') bits.push(`${p.value} pcs`);
    if (q && typeof q.value === 'number') {
      const unit = defs.find((d) => d.key === 'stock_qty')?.unit;
      bits.push(unit ? `${q.value} ${unit}` : String(q.value));
    }
    if (bits.length) parts.push(bits.join(', '));
    else if (pieces !== null) parts.push(String(pieces));
  }
  return parts.join(' | ').slice(0, 300);
}

/** Lines for the product's text vector: discriminative facts only (no price, stock or photo kinds). */
export function searchFactLines(
  defs: AttrDef[],
  facts: Map<string, StoredFact>,
  reviewBelow: number,
): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  for (const def of [...defs].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!def.useInSearchText) continue;
    if (['price', 'stock', 'media'].includes(def.groupKey)) continue;
    const f = facts.get(def.key);
    if (!isUsable(f, reviewBelow)) continue;
    const s = displayValue(def, f!.value);
    if (s) out.push({ label: def.label, value: s });
  }
  return out;
}

/** Definitions that apply to a product: org-wide ones, replaced key by key by its category's own. */
export function defsForCategory<T extends AttrDef>(
  all: T[],
  categoryId: string | null,
): T[] {
  const byKey = new Map<string, T>();
  for (const d of all) if (!d.categoryId) byKey.set(d.key, d);
  if (categoryId)
    for (const d of all) if (d.categoryId === categoryId) byKey.set(d.key, d);
  return [...byKey.values()].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Owner / admin confirm; anyone else may only suggest (owner decision pending, tracker Q10). */
export function canConfirmTruth(role: string | null | undefined): boolean {
  const r = String(role || '').toLowerCase();
  return r === 'owner' || r === 'admin' || r === 'super_admin';
}
