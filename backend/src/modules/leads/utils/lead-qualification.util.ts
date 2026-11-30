/**
 * The standard qualification fields of a lead (§10br): quantity, timeline, budget, plus project type,
 * material and city. The AI saves these under stage-specific keys (`requiredSqft`, `orderTimeline`,
 * `budget_or_target_price`, …) spread over several JSON stores; this is the one place that maps all of
 * them to the standard keys, so reports and the lead page read the same answer.
 */

export const QUALIFICATION_FIELDS = [
  {
    key: 'quantity_sqft',
    label: 'Quantity (sqft)',
    aliases: [
      'quantity_sqft',
      'requirementSqft',
      'requiredSqft',
      'requirement_sqft',
      'required_sqft',
      'approx_quantity_sqft',
      'totalAreaSqft',
      'sqft',
      'quantity',
      'monthlyQuantity',
    ],
  },
  {
    key: 'timeline',
    label: 'Timeline',
    aliases: [
      'timeline',
      'orderTimeline',
      'purchase_timeline',
      'delivery_timeline',
      'materialNeededBy',
      'material_needed_by',
      'supplyTimeline',
      'orderConfirmTimeline',
      'when',
    ],
  },
  {
    key: 'budget',
    label: 'Budget',
    aliases: [
      'budget',
      'budget_or_target_price',
      'budgetRange',
      'budget_range',
      'target_price',
      'estimated_value',
    ],
  },
  {
    key: 'project_type',
    label: 'Project type',
    aliases: ['project_type', 'projectType', 'project_stage'],
  },
  {
    key: 'material_type',
    label: 'Material',
    aliases: [
      'material_type',
      'materialType',
      'property_type',
      'product_type',
      'productType',
      'marbleType',
      'materialRequired',
    ],
  },
  {
    key: 'city',
    label: 'City',
    aliases: ['city', 'customerCity', 'location', 'delivery_city'],
  },
] as const;

export type QualificationKey = (typeof QUALIFICATION_FIELDS)[number]['key'];

export type QualificationValue = { value: string; from: string } | null;
export type LeadQualification = Record<QualificationKey, QualificationValue>;

const EMPTY_VALUES = new Set([
  '',
  'null',
  'undefined',
  'unknown',
  'n/a',
  'na',
  '-',
  '0',
]);

function usable(raw: unknown): string | null {
  let text: string;
  if (typeof raw === 'string') text = raw.trim();
  else if (typeof raw === 'number' || typeof raw === 'boolean') text = `${raw}`;
  else return null;
  return EMPTY_VALUES.has(text.toLowerCase()) ? null : text;
}

/**
 * Pick each standard field from the lead's stores, in priority order. The first store that has any
 * alias with a real value wins (stores are passed most-trusted first).
 */
export function resolveQualification(
  stores: Array<{
    name: string;
    data: Record<string, unknown> | null | undefined;
  }>,
): LeadQualification {
  const out = {} as LeadQualification;
  for (const field of QUALIFICATION_FIELDS) {
    out[field.key] = null;
    for (const store of stores) {
      const data = store.data || {};
      const hit = field.aliases.find((alias) => usable(data[alias]) !== null);
      if (hit) {
        out[field.key] = { value: usable(data[hit])!, from: store.name };
        break;
      }
    }
  }
  return out;
}

/** "2000–3000_sq.ft" → "2000–3000 sq.ft", "witnin_a_week" → "within a week". */
export function humanizeFormAnswer(raw: string): string {
  return raw
    .replace(/_+/g, ' ')
    .replace(/\bwitnin\b/gi, 'within')
    .replace(/\bmore than month\b/i, 'more than 1 month')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Meta lead-form question name → standard key (questions differ per form, so match by meaning). */
function standardKeyForFormQuestion(name: string): QualificationKey | null {
  const q = name.toLowerCase();
  if (/square_?feet|sq_?ft|sqft|area|quantity/.test(q)) return 'quantity_sqft';
  if (/how_soon|planning_to_buy|timeline|when_/.test(q)) return 'timeline';
  if (/budget|price_range/.test(q)) return 'budget';
  if (/type_of_project|project/.test(q)) return 'project_type';
  if (/stone|marble|granite|material/.test(q)) return 'material_type';
  if (/^city$|city|location/.test(q)) return 'city';
  return null;
}

/** The standard facts answered in a Meta lead form (field_data from the Graph API). */
/** Owner's per-form mapping: question name → a standard field or 'ignore', plus answer labels. */
export type MetaFormMapping = Record<string, { field?: QualificationKey | 'ignore' | null; answers?: Record<string, string> }>;

/** The standard key a question maps to: the owner's choice, else matched by meaning. */
export function formQuestionKey(name: string, mapping?: MetaFormMapping | null): QualificationKey | null {
  const chosen = mapping?.[name]?.field;
  if (chosen === 'ignore') return null;
  if (chosen) return chosen;
  return standardKeyForFormQuestion(name);
}

/** How an answer is saved: the owner's label for it, else the cleaned-up raw value. */
export function formAnswerLabel(question: string, raw: string, mapping?: MetaFormMapping | null): string {
  return mapping?.[question]?.answers?.[raw]?.trim() || humanizeFormAnswer(raw);
}

export function metaFormAnswersToFacts(
  fieldData: Array<{ name?: string; values?: unknown[] }> | null | undefined,
  mapping?: MetaFormMapping | null,
): Partial<Record<QualificationKey, string>> {
  const facts: Partial<Record<QualificationKey, string>> = {};
  for (const field of fieldData || []) {
    const key = field?.name ? formQuestionKey(field.name, mapping) : null;
    const raw = usable(Array.isArray(field?.values) ? field.values[0] : null);
    if (!key || !raw || facts[key]) continue;
    facts[key] = formAnswerLabel(field.name!, raw, mapping);
  }
  return facts;
}
