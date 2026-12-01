/**
 * Text of an unknown answer or argument without "[object Object]": scalars as
 * themselves, lists joined with ", ", `{value}` / `{label}` objects by that text,
 * other objects as JSON, null / undefined as ''.
 */
export function textOf(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (Array.isArray(v)) return v.map(textOf).join(', ');
  if (typeof v === 'object') {
    const rec = v as { value?: unknown; label?: unknown };
    if (typeof rec.value === 'string' || typeof rec.value === 'number') return String(rec.value);
    if (typeof rec.label === 'string') return rec.label;
    try {
      return JSON.stringify(v);
    } catch {
      return '';
    }
  }
  return '';
}
