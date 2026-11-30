import { BadRequestException } from '@nestjs/common';
import { CanonicalFilterSpec } from './lead-filter.types.js';

export function parseFiltersParam(
  filtersJson?: string,
): CanonicalFilterSpec | null {
  if (!filtersJson?.trim()) return null;
  try {
    const parsed = JSON.parse(filtersJson) as CanonicalFilterSpec;
    if (!parsed.filters || !Array.isArray(parsed.filters)) {
      throw new Error('Invalid filters shape');
    }
    return {
      filters: parsed.filters,
      logic: parsed.logic === 'OR' ? 'OR' : 'AND',
    };
  } catch {
    throw new BadRequestException('Invalid filters JSON');
  }
}

function normalizeFilterFieldName(field: string): string {
  return field.toLowerCase().replace(/_/g, '').replace(/-/g, '').replace(/\s/g, '');
}

/** Drop matching AI-filter conditions so a facet can still show other values. */
export function omitFieldsFromFiltersJson(
  filtersJson: string | undefined,
  fieldKeys: string[],
): string | undefined {
  if (!filtersJson?.trim() || fieldKeys.length === 0) return filtersJson;
  try {
    const spec = parseFiltersParam(filtersJson);
    if (!spec?.filters?.length) return filtersJson;
    const names = new Set(fieldKeys.map(normalizeFilterFieldName));
    spec.filters = spec.filters.filter(
      (f) => !names.has(normalizeFilterFieldName(f.field || '')),
    );
    if (!spec.filters.length) return undefined;
    return JSON.stringify(spec);
  } catch {
    return filtersJson;
  }
}
