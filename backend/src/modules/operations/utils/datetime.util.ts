/** Valid date-and-time only. Date-only strings are rejected so text fallback stays separate. */
export function parseDateTimeIso(raw: unknown): string | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (!text.includes('T') && !text.includes(':')) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}
