/**
 * Which details a product has — what the WhatsApp group AI asks for when someone posts stock, and
 * what is saved. Stored in `organizations.settings.productFields`, edited in Settings → Product fields.
 *
 * One default field list applies to every category; a category can have its own list instead
 * (tiles vs slabs, cement vs sanitaryware). The category itself is always asked first, from the
 * org's categories, so the right list can be picked.
 */
import { resolveUnitSettings, type ProductUnitSettings } from './units/length-units.util.js';

export type ProductFieldType = 'text' | 'number' | 'select';

/** Special meaning of a field: the product's name, its lot / batch / SKU, its price. */
export type ProductFieldRole = 'name' | 'lot' | 'price';

export type ProductFieldDef = {
  /** Stable key, e.g. "slab_thickness". */
  key: string;
  label: string;
  type: ProductFieldType;
  required: boolean;
  /** Choices for type "select". Other types: hints are taken from existing products. */
  options?: string[];
  /** Shown after the value, e.g. "mm", "sq ft", "kg". */
  unit?: string;
  role?: ProductFieldRole;
  /** How to read it from a post, for the AI, e.g. "first number of a range". */
  hint?: string;
  /** EasyStone block field this is sent as (when EasyStone is connected). */
  easystoneKey?: string;
};

export type ProductFieldTemplate = { fields: ProductFieldDef[] };

export type ProductFieldSettings = {
  /** Used by every category without its own list. */
  default: ProductFieldTemplate;
  /** Category id → its own field list. */
  byCategory: Record<string, ProductFieldTemplate>;
  /** F4: unit of a bare number in a length field (thickness), so "2" and "20 mm" compare. */
  units: ProductUnitSettings;
};

export const PRODUCT_FIELD_PRESETS: Record<
  'stone' | 'general',
  { label: string; template: ProductFieldTemplate }
> = {
  stone: {
    label: 'Stone lots (EasyStone)',
    template: {
      fields: [
        {
          key: 'product_name',
          label: 'Stone ka naam',
          type: 'text',
          required: true,
          role: 'name',
          easystoneKey: 'product_name',
          hint: 'stone / variety name',
        },
        {
          key: 'block_name',
          label: 'Lot / Block no',
          type: 'text',
          required: true,
          role: 'lot',
          easystoneKey: 'block_name',
          hint: 'LOT NO',
        },
        {
          key: 'slab_type_name',
          label: 'Slab type',
          type: 'text',
          required: true,
          easystoneKey: 'slab_type_name',
        },
        {
          key: 'slab_dimension',
          label: 'Size',
          type: 'text',
          required: true,
          unit: 'inch',
          easystoneKey: 'slab_dimension',
          hint: 'first SIZE line as written, e.g. "124 X 39"',
        },
        {
          key: 'slab_thickness',
          label: 'Thickness',
          type: 'text',
          required: true,
          easystoneKey: 'slab_thickness',
          hint: 'like "18 mm"',
        },
        {
          key: 'total_slabs',
          label: 'Total slabs (pics)',
          type: 'number',
          required: true,
          easystoneKey: 'total_slabs',
          hint: 'PICS / pieces / slabs count',
        },
        {
          key: 'price',
          label: 'Price',
          type: 'number',
          required: false,
          unit: '₹/sq ft',
          role: 'price',
          easystoneKey: 'price',
          hint: 'rate per sq ft — first number of a range',
        },
        {
          key: 'color',
          label: 'Color',
          type: 'text',
          required: false,
          easystoneKey: 'color',
        },
        {
          key: 'finish',
          label: 'Finish',
          type: 'text',
          required: false,
          easystoneKey: 'finish',
        },
      ],
    },
  },
  general: {
    label: 'General product',
    template: {
      fields: [
        {
          key: 'name',
          label: 'Product name',
          type: 'text',
          required: true,
          role: 'name',
        },
        {
          key: 'sku',
          label: 'SKU / Code',
          type: 'text',
          required: false,
          role: 'lot',
        },
        {
          key: 'price',
          label: 'Price',
          type: 'number',
          required: false,
          unit: '₹',
          role: 'price',
        },
        {
          key: 'unit',
          label: 'Unit',
          type: 'text',
          required: false,
          hint: 'piece, box, bag, sq ft…',
        },
        {
          key: 'stock',
          label: 'Stock / Quantity',
          type: 'number',
          required: false,
        },
        {
          key: 'description',
          label: 'Description',
          type: 'text',
          required: false,
        },
      ],
    },
  },
};

export const DEFAULT_PRODUCT_FIELDS: ProductFieldSettings = {
  default: PRODUCT_FIELD_PRESETS.stone.template,
  byCategory: {},
  units: resolveUnitSettings(null),
};

const MAX_FIELDS = 30;
const MAX_OPTIONS = 100;
const TYPES: ProductFieldType[] = ['text', 'number', 'select'];
const ROLES: ProductFieldRole[] = ['name', 'lot', 'price'];

function str(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : '';
}

/** "Bag weight (kg)" → "bag_weight_kg". */
export function fieldKeyFromLabel(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'field'
  );
}

function resolveField(raw: unknown): ProductFieldDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const label = str(r.label, 80);
  if (!label) return null;
  const key = fieldKeyFromLabel(str(r.key, 40) || label);
  const type = TYPES.includes(r.type as ProductFieldType)
    ? (r.type as ProductFieldType)
    : 'text';
  const options = Array.isArray(r.options)
    ? [...new Set(r.options.map((o) => str(o, 80)).filter(Boolean))].slice(
        0,
        MAX_OPTIONS,
      )
    : [];
  const field: ProductFieldDef = {
    key,
    label,
    type,
    required: r.required === true,
  };
  if (type === 'select') field.options = options;
  const unit = str(r.unit, 20);
  if (unit) field.unit = unit;
  if (ROLES.includes(r.role as ProductFieldRole))
    field.role = r.role as ProductFieldRole;
  const hint = str(r.hint, 200);
  if (hint) field.hint = hint;
  const es = str(r.easystoneKey, 60);
  if (es) field.easystoneKey = es;
  return field;
}

/** A clean field list: unique keys, one field per role, and always a required name field. */
export function resolveProductFieldTemplate(
  raw: unknown,
  fallback: ProductFieldTemplate,
): ProductFieldTemplate {
  const list =
    raw && typeof raw === 'object'
      ? (raw as Record<string, unknown>).fields
      : null;
  if (!Array.isArray(list)) return fallback;
  const fields: ProductFieldDef[] = [];
  const keys = new Set<string>();
  const roles = new Set<ProductFieldRole>();
  for (const item of list) {
    const f = resolveField(item);
    if (!f || keys.has(f.key)) continue;
    if (f.role) {
      if (roles.has(f.role)) delete f.role;
      else roles.add(f.role);
    }
    keys.add(f.key);
    fields.push(f);
    if (fields.length >= MAX_FIELDS) break;
  }
  if (!fields.length) return fallback;
  if (!roles.has('name')) {
    const first = fields.find((f) => f.type === 'text') || fields[0];
    first.role = 'name';
  }
  const name = fields.find((f) => f.role === 'name');
  if (name) name.required = true;
  return { fields };
}

/** Settings with defaults filled in (stone fields when nothing is set — today's behaviour). */
export function resolveProductFieldSettings(
  raw: unknown,
): ProductFieldSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const def = resolveProductFieldTemplate(
    r.default,
    DEFAULT_PRODUCT_FIELDS.default,
  );
  const byCategory: Record<string, ProductFieldTemplate> = {};
  if (r.byCategory && typeof r.byCategory === 'object') {
    for (const [id, tpl] of Object.entries(
      r.byCategory as Record<string, unknown>,
    )) {
      if (!/^[0-9a-f-]{36}$/i.test(id) || !tpl) continue;
      const resolved = resolveProductFieldTemplate(tpl, def);
      if (resolved !== def) byCategory[id] = resolved;
    }
  }
  return { default: def, byCategory, units: resolveUnitSettings(r.units) };
}

/** The field list for a category (its own list, else the default). */
export function productFieldsForCategory(
  settings: ProductFieldSettings,
  categoryId: string | null | undefined,
): ProductFieldTemplate {
  return (categoryId && settings.byCategory[categoryId]) || settings.default;
}

/** True when every category uses the default list (category does not change the questions). */
export function usesOneFieldList(settings: ProductFieldSettings): boolean {
  return Object.keys(settings.byCategory).length === 0;
}

export function fieldByRole(
  tpl: ProductFieldTemplate,
  role: ProductFieldRole,
): ProductFieldDef | undefined {
  return tpl.fields.find((f) => f.role === role);
}
