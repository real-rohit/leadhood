/**
 * Discovery engine v2 (D3): the structured requirement of one product search. Pure, no I/O.
 *
 * Inputs: the search tool's arguments, the customer's messages (latest first-class, earlier
 * ones next), what the buyer-mind state (P5) and the lead memory guess, and the photo result
 * (D4). Words become constraints through the org's truth-card attribute definitions (D1):
 * every allowed value and synonym of a select / multi attribute, every number attribute with a
 * unit ("18 mm"). So "light", "dark", "18 mm", "polished" are constraints, not filler, as long as
 * the business has those attributes. Nothing here names an industry.
 *
 * Levels: said in the request or the chat → must-have when the attribute is a filter, else
 * nice-to-have; guessed (buyer mind, lead memory, photo) → nice-to-have, inferred. A newer value
 * of the same attribute replaces an older one. When the current request names a product, earlier
 * attribute wishes become nice-to-haves (the customer is asking about that product now).
 */
import {
  findInPhrase,
  nameKeys,
  normalizeKey,
  type MatchCandidate,
} from '../catalog-knowledge/catalog-knowledge-match.util.js';
import type { AttrDef } from '../truth-card/truth-card.types.js';
import type {
  Constraint,
  ConstraintSource,
  ConstraintStanding,
  FacetConstraint,
  MeasureConstraint,
  PriceConstraint,
  Requirement,
} from './discovery-v2.types.js';

/** Card keys handled elsewhere (price and stock columns) or not wishes a customer states. */
const RESERVED_KEYS = new Set([
  'price',
  'price_on_request',
  'offer_price',
  'stock_status',
  'pieces',
  'stock_qty',
]);
const SKIP_VALUES = new Set(['other', 'none']);

/**
 * Chat filler that is never a product name (English and Hinglish typing). Generic sales words only;
 * product words of a business come from its own attribute lists and names.
 */
const FILLER = new Set(
  `a an the and or of for with in on at to from by is are am be was were it this that these those
  have has had do does did any some all want need needed looking look show send give tell share me my
  i you your we our us they them please pls plz kindly sir madam mam maam ji bhai hi hello hey ok okay
  yes no price prices rate rates cost costs quote quotation available availability stock photo photos
  pic pics image images picture pictures video videos design designs option options sample samples like
  similar same type types kind colour color colours colors shade shades more other another best good
  // business-words: ok-start (filler words incl. common units)
  nice new latest premium quality cheap cheaper cheapest low lowest high highest range budget per sqft
  sq ft feet foot square meter metre metres meters size sizes piece pieces lot lots material materials
  // business-words: ok-end
  product products item items vein veins veined pattern patterns finish thickness texture with without
  can could would will should shall what which how much many about also only just very really
  chahiye chaiye chahie chahye hai hain h ka ki ke ko se me mein mai main mujhe muje hume humein hum
  aap ap apka apke apki kya kitna kitne kitni kaise kaisa kaisi wala wali wale bhi aur ya batao bataye
  bataiye bhejo bhejiye bhej dikhao dikhaiye dikhaye dena dijiye do karo kar ho hoga hogi milega mil
  sakta sakte sakti thoda zyada jyada kam acha accha achha koi kuch aur abhi bhav wala liye lie
  rs inr usd floor floors flooring wall walls kitchen counter countertop top tops bathroom washroom
  stairs staircase steps parking outdoor indoor room rooms house home office hotel shop project site
  work purpose use used using area under below upto above over within less than max min tak kam
  upar range`
    .split(/\s+/)
    .filter(Boolean),
);

const NEGATORS = new Set([
  'not',
  'no',
  'without',
  'except',
  'avoid',
  'nahi',
  'nahin',
  'nai',
  'na',
  'mat',
  'bina',
  'dont',
  'don',
]);

export interface RequirementCatalog {
  defs: AttrDef[];
  categories: Array<{ id: string; name: string }>;
  /** Product varieties (name without the lot part) with their lot ids. */
  varieties: Array<{ key: string; name: string; productIds: string[] }>;
}

export interface RequirementSources {
  args: {
    query?: string;
    category?: string;
    color?: string;
    price?: { minPrice?: number; maxPrice?: number; cheapest?: boolean } | null;
    exclude?: string[];
  };
  /** Customer messages since the last business reply (the current request), oldest first. */
  latest?: string[];
  /** Older customer messages, oldest first. */
  earlier?: string[];
  /** Buyer-mind values (P5) and lead-memory hints: guesses. */
  guesses?: Array<{
    text: string;
    standing?: 'stated' | 'inferred' | 'confirmed';
  }>;
  /** Attributes D4 read from the customer's photo (key → value). */
  photoAttributes?: Record<string, string> | null;
  /** Approved aliases from catalog knowledge (D2) that the request used. */
  aliasNames?: Array<{
    text: string;
    productIds: string[];
    varietyKey: string | null;
    categoryId: string | null;
    label: string;
  }>;
}

type VocabRef =
  | { type: 'facet'; key: string; value: string }
  | { type: 'category'; id: string; name: string }
  | { type: 'name'; key: string; name: string; productIds: string[] };

/** One vocabulary per catalog: attribute values (with synonyms), category names, product names. */
export function buildVocabulary(
  cat: RequirementCatalog,
): MatchCandidate<VocabRef>[] {
  const out: MatchCandidate<VocabRef>[] = [];
  const valueKeys = new Set<string>();
  for (const def of cat.defs) {
    if (def.type !== 'select' && def.type !== 'multi') continue;
    if (RESERVED_KEYS.has(def.key)) continue;
    for (const v of def.allowedValues || []) {
      if (SKIP_VALUES.has(v.toLowerCase())) continue;
      const k = nameKeys(v);
      if (!k.key) continue;
      valueKeys.add(k.key);
      out.push({ ...k, ref: { type: 'facet', key: def.key, value: v } });
    }
    for (const [syn, v] of Object.entries(def.synonyms || {})) {
      if (!(def.allowedValues || []).includes(v)) continue;
      const k = nameKeys(syn);
      if (!k.key) continue;
      valueKeys.add(k.key);
      out.push({ ...k, ref: { type: 'facet', key: def.key, value: v } });
    }
  }
  for (const c of cat.categories) {
    const k = nameKeys(c.name);
    if (k.key)
      out.push({ ...k, ref: { type: 'category', id: c.id, name: c.name } });
  }
  for (const v of cat.varieties) {
    const k = nameKeys(v.name);
    // A product named exactly like an attribute value ("White") is not trusted as a name.
    if (!k.key || valueKeys.has(k.key) || FILLER.has(k.key)) continue;
    out.push({
      ...k,
      ref: { type: 'name', key: v.key, name: v.name, productIds: v.productIds },
    });
  }
  return out;
}

interface Found {
  facets: Array<{ key: string; value: string; negate: boolean; text: string }>;
  categories: Array<{ id: string; name: string; text: string }>;
  names: Array<{
    key: string;
    name: string;
    productIds: string[];
    text: string;
    level: string;
  }>;
  measures: Array<{
    key: string;
    label: string;
    unit: string | null;
    min?: number;
    max?: number;
    text: string;
  }>;
  price: {
    min?: number;
    max?: number;
    cheapest?: boolean;
    text: string;
  } | null;
  /** Words matched by nothing and not filler (only kept for the search query). */
  leftovers: string[][];
}

const num = (s: string) => Number(s.replace(/,/g, ''));

/** Budget cues in a customer's words: "under 150", "150 tak", "150 se kam", "100-200 rate". */
export function readPrice(text: string): Found['price'] {
  const t = ` ${String(text || '').toLowerCase()} `;
  const cur = '(?:rs\\.?|₹|inr|rupees?)?\\s*';
  const n = '(\\d[\\d,]*(?:\\.\\d+)?)';
  let m = t.match(
    new RegExp(
      `(?:under|below|upto|up to|within|less than|max(?:imum)?|not more than|budget(?: is| of)?)\\s*${cur}${n}`,
    ),
  );
  if (m) return { max: num(m[1]), text: m[0].trim() };
  m = t.match(
    new RegExp(
      `${cur}${n}\\s*(?:rs\\.?|₹|rupees?)?\\s*(?:tak|se kam|ke andar|ke under|max|or less|ya kam|and below|tk)\\b`,
    ),
  );
  if (m) return { max: num(m[1]), text: m[0].trim() };
  m = t.match(
    new RegExp(
      `(?:above|over|more than|min(?:imum)?|at least|se upar|se zyada)\\s*${cur}${n}`,
    ),
  );
  if (m) return { min: num(m[1]), text: m[0].trim() };
  m = t.match(
    new RegExp(
      `${cur}${n}\\s*(?:-|to|se)\\s*${cur}${n}\\s*(?:rs|₹|rupees?|per|/|ka|ki|ke|rate|range|budget)`,
    ),
  );
  if (m && num(m[1]) < num(m[2]))
    return { min: num(m[1]), max: num(m[2]), text: m[0].trim() };
  if (
    /\b(cheapest|lowest price|sabse sasta|sasta|low budget|budget wala)\b/.test(
      t,
    )
  )
    return { cheapest: true, text: 'cheapest' };
  return null;
}

function readMeasures(text: string, defs: AttrDef[]): Found['measures'] {
  const out: Found['measures'] = [];
  const t = String(text || '').toLowerCase();
  for (const def of defs) {
    if (
      def.type !== 'number' ||
      !def.unit ||
      !def.useAsFilter ||
      RESERVED_KEYS.has(def.key)
    )
      continue;
    const unit = def.unit.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `(\\d+(?:\\.\\d+)?)\\s*(?:(?:-|to)\\s*(\\d+(?:\\.\\d+)?)\\s*)?${unit}\\b`,
      'g',
    );
    for (const m of t.matchAll(re)) {
      const a = Number(m[1]);
      const b = m[2] ? Number(m[2]) : null;
      if (!Number.isFinite(a)) continue;
      out.push(
        b !== null && b > a
          ? {
              key: def.key,
              label: def.label,
              unit: def.unit,
              min: a,
              max: b,
              text: m[0],
            }
          : {
              key: def.key,
              label: def.label,
              unit: def.unit,
              min: a - 0.5,
              max: a + 0.5,
              text: m[0],
            },
      );
    }
  }
  return out;
}

/** Everything one piece of the customer's words says. */
export function readText(
  text: string,
  vocab: MatchCandidate<VocabRef>[],
  defs: AttrDef[],
): Found {
  const words = normalizeKey(text).split(' ').filter(Boolean);
  const found: Found = {
    facets: [],
    categories: [],
    names: [],
    measures: readMeasures(text, defs),
    price: readPrice(text),
    leftovers: [],
  };
  if (!words.length) return found;
  const used = new Array<boolean>(words.length).fill(false);
  const facetAt = new Array<boolean>(words.length).fill(false);
  const matches = findInPhrase(text, vocab);
  // At one window, attribute values and categories beat a product spelt the same way.
  const byWindow = new Map<string, typeof matches>();
  for (const m of matches) {
    const k = `${m.start}:${m.end}`;
    byWindow.set(k, [...(byWindow.get(k) || []), m]);
  }
  for (const group of byWindow.values()) {
    const typed = group.filter((m) => m.ref.type !== 'name');
    const pick = typed.length ? typed : group;
    for (const m of pick) {
      // Attribute values and categories only by spelling, never by sound ("blue" is not "black").
      if (m.ref.type !== 'name' && m.level === 'sound') continue;
      for (let i = m.start; i < m.end; i++) used[i] = true;
      const before = words.slice(Math.max(0, m.start - 2), m.start);
      const after = words.slice(m.end, m.end + 1);
      const negate =
        before.some((w) => NEGATORS.has(w)) ||
        after.some((w) => w === 'nahi' || w === 'nahin' || w === 'nai');
      if (m.ref.type === 'facet')
        for (let i = m.start; i < m.end; i++) facetAt[i] = true;
      if (m.ref.type === 'facet')
        found.facets.push({
          key: m.ref.key,
          value: m.ref.value,
          negate,
          text: m.matchedText,
        });
      else if (m.ref.type === 'category' && !negate)
        found.categories.push({
          id: m.ref.id,
          name: m.ref.name,
          text: m.matchedText,
        });
      else if (m.ref.type === 'name' && !negate)
        found.names.push({
          key: m.ref.key,
          name: m.ref.name,
          productIds: m.ref.productIds,
          text: m.matchedText,
          level: m.level,
        });
    }
  }
  // Words no list knows (and not filler): a name the catalog does not have, e.g. "Dyna beige".
  // A run is widened over attribute words right next to it, so "Blue Dot" stays one name.
  const free = words.map(
    (w, i) =>
      !used[i] &&
      !FILLER.has(w) &&
      !NEGATORS.has(w) &&
      !/\d/.test(w) &&
      w.length >= 3,
  );
  for (let i = 0; i < words.length; i++) {
    if (!free[i] || (i > 0 && free[i - 1])) continue;
    let a = i;
    let b = i;
    while (b + 1 < words.length && free[b + 1]) b++;
    while (a - 1 >= 0 && facetAt[a - 1]) a--;
    while (b + 1 < words.length && facetAt[b + 1]) b++;
    found.leftovers.push(words.slice(a, b + 1));
  }
  return found;
}

const labelOf = (defs: AttrDef[], key: string) =>
  defs.find((d) => d.key === key)?.label || key.replace(/_/g, ' ');

export function describeConstraint(c: Constraint): string {
  const head = `${c.level === 'must' ? 'Must' : 'Nice to have'}`;
  const tail = `(${c.standing === 'said' ? 'customer said' : 'inferred'}${c.text ? `: "${c.text}"` : ''})`;
  switch (c.kind) {
    case 'facet':
      return `${head}: ${c.label} ${c.negate ? 'not ' : ''}${c.values.join(' or ')} ${tail}`;
    case 'measure':
      return `${head}: ${c.label} ${c.min !== undefined && c.max !== undefined && c.max - c.min <= 1 ? `${(c.min + c.max) / 2}` : `${c.min ?? ''}–${c.max ?? ''}`}${c.unit ? ` ${c.unit}` : ''} ${tail}`;
    case 'price':
      return `${head}: price${c.min !== undefined ? ` from ${c.min}` : ''}${c.max !== undefined ? ` up to ${c.max}` : ''}${c.cheapest ? ' (cheapest first)' : ''} ${tail}`;
    case 'category':
      return `${head}: category ${c.names.join(' or ')} ${tail}`;
    case 'name':
      return `${head}: the product ${c.label} ${tail}`;
    case 'term':
      return `${head}: what the customer named, "${c.term}" ${tail}`;
    case 'exclude':
      return `${head}: not ${c.varietyKeys.join(', ')} (turned down)`;
  }
}

/**
 * Builds the requirement. Order of strength: search arguments and the latest customer messages
 * (the current request) > earlier customer messages > guesses.
 */
export function buildRequirement(
  cat: RequirementCatalog,
  src: RequirementSources,
): Requirement {
  const vocab = buildVocabulary(cat);
  const defs = cat.defs;
  const filterKeys = new Set(
    defs.filter((d) => d.useAsFilter).map((d) => d.key),
  );
  let n = 0;
  const id = () => `c${++n}`;

  type Layer = {
    found: Found;
    source: ConstraintSource;
    standing: ConstraintStanding;
    current: boolean;
    guess: boolean;
  };
  const layers: Layer[] = [];
  const guessLayer = (text: string, standing: ConstraintStanding) =>
    layers.push({
      found: readText(text, vocab, defs),
      source: 'buyer_mind',
      standing,
      current: false,
      guess: true,
    });
  for (const g of src.guesses || [])
    if (g.text?.trim())
      guessLayer(
        g.text,
        g.standing === 'inferred' || !g.standing ? 'inferred' : 'said',
      );
  for (const t of src.earlier || [])
    if (t?.trim())
      layers.push({
        found: readText(t, vocab, defs),
        source: 'earlier_message',
        standing: 'said',
        current: false,
        guess: false,
      });
  for (const t of src.latest || [])
    if (t?.trim())
      layers.push({
        found: readText(t, vocab, defs),
        source: 'message',
        standing: 'said',
        current: true,
        guess: false,
      });
  const args = src.args || {};
  const argText = [args.query, args.color].filter(Boolean).join(' ');
  const argFound = readText(argText, vocab, defs);
  if (args.category) {
    const cf = readText(args.category, vocab, defs);
    argFound.categories.push(...cf.categories);
    if (!cf.categories.length) argFound.facets.push(...cf.facets);
  }
  layers.push({
    found: argFound,
    source: 'search_args',
    standing: 'said',
    current: true,
    guess: false,
  });

  // Latest value per attribute wins (later layers are newer / stronger).
  const facetPos = new Map<string, { c: FacetConstraint; current: boolean }>();
  const facetNeg = new Map<string, FacetConstraint>();
  const measureBy = new Map<
    string,
    { c: MeasureConstraint; current: boolean }
  >();
  let price = null as { c: PriceConstraint; current: boolean } | null;
  let category = null as {
    ids: Set<string>;
    names: Set<string>;
    text: string;
    source: ConstraintSource;
    current: boolean;
    guess: boolean;
  } | null;
  const names = new Map<
    string,
    {
      key: string;
      name: string;
      productIds: string[];
      text: string;
      source: ConstraintSource;
      current: boolean;
    }
  >();

  for (const L of layers) {
    const f = L.found;
    const pos = new Map<string, string[]>();
    const posText = new Map<string, string[]>();
    for (const x of f.facets) {
      if (x.negate) {
        const prev = facetNeg.get(x.key);
        const values = [...new Set([...(prev?.values || []), x.value])];
        facetNeg.set(x.key, {
          id: prev?.id || id(),
          kind: 'facet',
          key: x.key,
          label: labelOf(defs, x.key),
          values,
          negate: true,
          level: L.guess ? 'nice' : 'must',
          standing: L.standing,
          source: L.source,
          text: x.text,
        });
        continue;
      }
      pos.set(x.key, [...new Set([...(pos.get(x.key) || []), x.value])]);
      posText.set(x.key, [...(posText.get(x.key) || []), x.text]);
    }
    for (const [key, values] of pos) {
      const prev = facetPos.get(key);
      // A guess never replaces what the customer said.
      if (L.guess && prev && prev.c.standing === 'said') continue;
      facetPos.set(key, {
        current: L.current,
        c: {
          id: prev?.c.id || id(),
          kind: 'facet',
          key,
          label: labelOf(defs, key),
          values,
          level: L.guess || !filterKeys.has(key) ? 'nice' : 'must',
          standing: L.standing,
          source: L.source,
          text: [...new Set(posText.get(key) || [])].join(', '),
        },
      });
    }
    for (const m of f.measures) {
      const prev = measureBy.get(m.key);
      if (L.guess && prev && prev.c.standing === 'said') continue;
      measureBy.set(m.key, {
        current: L.current,
        c: {
          id: prev?.c.id || id(),
          kind: 'measure',
          key: m.key,
          label: m.label,
          unit: m.unit,
          min: m.min,
          max: m.max,
          level: L.guess ? 'nice' : 'must',
          standing: L.standing,
          source: L.source,
          text: m.text,
        },
      });
    }
    if (f.price && !(L.guess && price && price.c.standing === 'said')) {
      price = {
        current: L.current,
        c: {
          id: price?.c.id || id(),
          kind: 'price',
          ...(f.price.min !== undefined ? { min: f.price.min } : {}),
          ...(f.price.max !== undefined ? { max: f.price.max } : {}),
          ...(f.price.cheapest ? { cheapest: true } : {}),
          level: L.guess ? 'nice' : 'must',
          standing: L.standing,
          source: L.source,
          text: f.price.text,
        },
      };
    }
    if (f.categories.length && !(L.guess && category && !category.guess)) {
      category = {
        ids: new Set(f.categories.map((c) => c.id)),
        names: new Set(f.categories.map((c) => c.name)),
        text: [...new Set(f.categories.map((c) => c.text))].join(', '),
        source: L.source,
        current: L.current,
        guess: L.guess,
      };
    }
    if (!L.guess)
      for (const x of f.names)
        names.set(x.key, { ...x, source: L.source, current: L.current });
  }

  // The search tool's explicit budget is the strongest.
  if (
    args.price &&
    (args.price.maxPrice || args.price.minPrice || args.price.cheapest)
  ) {
    price = {
      current: true,
      c: {
        id: price?.c.id || id(),
        kind: 'price',
        ...(args.price.minPrice ? { min: Number(args.price.minPrice) } : {}),
        ...(args.price.maxPrice ? { max: Number(args.price.maxPrice) } : {}),
        ...(args.price.cheapest ? { cheapest: true } : {}),
        level: 'must',
        standing: 'said',
        source: 'search_args',
        text: 'budget',
      },
    };
  }

  // Photo attributes (D4): inferred nice-to-haves, never over what was said.
  for (const [key, value] of Object.entries(src.photoAttributes || {})) {
    if (!value || facetPos.get(key)?.c.standing === 'said') continue;
    const def = defs.find((d) => d.key === key);
    if (!def || !(def.allowedValues || []).includes(value)) continue;
    facetPos.set(key, {
      current: false,
      c: {
        id: id(),
        kind: 'facet',
        key,
        label: def.label,
        values: [value],
        level: 'nice',
        standing: 'inferred',
        source: 'photo',
        text: 'from the photo',
      },
    });
  }

  const constraints: Constraint[] = [];
  const currentNames = [...names.values()].filter((x) => x.current);
  // A product named earlier in the chat is a hint now, not a must (the customer may want others).
  const earlierNames = [...names.values()].filter(
    (x) => !x.current && !currentNames.some((c) => c.key === x.key),
  );
  const nameSet = currentNames;
  const aliasNames = src.aliasNames || [];
  if (nameSet.length || aliasNames.length) {
    const productIds = [
      ...new Set([
        ...nameSet.flatMap((x) => x.productIds),
        ...aliasNames.flatMap((a) => a.productIds),
      ]),
    ];
    const varietyKeys = [
      ...new Set([
        ...nameSet.map((x) => x.key),
        ...aliasNames.map((a) => a.varietyKey).filter((k): k is string => !!k),
      ]),
    ];
    if (productIds.length || varietyKeys.length)
      constraints.push({
        id: id(),
        kind: 'name',
        productIds,
        varietyKeys,
        label: [
          ...nameSet.map((x) => x.name),
          ...aliasNames.map((a) => a.label),
        ]
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(' or '),
        level: 'must',
        standing: 'said',
        source:
          aliasNames.length && !nameSet.length
            ? 'alias'
            : nameSet[0]?.source || 'search_args',
        text: [
          ...nameSet.map((x) => x.text),
          ...aliasNames.map((a) => a.text),
        ].join(', '),
      });
    const aliasCats = aliasNames
      .map((a) => a.categoryId)
      .filter((c): c is string => !!c);
    if (aliasCats.length && !category)
      category = {
        ids: new Set(aliasCats),
        names: new Set(aliasNames.map((a) => a.label)),
        text: aliasNames.map((a) => a.text).join(', '),
        source: 'alias',
        current: true,
        guess: false,
      };
  }
  if (earlierNames.length)
    constraints.push({
      id: id(),
      kind: 'name',
      productIds: [...new Set(earlierNames.flatMap((x) => x.productIds))],
      varietyKeys: earlierNames.map((x) => x.key),
      label: earlierNames.map((x) => x.name).join(' or '),
      level: 'nice',
      standing: 'said',
      source: 'earlier_message',
      text: earlierNames.map((x) => x.text).join(', '),
    });
  const namedNow =
    currentNames.length > 0 ||
    aliasNames.some((a) => a.productIds.length || a.varietyKey);
  const demote = (level: 'must' | 'nice', current: boolean): 'must' | 'nice' =>
    namedNow && !current ? 'nice' : level;
  // When the customer names a product now, its own facts decide type, colour and category: those
  // words become nice-to-haves. Numbers said now (a thickness, a budget) stay must-haves.
  const demoteLook = (level: 'must' | 'nice'): 'must' | 'nice' =>
    namedNow ? 'nice' : level;

  if (category)
    constraints.push({
      id: id(),
      kind: 'category',
      categoryIds: [...category.ids],
      names: [...category.names],
      level: category.guess
        ? 'nice'
        : demoteLook(demote('must', category.current)),
      standing: category.guess ? 'inferred' : 'said',
      source: category.source,
      text: category.text,
    });
  // A category already says it: "Indian Marble" does not add a separate "type marble" must.
  const catWords = new Set(
    category
      ? [...category.names].flatMap((n) => nameKeys(n).key.split(' '))
      : [],
  );
  const impliedByCategory = (c: FacetConstraint) =>
    !!category &&
    !category.guess &&
    c.values.every((v) =>
      nameKeys(v)
        .key.split(' ')
        .every((w) => catWords.has(w)),
    );
  for (const { c, current } of facetPos.values())
    if (!impliedByCategory(c))
      constraints.push({
        ...c,
        level:
          c.level === 'must' ? demoteLook(demote('must', current)) : 'nice',
      });
  for (const c of facetNeg.values()) constraints.push(c);
  for (const { c, current } of measureBy.values())
    constraints.push({
      ...c,
      level: c.level === 'must' ? demote('must', current) : 'nice',
    });
  const priceFinal = price;
  if (priceFinal)
    constraints.push({
      ...priceFinal.c,
      level:
        priceFinal.c.level === 'must'
          ? demote('must', priceFinal.current)
          : 'nice',
    });

  // A name-like word the catalog does not know (only from the search query: the brain distils it).
  const queryWords = normalizeKey(args.query).split(' ').filter(Boolean).length;
  if (
    !nameSet.length &&
    !aliasNames.length &&
    queryWords > 0 &&
    queryWords <= 6
  ) {
    const left = argFound.leftovers.filter((r) => r.join(' ').length >= 3);
    if (left.length) {
      const term = left[0].join(' ');
      constraints.push({
        id: id(),
        kind: 'term',
        term,
        level: 'must',
        standing: 'said',
        source: 'search_args',
        text: term,
      });
    }
  }

  const exclude = (args.exclude || [])
    .map((e) => nameKeys(e).key)
    .filter(Boolean);
  if (exclude.length) {
    const keys = cat.varieties
      .filter((v) => exclude.includes(nameKeys(v.name).key))
      .map((v) => v.key);
    const all = [
      ...new Set([...keys, ...exclude.map((e) => e.replace(/\s+/g, ''))]),
    ];
    constraints.push({
      id: id(),
      kind: 'exclude',
      varietyKeys: all,
      level: 'must',
      standing: 'said',
      source: 'search_args',
      text: (args.exclude || []).join(', '),
    });
  }

  // Re-number in a stable order (must-haves first) so ids read naturally in traces.
  const ordered = [
    ...constraints.filter((c) => c.level === 'must'),
    ...constraints.filter((c) => c.level === 'nice'),
  ];
  ordered.forEach((c, i) => (c.id = `c${i + 1}`));

  const latestText = (src.latest || []).join(' ').slice(0, 300);
  const searchText = [
    args.query,
    args.color,
    args.category,
    args.query ? '' : latestText,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .filter((s, i, a) => a.indexOf(s) === i)
    .join(' ')
    .slice(0, 500);
  return {
    constraints: ordered,
    searchText,
    askedFor: String(args.query || '').trim() || latestText.slice(0, 120),
    summary: ordered.map(describeConstraint),
  };
}

export const mustHaves = (r: Requirement) =>
  r.constraints.filter((c) => c.level === 'must');
export const niceToHaves = (r: Requirement) =>
  r.constraints.filter((c) => c.level === 'nice');
