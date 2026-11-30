/**
 * Parses a single-range HTTP `Range` header (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`).
 *
 * With `size` the result is clamped to the file and always has an `end`. Without it (the bucket
 * resolves the range) only `start-end` and `start-` are accepted, and `end` may be missing.
 * Returns null for anything else: multi-range, other units, or a range outside the file.
 */
export function parseByteRange(
  header: string | undefined | null,
  size: number,
): { start: number; end: number } | null;
export function parseByteRange(
  header: string | undefined | null,
): { start: number; end?: number } | null;
export function parseByteRange(
  header: string | undefined | null,
  size?: number,
): { start: number; end?: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  if (size === undefined) {
    if (!rawStart) return null;
    const start = Number(rawStart);
    if (!Number.isSafeInteger(start)) return null;
    if (!rawEnd) return { start };
    const end = Number(rawEnd);
    if (!Number.isSafeInteger(end) || end < start) return null;
    return { start, end };
  }

  if (!Number.isFinite(size) || size <= 0) return null;
  if (!rawStart) {
    // Suffix form: the last N bytes.
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start >= size) return null;
  const end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
  if (!Number.isSafeInteger(end) || end < start) return null;
  return { start, end };
}
