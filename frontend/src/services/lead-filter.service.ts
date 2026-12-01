import { useQuery } from '@tanstack/react-query';
import { api } from '../utils/api';

/**
 * Lead filter catalog (backend: GET /leads/filter-catalog, lead-filter-catalog.service.ts) — every
 * field a lead filter can use, with its label. The org's Lead Fields are in it with source
 * 'lead_field' (their old names in `aliases`), so chip labels and saved presets read from here
 * instead of a hard-coded key → label map.
 */

export type LeadFilterSource =
  | 'leads'
  | 'lead_field'
  | 'extracted_data'
  | 'ai_memory'
  | 'stage'
  | 'conversation';

export interface LeadFilterFieldDef {
  key: string;
  source: LeadFilterSource;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'date' | 'uuid';
  label: string;
  ops: string[];
  aliases?: string[];
  enumValues?: string[];
  description?: string;
  role?: string;
}

export interface LeadFilterCatalog {
  fields: LeadFilterFieldDef[];
  generatedAt: string;
}

/** The part of a filter condition that names its field. */
export interface LeadFilterFieldRef {
  field: string;
  source: string;
  aliases?: string[];
}

export const LEAD_FILTER_CATALOG_QUERY_KEY = ['lead-filter-catalog'] as const;

export function useLeadFilterCatalog() {
  return useQuery<LeadFilterCatalog>({
    queryKey: LEAD_FILTER_CATALOG_QUERY_KEY,
    queryFn: () => api.get<LeadFilterCatalog>('/leads/filter-catalog'),
    staleTime: 5 * 60_000,
  });
}

/**
 * The catalog field a condition refers to: same key and source, then same key, then a field that
 * lists the key as an old name (a preset saved on "location" before it became the City Lead Field).
 */
export function findLeadFilterField(
  catalog: LeadFilterCatalog | undefined,
  ref: LeadFilterFieldRef,
): LeadFilterFieldDef | undefined {
  const fields = catalog?.fields;
  if (!fields?.length || !ref.field) return undefined;
  const key = ref.field.toLowerCase();
  return (
    fields.find((f) => f.key === ref.field && f.source === ref.source) ||
    fields.find((f) => f.key === ref.field) ||
    fields.find((f) => f.key.toLowerCase() === key) ||
    fields.find((f) => (f.aliases || []).some((a) => a.toLowerCase() === key))
  );
}

/** "productTypeInterest" / "property_type" → "Product type interest" / "Property type". */
export function humanizeFilterKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\s]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

export function leadFilterFieldLabel(
  catalog: LeadFilterCatalog | undefined,
  ref: LeadFilterFieldRef,
): string {
  return findLeadFilterField(catalog, ref)?.label || humanizeFilterKey(ref.field);
}

const JSON_SOURCES = new Set(['extracted_data', 'ai_memory', 'lead_field']);

/**
 * A condition saved on an old JSON key that is now a name of an org Lead Field, rewritten as that
 * Lead Field — the backend runs it that way already; rewriting lets Lead Intelligence widgets show
 * it as active and the chip read as the field.
 */
export function canonicalLeadFilterCondition<T extends LeadFilterFieldRef>(
  catalog: LeadFilterCatalog | undefined,
  condition: T,
): T {
  if (!JSON_SOURCES.has(condition.source)) return condition;
  const def = findLeadFilterField(catalog, condition);
  if (!def || def.source !== 'lead_field') return condition;
  if (def.key === condition.field && condition.source === 'lead_field') return condition;
  return { ...condition, field: def.key, source: 'lead_field', aliases: [...(def.aliases || [])] };
}
