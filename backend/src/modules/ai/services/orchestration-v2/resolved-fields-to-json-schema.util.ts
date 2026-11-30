/**
 * AI orchestration redesign, Act-loop extraction (see update-lead-info.handler.ts's file header).
 *
 * `sanitizeExtractionPayload`/`sanitizeExtractedFieldValue` (field-extraction-validation.util.ts) do
 * real, generic data-hygiene work that has nothing to do with Goal Engine specifically — customer-
 * refusal detection ("no fixed budget" -> a sentinel instead of a garbage string), strict enum
 * matching, and rejecting non-monetary text in price/budget fields. They were originally always
 * called with the Goal Engine's own dynamic schema (`processUnionSchema`/`mergedGoalSchema`), but
 * their actual signature only needs `{type, enum?, items?}` per field — nothing Goal-Engine-specific.
 * This converts `resolveRequiredFields`'s output into that same minimal shape, so the new
 * `update_lead_info` handler can reuse this validation as-is instead of losing it.
 */
import type { ResolvedRequiredField } from './resolve-required-fields.util.js';

export function resolvedFieldsToJsonSchema(
  fields: ResolvedRequiredField[] | null | undefined,
): {
  properties: Record<
    string,
    { type: string; enum?: string[]; items?: { enum: string[] }; description?: string }
  >;
} {
  const properties: Record<string, any> = {};
  for (const field of fields ?? []) {
    // The model only knows what a field means from this text (Lead Fields label + description).
    const about = [field.label, field.description]
      .filter((t, i, all) => t && all.indexOf(t) === i)
      .join(' — ');
    const describe = about ? { description: about } : {};
    if (field.type === 'enum') {
      properties[field.key] = {
        type: 'string',
        ...(field.enumValues ? { enum: field.enumValues } : {}),
        ...describe,
      };
    } else if (field.type === 'array') {
      properties[field.key] = {
        type: 'array',
        ...(field.enumValues ? { items: { enum: field.enumValues } } : {}),
        ...describe,
      };
    } else {
      properties[field.key] = { type: field.type, ...describe };
    }
  }
  return { properties };
}
