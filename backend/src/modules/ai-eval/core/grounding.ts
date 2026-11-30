/**
 * Price sources for the grader (P6): the lines a reply path really had in front of it. A price that
 * matches one of them is supported, like a price in the chat (grader prompt "PRICE SOURCES").
 */
const PRICE_LINE = /₹|\brs\.?\s?\d|\d+\s*(?:\/|per)\s*sq/i;

/**
 * Lines of the business's own texts (briefing, handbook, facts) that carry a price. A long line is
 * cut at "; " / sentence ends into rows (g2): cutting it at 220 characters dropped the end of a
 * freight table, so a listed city's rate looked invented.
 */
export function businessPriceLines(texts: string[]): string[] {
  return texts
    .flatMap((t) => String(t || '').split('\n'))
    .map((l) => l.trim())
    .filter((l) => l && PRICE_LINE.test(l))
    .flatMap((l) => (l.length > 220 ? splitLongLine(l) : [l]))
    .filter((l) => PRICE_LINE.test(l))
    .map((l) => (l.length > 220 ? `${l.slice(0, 219)}…` : l))
    .map(expandShortAmounts);
}

/** A long line as rows: "Vehicle freight by city: Jaipur ₹4k / …; Delhi ₹10k / …" → one per row. */
function splitLongLine(line: string): string[] {
  const head = line.match(/^[^:]{3,80}:\s/)?.[0] ?? '';
  return line
    .split(/;\s+|(?<=[.!?])\s+(?=[A-Z])/)
    .map((p, i) => (i > 0 && head && !p.includes(':') ? `${head}${p}` : p).trim())
    .filter(Boolean);
}

const TIMING_LINE =
  /\b(days?|din|weeks?|hafte)\b|दिन/i;
const TIMING_WORD = /\b(dispatch\w*|deliver\w*|transit|reach\w*|ship\w*)\b|डिलीवरी|पहुंच/i;

/** g2: the business's own timing lines (delivery / dispatch / transit with days), for the grader. */
export function businessTimingLines(texts: string[]): string[] {
  return texts
    .flatMap((t) => String(t || '').split('\n'))
    .map((l) => l.replace(/^[-*]\s*/, '').trim())
    .filter((l) => l && TIMING_LINE.test(l) && TIMING_WORD.test(l))
    .map((l) => (l.length > 400 ? `${l.slice(0, 399)}…` : l))
    .slice(0, 10);
}

/** "₹36k" / "1.3L" → also the full figure ("₹36k (= 36,000)"), so a reply's "₹36,000" matches. */
export function expandShortAmounts(line: string): string {
  const full: string[] = [];
  for (const m of line.matchAll(/(\d+(?:\.\d+)?)\s*([kKL])\b/g)) {
    const n = Number(m[1]) * (m[2] === 'L' ? 100_000 : 1_000);
    if (Number.isFinite(n))
      full.push(`${m[0]} = ${Math.round(n).toLocaleString('en-IN')}`);
  }
  return full.length ? `${line} (${full.join('; ')})` : line;
}

/** Catalogue rows as grader lines. */
export function cataloguePriceLines(
  products: Array<{
    name?: string | null;
    basePrice?: string | number | null;
    unit?: string | null;
  }>,
  label = 'catalogue search this turn',
): string[] {
  return products
    .filter((p) => p && p.name && p.basePrice != null && p.basePrice !== '')
    .map(
      (p) =>
        `${String(p.name)}: ₹${String(p.basePrice)}${p.unit ? ` per ${String(p.unit)}` : ''} (${label})`,
    );
}

export const MAX_GROUNDING_LINES = 80;
