import { BadRequestException } from '@nestjs/common';
import type { ResolvedRequiredField } from '../../ai/services/orchestration-v2/resolve-required-fields.util.js';
import {
  cleanImportText,
  mergeUnmappedImportFields,
  type ImportFactInput,
} from './import-extracted-facts.util.js';
import { HUMAN_CONFIRMED_FACTS_KEY } from './human-confirmed-facts.util.js';

function typedValue(
  value: unknown,
  field: ResolvedRequiredField,
  fromColumn: boolean,
): unknown {
  let result = value;
  if (fromColumn && typeof value === 'string') {
    if (field.type === 'number' && value.trim() !== '') result = Number(value);
    if (field.type === 'boolean') {
      if (value.trim().toLowerCase() === 'true') result = true;
      if (value.trim().toLowerCase() === 'false') result = false;
    }
    if (field.type === 'array') {
      try {
        result = JSON.parse(value);
      } catch {
        /* report the original value below */
      }
    }
  }
  const valid =
    field.type === 'number'
      ? typeof result === 'number' && Number.isFinite(result)
      : field.type === 'boolean'
        ? typeof result === 'boolean'
        : field.type === 'array'
          ? Array.isArray(result) &&
            result.every((v) => typeof v === 'string') &&
            (!field.enumValues ||
              result.every((v) => field.enumValues!.includes(v)))
          : typeof result === 'string' &&
            (field.type !== 'enum' ||
              !field.enumValues ||
              field.enumValues.includes(result));
  if (!valid)
    throw new BadRequestException(
      `Import facts.${field.key}: expected ${field.type}${field.enumValues ? ` (${field.enumValues.join(', ')})` : ''}`,
    );
  return typeof result === 'string' ? result.trim() : result;
}

/** Uses only current stage/segment definitions; never guesses from the retired goal schema. */
export function buildImportOrchestrationFacts(
  input: ImportFactInput,
  extraFields: Record<string, string> | undefined,
  explicitFacts: Record<string, unknown> | undefined,
  requiredFields: ResolvedRequiredField[],
): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries({
    contact_name: input.name,
    city: input.city,
    state: input.state,
    material_type: input.product,
    business_type: input.businessType,
  })) {
    const value = cleanImportText(raw);
    if (value) base[key] = value;
  }
  if (base.city || base.state)
    base.location = [base.city, base.state].filter(Boolean).join(', ');
  const normalize = (key: string) =>
    key
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ' ');
  const configured = new Map(requiredFields.map((f) => [f.key, f]));
  for (const [key, value] of Object.entries(explicitFacts || {})) {
    if (!configured.has(key))
      throw new BadRequestException(
        `Import facts.${key}: not configured for this stage/segment. Call get_lead_import_options; preserve other information in extraFields.`,
      );
    base[key] = typedValue(value, configured.get(key)!, false);
  }
  for (const field of requiredFields) {
    if (Object.prototype.hasOwnProperty.call(explicitFacts || {}, field.key))
      continue;
    const matches = Object.entries(extraFields || {}).filter(([key]) =>
      [normalize(field.key), normalize(field.label)].includes(normalize(key)),
    );
    if (matches.length > 1)
      throw new BadRequestException(
        `Import facts.${field.key}: multiple matching columns. Provide one explicit facts value to resolve the ambiguity.`,
      );
    if (matches.length === 1 && cleanImportText(matches[0][1]))
      base[field.key] = typedValue(matches[0][1], field, true);
    else if (base[field.key] !== undefined)
      base[field.key] = typedValue(base[field.key], field, true);
  }
  const unmapped = mergeUnmappedImportFields(null, extraFields)?.unmapped;
  if (unmapped) base.unmapped = unmapped;
  if (Object.keys(base).length)
    base[HUMAN_CONFIRMED_FACTS_KEY] = Object.keys(base);
  return base;
}

/** One atomic insert seeds the current store and retains the old store for existing consumers. */
export function buildImportStateRow(
  leadId: string,
  extractedData: Record<string, unknown> | null,
  facts: Record<string, unknown>,
) {
  return { leadId, extractedData: extractedData || {}, facts };
}
