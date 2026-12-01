import { isUndecidedValue } from '../constants/field-sentinel.js';

/**
 * Deterministic cross-field inference for routing enums before goal evaluation.
 * e.g. "2300 sqft marbles" → productTypeInterest: "Marble"
 */
export function inferRoutingFieldsFromContext(
  extractedData: Record<string, unknown>,
  latestMessage?: string,
): Record<string, string> {
  const updates: Record<string, string> = {};
  const text = [
    latestMessage,
    extractedData.property_type,
    extractedData.propertyType,
    extractedData.requirement,
  ]
    .filter((v) => v != null && v !== '')
    .map((v) => String(v))
    .join(' ')
    .toLowerCase();

  if (!text) return updates;

  const currentProduct = extractedData.productTypeInterest;
  if (!currentProduct || isUndecidedValue(currentProduct)) {
    if (/\bmarbles?\b/.test(text)) {
      updates.productTypeInterest = 'Marble';
    } else if (/\bgranites?\b/.test(text)) {
      updates.productTypeInterest = 'Granite';
    } else if (/\bboth\b/.test(text) && /\b(marble|granite)\b/.test(text)) {
      updates.productTypeInterest = 'Both';
    }
  }

  return updates;
}
