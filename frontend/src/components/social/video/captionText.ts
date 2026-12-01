/**
 * Caption text helpers (browser side): a quick check that fixed caption text still matches what
 * the avatar says, mirroring the server's 60% rule before anything is made.
 */
const words = (text: string): string[] =>
  String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Share (0..1) of the new text's words that also appear in the script, each script word used once. */
export function textMatchShare(script: string, text: string): number {
  const mine = words(text);
  if (!mine.length) return 0;
  const pool = new Map<string, number>();
  for (const w of words(script)) pool.set(w, (pool.get(w) ?? 0) + 1);
  let hit = 0;
  for (const w of mine) {
    const left = pool.get(w) ?? 0;
    if (left > 0) {
      hit += 1;
      pool.set(w, left - 1);
    }
  }
  return hit / mine.length;
}

/** The fixed text is very different from the script (fewer than 60% of its words match). */
export function textTooDifferent(script: string, text: string): boolean {
  return words(text).length > 0 && textMatchShare(script, text) < 0.6;
}
