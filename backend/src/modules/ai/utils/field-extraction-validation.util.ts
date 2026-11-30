import {
  FIELD_DECLINED,
  FIELD_NOT_RELEVANT,
  isFieldSentinel,
} from '../constants/field-sentinel.js';

const PRICE_FIELD_PATTERN = /price|budget|rate|cost|amount/i;

const REFUSAL_PATTERNS = [
  /\bno\s+fixed\b/i,
  /\bdon'?t\s+have\b/i,
  /\bdo\s+not\s+have\b/i,
  /\bcannot\s+provide\b/i,
  /\bcan'?t\s+provide\b/i,
  /\bsend\s+(me\s+)?your\s+best\b/i,
  /\bbest\s+offer\b/i,
  /\bnot\s+sure\b/i,
  /\bno\s+target\b/i,
  /\bprefer\s+not\b/i,
  /\bna\b/i,
];

/** Schedule, quantity, or non-monetary text that does not belong in price/budget fields. */
const NON_MONETARY_IN_PRICE_PATTERN =
  /\b(per\s+month|monthly|\/month|weeks?|days?|timeline|quantity|qty|units?|volume|asap|soon)\b/i;

const CURRENCY_OR_NUMBER_PATTERN =
  /^\$?\s*\d+([.,]\d+)?\s*(usd|inr|eur|dollars?)?$/i;

/** JSON Schema extension: only allow values from enum / items.enum */
export const ENUM_STRICT_KEY = 'x-enumStrict';

export function isEnumStrictField(fieldSchema?: Record<string, any>): boolean {
  if (!fieldSchema) return false;
  // Default ON when enum exists; explicit x-enumStrict: false = permissive (opt-out).
  if (fieldSchema[ENUM_STRICT_KEY] === false) return false;
  return getFieldEnumAllowed(fieldSchema).length > 0;
}

export function getFieldEnumAllowed(
  fieldSchema?: Record<string, any>,
): string[] {
  if (!fieldSchema) return [];
  if (fieldSchema.type === 'array' && Array.isArray(fieldSchema.items?.enum)) {
    return fieldSchema.items.enum.map((v: unknown) => String(v));
  }
  if (Array.isArray(fieldSchema.enum)) {
    return fieldSchema.enum.map((v: unknown) => String(v));
  }
  return [];
}

const GENERIC_ENUM_TOKENS = new Set([
  'normal',
  'standard',
  'regular',
  'basic',
  'special',
  'exotic',
  'premium',
  'type',
  'the',
  'and',
  'or',
  'for',
  'granite',
  'marble',
  'stone',
  'slab',
  'slabs',
]);

function tokenizeEnumText(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

/**
 * Case-insensitive match with light fuzzy fallback.
 * Returns canonical enum spelling when found.
 *
 * Fuzzy rules (safe / unique only):
 * - exact match
 * - customer fragment uniquely contained in one enum (e.g. "alaska" → "Exotic Alaska Granite")
 * - distinctive enum token present in customer text (token length ≥ 4, not generic)
 */
export function resolveStrictEnumValue(
  value: string,
  allowed: string[],
): string | null {
  const trimmed = value.trim();
  if (!trimmed || allowed.length === 0) return null;
  const lower = trimmed.toLowerCase();

  const exact = allowed.find((a) => a.toLowerCase() === lower);
  if (exact) return exact;

  // Unique substring containment (customer fragment inside enum, or full enum in text)
  if (lower.length >= 3) {
    const containsMatches = allowed.filter((a) => {
      const aLower = a.toLowerCase();
      return aLower.includes(lower) || lower.includes(aLower);
    });
    if (containsMatches.length === 1) return containsMatches[0];
  }

  const valueTokens = new Set(tokenizeEnumText(lower));
  if (valueTokens.size === 0) return null;

  const tokenMatches = allowed.filter((a) => {
    const aTokens = tokenizeEnumText(a);
    const distinctive = aTokens.filter(
      (t) => t.length >= 4 && !GENERIC_ENUM_TOKENS.has(t),
    );
    if (distinctive.length > 0) {
      return distinctive.some((t) => valueTokens.has(t) || lower.includes(t));
    }
    // Enum is only generic words (e.g. "Normal Granite") — require a non-shared cue
    // like "normal", not bare "granite" which matches every granite option.
    const cues = aTokens.filter((t) => !['granite', 'marble', 'stone'].includes(t));
    return cues.length > 0 && cues.every((t) => valueTokens.has(t));
  });

  if (tokenMatches.length === 1) return tokenMatches[0];
  return null;
}

/**
 * Fill missing strict-enum goal fields from raw customer text (deterministic).
 * Used so "alaska ki photo" satisfies granite_type before the LLM re-asks.
 */
export function inferStrictEnumFieldsFromText(
  properties: Record<string, any> | undefined | null,
  messageText: string | undefined | null,
  currentData: Record<string, unknown> = {},
): Record<string, string> {
  const updates: Record<string, string> = {};
  if (!properties || !messageText?.trim()) return updates;

  const text = messageText.trim();

  for (const [fieldKey, fieldSchema] of Object.entries(properties)) {
    if (!isEnumStrictField(fieldSchema)) continue;
    if (fieldSchema?.type === 'array') continue; // keep scalar enums only for now

    const existing = currentData[fieldKey];
    if (
      existing !== undefined &&
      existing !== null &&
      String(existing).trim() !== '' &&
      !isFieldSentinel(existing)
    ) {
      continue;
    }

    const allowed = getFieldEnumAllowed(fieldSchema);
    const resolved = resolveStrictEnumValue(text, allowed);
    if (resolved) {
      updates[fieldKey] = resolved;
    }
  }

  return updates;
}

function applyStrictEnumFilter(
  value: unknown,
  fieldSchema?: Record<string, any>,
): unknown | null {
  if (!isEnumStrictField(fieldSchema)) return value;

  const allowed = getFieldEnumAllowed(fieldSchema);
  if (allowed.length === 0) return value;

  if (isFieldSentinel(value)) return value;

  if (fieldSchema?.type === 'array') {
    const items = Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? [value]
        : [];
    const matched = items
      .map((v) => resolveStrictEnumValue(String(v), allowed))
      .filter((v): v is string => v !== null);
    const unique = [...new Set(matched)];
    return unique.length > 0 ? unique : null;
  }

  if (typeof value === 'string') {
    return resolveStrictEnumValue(value, allowed);
  }

  return null;
}

/**
 * Detect customer refusal phrasing → normalize to __DECLINED__.
 */
export function normalizeRefusalToDeclined(value: unknown): string | null {
  if (value === FIELD_DECLINED || value === FIELD_NOT_RELEVANT) {
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (upper === 'NOT_RELEVANT' || upper === '__NOT_RELEVANT__') {
    return FIELD_NOT_RELEVANT;
  }
  if (REFUSAL_PATTERNS.some((p) => p.test(trimmed))) {
    return FIELD_DECLINED;
  }
  return null;
}

/**
 * Reject values that are clearly wrong for a given schema field (e.g. volume in price field).
 * Returns null if value should be dropped, or the corrected value.
 */
export function sanitizeExtractedFieldValue(
  fieldKey: string,
  value: unknown,
  fieldSchema?: Record<string, any>,
): unknown | null {
  if (value === null || value === undefined || value === '') return null;

  const refusal = normalizeRefusalToDeclined(value);
  if (refusal) return refusal;

  if (value === FIELD_DECLINED) return FIELD_DECLINED;
  if (value === FIELD_NOT_RELEVANT) return FIELD_NOT_RELEVANT;

  // Array fields: whole-field sentinels, coerce scalar → single-element array
  if (fieldSchema?.type === 'array') {
    if (isFieldSentinel(value)) return value;
    let arrayVal: unknown[] | null = null;
    if (typeof value === 'string') {
      arrayVal = [value];
    } else if (Array.isArray(value)) {
      const filtered = value.filter(
        (v) => v !== null && v !== undefined && String(v).trim() !== '',
      );
      arrayVal = filtered.length > 0 ? filtered : null;
    }
    if (arrayVal === null) return null;
    return applyStrictEnumFilter(arrayVal, fieldSchema);
  }

  if (typeof value === 'string') {
    const upper = value.trim().toUpperCase();
    if (upper === 'NOT_RELEVANT' || upper === '__NOT_RELEVANT__') {
      return FIELD_NOT_RELEVANT;
    }
  }

  const keyLower = fieldKey.toLowerCase();
  const strVal = String(value).trim();

  // Price / budget fields must not hold schedule, quantity, or other non-monetary text
  if (PRICE_FIELD_PATTERN.test(keyLower)) {
    if (NON_MONETARY_IN_PRICE_PATTERN.test(strVal)) {
      return null;
    }
    if (fieldSchema?.type === 'number') {
      const num = Number(strVal.replace(/[^0-9.]/g, ''));
      if (Number.isNaN(num) || num <= 0) {
        if (!CURRENCY_OR_NUMBER_PATTERN.test(strVal)) {
          return null;
        }
      }
    }
    // Non-numeric price strings that aren't currency-like → drop
    if (
      fieldSchema?.type === 'number' &&
      typeof value === 'string' &&
      !CURRENCY_OR_NUMBER_PATTERN.test(strVal) &&
      !/^\d+([.,]\d+)?$/.test(strVal)
    ) {
      return null;
    }
  }

  // Date fields: reject obvious non-dates
  if (/date|followup|follow_up/i.test(keyLower)) {
    if (
      /week|month|asap|soon|timeline/i.test(strVal) &&
      !/\d{4}-\d{2}-\d{2}/.test(strVal) &&
      !/\d{1,2}[/-]\d{1,2}/.test(strVal)
    ) {
      return null;
    }
  }

  const strictFiltered = applyStrictEnumFilter(value, fieldSchema);
  if (strictFiltered === null) return null;
  return strictFiltered;
}

/**
 * Light sanitization for save_lead_memory ad-hoc values (no schema validation).
 */
export function sanitizeLeadMemoryValue(value: unknown): unknown | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const upper = trimmed.toUpperCase();
    if (upper === 'UNKNOWN' || upper === 'NOT_ASKED') {
      return null;
    }
    return trimmed;
  }
  if (Array.isArray(value)) {
    const filtered = value
      .map((v) => (typeof v === 'string' ? v.trim() : v))
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
    return filtered.length > 0 ? filtered : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return value;
}

/**
 * Sanitize a full update_lead_info payload against the goal extraction schema.
 */
export function sanitizeExtractionPayload(
  data: Record<string, any>,
  schema?: Record<string, any> | null,
): Record<string, any> {
  if (!data || typeof data !== 'object') return {};

  const properties = schema?.properties || {};
  const sanitized: Record<string, any> = {};

  for (const [key, rawVal] of Object.entries(data)) {
    const propSchema = properties[key];
    const cleaned = sanitizeExtractedFieldValue(key, rawVal, propSchema);
    if (cleaned !== null && cleaned !== undefined && cleaned !== '') {
      sanitized[key] = cleaned;
    }
  }

  return sanitized;
}
