/** Comma / pipe / semicolon list from the builder Unit box. */
export function parseNumericUnits(unit?: string | null): string[] {
  if (!unit?.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of unit.split(/[,|;]/)) {
    const item = part.trim();
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function numericUnitAnswerKey(fieldKey: string): string {
  return `${fieldKey}__unit`;
}

export function pickNumericUnit(
  allowed: string[],
  raw: unknown,
): string | undefined {
  if (allowed.length === 0) return undefined;
  const picked = String(raw ?? '').trim();
  if (picked && allowed.some((u) => u.toLowerCase() === picked.toLowerCase())) {
    return allowed.find((u) => u.toLowerCase() === picked.toLowerCase()) ?? picked;
  }
  return allowed[0];
}

/**
 * A typed number answer as people write it: `1,234`, `12 345`, `19.24 `,
 * Hindi digits (`१९.२४`). Separators are dropped; anything else that is not
 * a plain finite number gives NaN.
 */
export function parseFormNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const text = raw
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[\s,_]/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return NaN;
  return Number(text);
}
