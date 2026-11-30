/**
 * Products from WhatsApp group posts, driven by the org's product fields (Settings → Product fields,
 * per category). Pure helpers: clean what the AI read, list what is missing, build the summary,
 * the EasyStone block and the CRM product.
 */
import {
  fieldByRole,
  type ProductFieldDef,
  type ProductFieldTemplate,
} from '../products/product-fields-settings.util.js';
import {
  matchOption,
  tidyOptions,
  tidyThicknessOptions,
} from './group-action-flow.util.js';
import { bt } from './group-bot-lang.js';

/** The category is always part of a product (it picks the field list). */
export const CATEGORY_KEY = 'category_name';
export const CATEGORY_LABEL = 'Category';

/** What the org already has: its categories, and values used before per field (for hints / spelling). */
export type ProductContext = {
  categories: string[];
  hints: Record<string, string[]>;
};

/** EasyStone needs these block fields. */
export const EASYSTONE_BLOCK_REQUIRED = [
  'product_name',
  'block_name',
  'category_name',
  'slab_type_name',
  'slab_dimension',
  'slab_thickness',
  'total_slabs',
];

const clean = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number'
    ? String(v).replace(/\s+/g, ' ').trim()
    : '';

/** Field lines for the AI prompt. */
export function describeProductFields(
  tpl: ProductFieldTemplate,
  ctx: ProductContext,
): string {
  const lines = [
    ctx.categories.length
      ? `- ${CATEGORY_KEY}: Category — one of: ${ctx.categories.join(' | ')} (infer from the product name only if obvious, else leave empty)`
      : '',
  ];
  for (const f of tpl.fields) {
    const bits = [`- ${f.key}: ${f.label}`, f.required ? '(required)' : ''];
    if (f.type === 'number') bits.push('— a number');
    if (f.unit) bits.push(`in ${f.unit}`);
    if (f.hint) bits.push(`— ${f.hint}`);
    if (f.type === 'select' && f.options?.length)
      bits.push(`— one of: ${f.options.join(' | ')}`);
    else if (ctx.hints[f.key]?.length)
      bits.push(
        `— values used before: ${ctx.hints[f.key].slice(0, 12).join(' | ')}`,
      );
    lines.push(bits.filter(Boolean).join(' '));
  }
  return lines.filter(Boolean).join('\n');
}

function cleanField(
  f: ProductFieldDef,
  raw: unknown,
  ctx: ProductContext,
): { value?: string; unmatched?: string } {
  const v = clean(raw);
  if (!v) return {};
  if (f.type === 'number') {
    const n = v.replace(/,/g, '').match(/\d+(\.\d+)?/)?.[0];
    return n ? { value: n } : {};
  }
  if (f.type === 'select') {
    const m = matchOption(v, f.options || []);
    return m ? { value: m } : { unmatched: v };
  }
  // Text: a bare number gets the field's unit ("18" → "18 mm"); known spellings are reused.
  if (f.unit && /^\d+(\.\d+)?$/.test(v)) return { value: `${v} ${f.unit}` };
  if (/thickness/i.test(f.key) && /^\d+(\.\d+)?$/.test(v))
    return { value: `${v} mm` };
  const known = ctx.hints[f.key];
  return { value: (known?.length && matchOption(v, known)) || v };
}

export type ProductBuild = {
  fields: Record<string, string>;
  missing: string[];
  unmatched: Array<{ label: string; value: string; options: string[] }>;
};

/** Clean what the AI read for this field list; list missing required fields (labels). */
export function buildProductFields(
  raw: Record<string, unknown>,
  tpl: ProductFieldTemplate,
  ctx: ProductContext,
): ProductBuild {
  const fields: Record<string, string> = {};
  const missing: string[] = [];
  const unmatched: ProductBuild['unmatched'] = [];
  const cat = clean(raw[CATEGORY_KEY]);
  if (ctx.categories.length) {
    const m = cat ? matchOption(cat, ctx.categories) : null;
    if (m) fields[CATEGORY_KEY] = m;
    else missing.push(CATEGORY_LABEL);
  } else if (cat) {
    fields[CATEGORY_KEY] = cat;
  }
  for (const f of tpl.fields) {
    const r = cleanField(f, raw[f.key], ctx);
    if (r.value) fields[f.key] = r.value;
    else if (r.unmatched)
      unmatched.push({
        label: f.label,
        value: r.unmatched,
        options: f.options || [],
      });
    else if (f.required) missing.push(f.label);
  }
  return { fields, missing, unmatched };
}

/** Choices to show next to each missing field in the bot's question. */
export function productQuestionHints(
  tpl: ProductFieldTemplate,
  ctx: ProductContext,
): Record<string, string[]> {
  const hints: Record<string, string[]> = { [CATEGORY_LABEL]: ctx.categories };
  for (const f of tpl.fields) {
    const values =
      f.type === 'select' ? f.options || [] : ctx.hints[f.key] || [];
    hints[f.label] = /thickness/i.test(f.key)
      ? tidyThicknessOptions(values)
      : tidyOptions(values);
  }
  return hints;
}

/** "Similar white · Lot 999" */
export function productTitle(
  tpl: ProductFieldTemplate,
  fields: Record<string, string>,
): string {
  const name = fieldByRole(tpl, 'name');
  const lot = fieldByRole(tpl, 'lot');
  const n = (name && fields[name.key]) || 'Product';
  const l = lot && fields[lot.key];
  return l ? `${n} · ${lot.key === 'block_name' ? 'Lot' : lot.label} ${l}` : n;
}

/** "Venatino (EMG 2641)" — the one-line upload reply. */
export function productShortTitle(
  tpl: ProductFieldTemplate,
  fields: Record<string, string>,
): string {
  const name = fieldByRole(tpl, 'name');
  const lot = fieldByRole(tpl, 'lot');
  const n = name && fields[name.key];
  const l = lot && fields[lot.key];
  return n && l ? `${n} (${l})` : n || l || 'Product';
}

/** What a short question is about: the lot no. (else the name), or "is photo" / "is post". */
export function productSubject(
  tpl: ProductFieldTemplate,
  fields: Record<string, string>,
  hasMedia: boolean,
): string {
  const name = fieldByRole(tpl, 'name');
  const lot = fieldByRole(tpl, 'lot');
  return (lot && fields[lot.key]) || (name && fields[name.key]) || (hasMedia ? bt('gb.subject.photo') : bt('gb.subject.post'));
}

function withUnit(f: ProductFieldDef, v: string): string {
  if (!f.unit || f.type !== 'number') return v;
  return f.unit.startsWith('₹') ? `₹${v}${f.unit.slice(1)}` : `${v} ${f.unit}`;
}

/** The confirmation message before saving. */
export function productSummaryText(
  tpl: ProductFieldTemplate,
  fields: Record<string, string>,
  media: { photos: number; videos: number },
  opts: { duplicate: boolean; target: string },
): string {
  const name = fieldByRole(tpl, 'name');
  const lot = fieldByRole(tpl, 'lot');
  const lines = [
    bt('gb.summary.productHeader', { title: productTitle(tpl, fields), target: opts.target }),
  ];
  if (fields[CATEGORY_KEY])
    lines.push(`• ${CATEGORY_LABEL}: ${fields[CATEGORY_KEY]}`);
  for (const f of tpl.fields) {
    if (f === name || f === lot || !fields[f.key]) continue;
    lines.push(`• ${f.label}: ${withUnit(f, fields[f.key])}`);
  }
  lines.push(`• Media: ${media.photos} photo, ${media.videos} video`);
  if (opts.duplicate && lot && fields[lot.key]) {
    lines.push(
      bt('gb.summary.lotExists', { label: lot.label, lot: fields[lot.key] }),
    );
  }
  return lines.join('\n');
}

/** Block fields for EasyStone (each product field → its EasyStone field) and what EasyStone still needs. */
export function easyStoneBlockFields(
  tpl: ProductFieldTemplate,
  fields: Record<string, string>,
): { payload: Record<string, string>; missing: string[] } {
  const payload: Record<string, string> = {};
  if (fields[CATEGORY_KEY]) payload.category_name = fields[CATEGORY_KEY];
  for (const f of tpl.fields) {
    if (f.easystoneKey && fields[f.key])
      payload[f.easystoneKey] = fields[f.key];
  }
  return {
    payload,
    missing: EASYSTONE_BLOCK_REQUIRED.filter((k) => !payload[k]),
  };
}

/** Product changes (field keys) → EasyStone field names. Fields without an EasyStone field are skipped. */
export function easyStoneChanges(
  tpl: ProductFieldTemplate,
  changes: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(changes)) {
    if (k === CATEGORY_KEY) out.category_name = v;
    const f = tpl.fields.find((x) => x.key === k);
    if (f?.easystoneKey) out[f.easystoneKey] = v;
  }
  return out;
}

/** CRM product values for these fields. */
export function crmProductValues(
  tpl: ProductFieldTemplate,
  fields: Record<string, string>,
  categoryId?: string | null,
) {
  const name = fieldByRole(tpl, 'name');
  const lot = fieldByRole(tpl, 'lot');
  const price = fieldByRole(tpl, 'price');
  const base = (name && fields[name.key]) || 'Product';
  const category = fields[CATEGORY_KEY];
  const lotValue = lot && fields[lot.key];
  const productName = lotValue
    ? `${base} (${category ? `${category} - ` : ''}${lot.key === 'block_name' ? 'Block' : lot.label} ${lotValue})`
    : base;
  const description = tpl.fields
    .filter((f) => f !== name && f !== lot && f !== price && fields[f.key])
    .map((f) => `${f.label}: ${withUnit(f, fields[f.key])}`)
    .join('\n');
  const unitField = tpl.fields.find((f) => f.key === 'unit');
  const unit =
    (unitField && fields[unitField.key]) ||
    (/sq/i.test(price?.unit || '') ? 'sqft' : 'piece');
  return {
    type: 'product',
    name: productName,
    description,
    basePrice: (price && Number(fields[price.key])) || 0,
    pricingType: 'unit',
    unit,
    currency: 'INR',
    ...(categoryId ? { categoryId } : {}),
  };
}

export function productFieldLabel(
  tpl: ProductFieldTemplate,
  key: string,
): string {
  if (key === CATEGORY_KEY) return CATEGORY_LABEL;
  return tpl.fields.find((f) => f.key === key)?.label || key.replace(/_/g, ' ');
}
