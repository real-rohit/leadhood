/**
 * Which chain items (start-form entries) a work-form slip points at.
 *
 * A slip names its item either by the start-form submission id (lookup fields store
 * the uuid, sometimes inside an object or a repeat row) or by the item's plain
 * number typed as text. Industry-neutral: nothing here knows what an "item" is.
 */

const SUBJECT_REF_UUID =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Shape of a plain item number picked up from ANY text answer of a slip (when the
 * caller does not know which field holds it): digits, a slash, then a code —
 * "7/2343", "12/AB-3". Kept narrow on purpose so free text (remarks, quantities)
 * is never mistaken for an item number. Callers that know the item's field
 * (extractSubjectRefs) read that field's value directly instead.
 */
export const DEFAULT_SUBJECT_NUMBER_PATTERN = /^\d+\/[A-Za-z0-9.-]+$/;

export interface CollectSubjectRefsOptions {
  /** Plain-text item numbers to keep; null = keep only submission ids. */
  numberPattern?: RegExp | null;
}

/** Submission ids and plain item-number strings stored anywhere on a work-form slip. */
export function collectSubjectRefs(
  value: unknown,
  into: Set<string>,
  depth = 0,
  options: CollectSubjectRefsOptions = {},
) {
  if (depth > 6 || value == null) return;
  const numberPattern =
    options.numberPattern === undefined
      ? DEFAULT_SUBJECT_NUMBER_PATTERN
      : options.numberPattern;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return;
    if (SUBJECT_REF_UUID.test(text)) {
      for (const hit of text.match(new RegExp(SUBJECT_REF_UUID, 'gi')) ?? []) {
        into.add(hit.toLowerCase());
      }
      return;
    }
    if (numberPattern && numberPattern.test(text)) into.add(text.toLowerCase());
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return;
  if (Array.isArray(value)) {
    for (const item of value) collectSubjectRefs(item, into, depth + 1, options);
    return;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectSubjectRefs(item, into, depth + 1, options);
    }
  }
}
