/**
 * Lead Fields — the org's dictionary of what a lead can know (name, phone, city, material, …).
 * Stored per org in `organizations.settings.leadFields`, edited in AI Orchestration → Lead Fields and
 * over MCP. Every writer normalizes keys to it and every reader resolves through it, so one fact has
 * one key instead of five (customerCity / fitterCity / location / …). See lead-fields-dictionary/.
 *
 * Nothing here hard-codes an org's fields. Code that needs a meaning (a quote needs the quantity,
 * filters need the city) asks for the field with that `role`. Fixed by code are only:
 *   - the four lead-column fields (name, phone, email, company — they are `leads` columns),
 *   - the role list, and
 *   - the signals: events the system detects itself (first reply sent, quote sent, …). A stage's
 *     exit criteria may name a signal; the AI never saves one and the customer is never asked.
 *
 * An org that has not saved a dictionary gets STARTER_LEAD_FIELDS (same keys/aliases the CRM used
 * before the dictionary existed), plus fields proposed from its own stage criteria and customer types.
 */

export type LeadFieldType = 'string' | 'number' | 'boolean' | 'enum' | 'date';

export const LEAD_FIELD_ROLES = [
  'city',
  'state',
  'country',
  'material',
  'quantity',
  'budget',
  'timeline',
  'project_type',
] as const;
export type LeadFieldRole = (typeof LEAD_FIELD_ROLES)[number];

/** Where a field's value lives: a `leads` column, or `lead_states.facts`. */
export type LeadFieldStorage = 'facts' | 'name' | 'phone' | 'email' | 'company';
export const LEAD_COLUMN_STORAGES: Exclude<LeadFieldStorage, 'facts'>[] = [
  'name',
  'phone',
  'email',
  'company',
];

export interface LeadFieldDef {
  /** The org's key for this field. Never renamed once used — old names go to `aliases`. */
  key: string;
  label: string;
  /** What it means — shown to the AI in update_lead_info. */
  description?: string;
  type: LeadFieldType;
  /** Choices for type "enum". A customer type may narrow them for its own leads. */
  options?: string[];
  /** Other keys the same fact is stored under (old names, other customer types). */
  aliases: string[];
  role?: LeadFieldRole;
  storage: LeadFieldStorage;
}

export interface LeadSignalDef {
  key: string;
  label: string;
  description: string;
}

/** Events the system detects from messages / artifacts — see lead-signals.util.ts. */
export const LEAD_SIGNALS: LeadSignalDef[] = [
  {
    key: 'first_reply_sent',
    label: 'First reply sent',
    description: 'The AI or an agent has sent at least one reply on this lead.',
  },
  {
    key: 'product_shared',
    label: 'Product photos shared',
    description: 'A product photo or video was sent to the customer.',
  },
  {
    key: 'price_shared',
    label: 'Price shared',
    description: 'A rate / price was sent to the customer.',
  },
  {
    key: 'quote_sent',
    label: 'Quote sent',
    description: 'A formal quote / proposal was sent.',
  },
];
const SIGNAL_KEYS = new Set(LEAD_SIGNALS.map((s) => s.key.toLowerCase()));

export function isLeadSignalKey(key: string): boolean {
  return SIGNAL_KEYS.has(key.toLowerCase());
}

export interface LeadFieldSettings {
  fields: LeadFieldDef[];
  savedAt?: string;
  savedBy?: string;
}

const f = (
  key: string,
  label: string,
  aliases: string[],
  extra: Partial<LeadFieldDef> = {},
): LeadFieldDef => ({
  key,
  label,
  type: 'string',
  storage: 'facts',
  ...extra,
  aliases: aliases.filter((a) => a !== key),
});

/**
 * The starting dictionary. Keys/aliases are the ones found on prod before the dictionary existed
 * (lead-profile / qualification / filter alias tables merged), so an org without a saved
 * dictionary resolves exactly the facts it resolved before.
 */
export const STARTER_LEAD_FIELDS: LeadFieldDef[] = [
  f('name', 'Name', ['contact_name', 'customer_name', 'customerName', 'fullName', 'full_name', 'contactName'], {
    storage: 'name',
    description: "Customer's name.",
  }),
  f('phone', 'Phone', ['mobileNumber', 'mobile', 'phoneNumber', 'whatsappNumber', 'whatsapp', 'mobileAlt', 'alternateNumber'], {
    storage: 'phone',
    description: "Customer's phone / WhatsApp number.",
  }),
  f('email', 'Email', ['emailId', 'email_id'], { storage: 'email' }),
  f('company', 'Company', ['companyName', 'company_name', 'firmName'], {
    storage: 'company',
    description: "Customer's company / firm / shop name.",
  }),
  f(
    'city',
    'City',
    ['location', 'customerCity', 'companyCity', 'customer_city', 'projectLocation', 'project_location', 'fitterCity', 'delivery_city', 'deliveryCity', 'site_location'],
    { role: 'city', description: 'City of the customer / delivery site.' },
  ),
  f('state', 'State', [], { role: 'state' }),
  f('pincode', 'Pincode', ['pinCode', 'pin_code']),
  f('country', 'Country', ['countryIso', 'exportDestination'], { role: 'country' }),
  f(
    'material',
    'Material',
    ['property_type', 'product_type', 'productType', 'productTypeInterest', 'materialType', 'material_type', 'marbleType', 'marble_type', 'materialName', 'materialInterested', 'materialOffered', 'materialRequired'],
    { role: 'material', description: 'Product / material the customer wants (a kind of product or one variety).' },
  ),
  f(
    'quantity_sqft',
    'Quantity (sqft)',
    ['requirementSqft', 'requiredSqft', 'requirement_sqft', 'required_sqft', 'sqft', 'totalAreaSqft', 'approx_quantity_sqft', 'approxQuantity', 'approxSqft', 'quantity', 'area_sqft', 'requirementSqFt'],
    { role: 'quantity', description: 'How much is needed, in the unit the business sells by (a number or a range).' },
  ),
  f(
    'budget',
    'Budget',
    ['budgetRange', 'budget_range', 'estimated_value', 'budget_or_target_price', 'target_price', 'targetPrice', 'budget_amount'],
    { role: 'budget', description: 'Budget or target price.' },
  ),
  f(
    'timeline',
    'Timeline',
    ['when', 'delivery_timeline', 'materialNeededBy', 'material_needed_by', 'supplyTimeline', 'orderConfirmTimeline', 'orderTimeline', 'order_timeline', 'purchase_timeline', 'laying_start_timeline', 'needed_by', 'neededBy', 'material_deadline'],
    { role: 'timeline', description: 'When they need the material / will buy.' },
  ),
  f('colour', 'Colour preference', ['colourPreference', 'colour_preference', 'colorPreference', 'color_preference', 'flooringColorPreference', 'color']),
  f('thickness', 'Thickness', ['thicknessRequired', 'thickness_required']),
  f('visitPreference', 'Visit preference', ['visit_preference']),
  f('project_type', 'Project type', ['projectType', 'application'], {
    role: 'project_type',
    description: 'What the project is (home, hotel, office, …).',
  }),
  f('projectStage', 'Project stage', ['project_stage']),
  f('referenceName', 'Reference name', ['reference_name'], { description: 'Who referred the customer.' }),
  f('referenceNumber', 'Reference number', ['reference_number'], { description: "Referrer's phone number." }),
];

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const TYPES = new Set<LeadFieldType>(['string', 'number', 'boolean', 'enum', 'date']);
const ROLES = new Set<string>(LEAD_FIELD_ROLES);
const STORAGES = new Set<string>(['facts', ...LEAD_COLUMN_STORAGES]);

const clean = (v: unknown, max: number) =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

/**
 * Validated copy of a dictionary. Throws a readable Error on a broken one (duplicate key/alias,
 * two fields with one role, bad key); drops empty bits. The four column fields are always present.
 */
export function normalizeLeadFields(raw: unknown): LeadFieldDef[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: LeadFieldDef[] = [];
  const seen = new Map<string, string>();
  const roles = new Map<string, string>();
  const storages = new Map<string, string>();
  const claim = (name: string, owner: string) => {
    const k = name.toLowerCase();
    const prev = seen.get(k);
    if (prev && prev !== owner)
      throw new Error(`"${name}" is used by both "${prev}" and "${owner}"`);
    seen.set(k, owner);
  };
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const key = clean(r.key, 64);
    if (!key) continue;
    if (!KEY_RE.test(key))
      throw new Error(`Field key "${key}" must start with a letter and use letters, numbers or _`);
    if (isLeadSignalKey(key))
      throw new Error(`"${key}" is a system signal, not a field`);
    const type = TYPES.has(r.type as LeadFieldType) ? (r.type as LeadFieldType) : 'string';
    const options = Array.isArray(r.options)
      ? [...new Set(r.options.map((o) => clean(o, 120)).filter(Boolean))].slice(0, 60)
      : [];
    if (type === 'enum' && !options.length)
      throw new Error(`Field "${key}" is a choice list but has no options`);
    const role = typeof r.role === 'string' && ROLES.has(r.role) ? (r.role as LeadFieldRole) : undefined;
    if (role) {
      if (roles.has(role)) throw new Error(`Role "${role}" is on both "${roles.get(role)}" and "${key}"`);
      roles.set(role, key);
    }
    const storage = typeof r.storage === 'string' && STORAGES.has(r.storage) ? (r.storage as LeadFieldStorage) : 'facts';
    if (storage !== 'facts') {
      if (storages.has(storage)) throw new Error(`Lead ${storage} is on both "${storages.get(storage)}" and "${key}"`);
      storages.set(storage, key);
    }
    claim(key, key);
    const aliases: string[] = [];
    for (const a of Array.isArray(r.aliases) ? r.aliases : []) {
      const alias = clean(a, 64);
      if (!alias || alias.toLowerCase() === key.toLowerCase() || !KEY_RE.test(alias)) continue;
      if (isLeadSignalKey(alias)) continue;
      claim(alias, key);
      if (!aliases.includes(alias)) aliases.push(alias);
    }
    const description = clean(r.description, 400);
    out.push({
      key,
      label: clean(r.label, 80) || humanizeFieldKey(key),
      ...(description ? { description } : {}),
      type,
      ...(type === 'enum' ? { options } : {}),
      aliases: aliases.slice(0, 40),
      ...(role ? { role } : {}),
      storage,
    });
  }
  // Column fields are part of every dictionary.
  for (const col of LEAD_COLUMN_STORAGES) {
    if (storages.has(col)) continue;
    const starter = STARTER_LEAD_FIELDS.find((s) => s.storage === col)!;
    if (seen.has(starter.key.toLowerCase()))
      throw new Error(`"${starter.key}" must be the lead ${col} field`);
    out.unshift({ ...starter, aliases: starter.aliases.filter((a) => !seen.has(a.toLowerCase())) });
  }
  return out;
}

/** "requirementSqft" / "requirement_sqft" → "Requirement sqft". */
export function humanizeFieldKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** Fast lookups over one org's dictionary. */
export class LeadFieldIndex {
  private readonly byName = new Map<string, LeadFieldDef>();
  private readonly byRole = new Map<LeadFieldRole, LeadFieldDef>();
  private readonly byStorage = new Map<LeadFieldStorage, LeadFieldDef>();

  constructor(readonly fields: LeadFieldDef[]) {
    for (const fd of fields) {
      this.byName.set(fd.key.toLowerCase(), fd);
      for (const a of fd.aliases) this.byName.set(a.toLowerCase(), fd);
      if (fd.role) this.byRole.set(fd.role, fd);
      if (fd.storage !== 'facts') this.byStorage.set(fd.storage, fd);
    }
  }

  /** The field a stored key belongs to (customerCity → city), or undefined. */
  field(key: string): LeadFieldDef | undefined {
    return this.byName.get(key.toLowerCase());
  }

  /** The org's key for a stored key; unknown keys map to themselves. */
  canonical(key: string): string {
    return this.field(key)?.key ?? key;
  }

  forRole(role: LeadFieldRole): LeadFieldDef | undefined {
    return this.byRole.get(role);
  }

  forStorage(storage: LeadFieldStorage): LeadFieldDef | undefined {
    return this.byStorage.get(storage);
  }

  /** Every key (field key + aliases) that holds the same fact. */
  namesOf(key: string): string[] {
    const fd = this.field(key);
    return fd ? [fd.key, ...fd.aliases] : [key];
  }
}

export const DEFAULT_LEAD_FIELD_INDEX = new LeadFieldIndex(STARTER_LEAD_FIELDS);

export interface ProposalSources {
  /** All stages' exit criteria. */
  exitCriteria?: Array<{ key: string; label?: string }>;
  /** All customer types' required fields. */
  segmentFields?: Array<{
    key: string;
    label?: string;
    type?: string;
    enumValues?: string[];
    description?: string;
  }>;
}

/**
 * A dictionary for an org that has not saved one: the starter fields, plus every key its stage
 * criteria and customer types use that is not already a starter field or alias, as its own field.
 */
export function proposeLeadFields(src: ProposalSources): LeadFieldDef[] {
  const fields = STARTER_LEAD_FIELDS.map((fd) => ({ ...fd, aliases: [...fd.aliases] }));
  const index = () => new LeadFieldIndex(fields);
  let idx = index();
  const addField = (def: LeadFieldDef) => {
    fields.push(def);
    idx = index();
  };
  for (const sf of src.segmentFields || []) {
    const key = clean(sf.key, 64);
    if (!key || !KEY_RE.test(key) || isLeadSignalKey(key)) continue;
    const known = idx.field(key);
    if (known) {
      if (!known.description && sf.description) known.description = clean(sf.description, 400);
      continue;
    }
    const type: LeadFieldType =
      sf.type === 'number' || sf.type === 'boolean' ? sf.type : sf.type === 'enum' && sf.enumValues?.length ? 'enum' : 'string';
    addField({
      key,
      label: clean(sf.label, 80) || humanizeFieldKey(key),
      ...(sf.description ? { description: clean(sf.description, 400) } : {}),
      type,
      ...(type === 'enum' ? { options: [...new Set((sf.enumValues || []).map((o) => clean(o, 120)).filter(Boolean))] } : {}),
      aliases: [],
      storage: 'facts',
    });
  }
  for (const c of src.exitCriteria || []) {
    const key = clean(c.key, 64);
    if (!key || !KEY_RE.test(key) || isLeadSignalKey(key) || idx.field(key)) continue;
    const label = clean(c.label, 400);
    addField({
      key,
      label: label.length <= 80 && label ? label : humanizeFieldKey(key),
      ...(label ? { description: label } : {}),
      type: 'string',
      aliases: [],
      storage: 'facts',
    });
  }
  return fields;
}

/**
 * A fact payload with every key moved to the org's key (customerCity → city). Signal keys are
 * dropped — the system decides those. Unknown keys stay as they are.
 */
export function normalizeFactKeys(
  payload: Record<string, unknown>,
  index: LeadFieldIndex,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload || {})) {
    if (isLeadSignalKey(k)) continue;
    out[index.canonical(k)] = v;
  }
  return out;
}
