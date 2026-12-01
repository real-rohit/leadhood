export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'in'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'exists'
  | 'is_null';

export type FilterSource =
  | 'leads'
  /** An org Lead Field: resolved across facts > extracted_data > customer_data > ai_memory, all its names. */
  | 'lead_field'
  | 'extracted_data'
  | 'ai_memory'
  | 'stage'
  | 'conversation'
  /** S4: a normalised value (dq_lead_values), key dq_<list>: dq_city, dq_customer_type, dq_lead_source. */
  | 'normalized';

export interface FilterFieldDefinition {
  key: string;
  source: FilterSource;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'date' | 'uuid';
  label: string;
  ops: FilterOperator[];
  /** Additional JSONB keys checked for extracted_data / ai_memory fields */
  aliases?: string[];
  enumValues?: string[];
  description?: string;
  /** Saved-value coverage, used to choose populated insight fields before applying query caps. */
  observedCount?: number;
  /** Lead Fields role (city, budget, …) — e.g. a budget filter also counts leads.value. */
  role?: string;
}

export interface LeadFilterCondition {
  field: string;
  source: FilterSource;
  op: FilterOperator;
  value?: string | number | boolean | string[];
  /** Extra JSONB keys from Lead Intelligence — must match widget COALESCE. */
  aliases?: string[];
}

export interface CanonicalFilterSpec {
  filters: LeadFilterCondition[];
  logic: 'AND' | 'OR';
  explanation?: string;
  unmappedTerms?: string[];
}

export interface LeadFilterCatalog {
  fields: FilterFieldDefinition[];
  generatedAt: string;
}

export interface ParsedLeadFilterResult {
  filterSpec: CanonicalFilterSpec;
  valid: boolean;
  validationErrors?: string[];
}
