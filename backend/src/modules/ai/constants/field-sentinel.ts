/** Stored when the customer explicitly refuses or cannot provide a field. */
export const FIELD_DECLINED = '__DECLINED__';

/** Stored when a field does not apply to this customer (wrong segment, plan type, etc.). */
export const FIELD_NOT_RELEVANT = '__NOT_RELEVANT__';

const UNDECIDED_VALUES = new Set([
  'undecided',
  'UNDECIDED',
  'Undecided',
  '__UNDECIDED__',
]);

export function isUndecidedValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return UNDECIDED_VALUES.has(value) || value.toLowerCase() === 'undecided';
}

export function isFieldSentinel(value: unknown): boolean {
  return value === FIELD_DECLINED || value === FIELD_NOT_RELEVANT;
}

export function isExtractedFieldSatisfied(
  value: unknown,
  options?: { isRoutingField?: boolean },
): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (value === 'UNKNOWN' || value === 'unknown') return false;
  if (value === 'NOT_ASKED' || value === 'not_asked') return false;
  if (Array.isArray(value) && value.length === 0) return false;
  if (isUndecidedValue(value)) return false;
  if (options?.isRoutingField && isUndecidedValue(value)) return false;
  if (isFieldSentinel(value)) return true;
  return true;
}
