/**
 * F4: product lengths (thickness and the like) with a unit, per business.
 *
 * Catalogues store thickness as "18 mm", "2 cm", "3/4 inch", "17-18mm" or a bare "18" / "2". A bare
 * number means whatever the business writes by habit, so the business says it once
 * (`organizations.settings.productFields.units.thickness`): the default unit, and optionally "a bare
 * number below N is in <unit>" (a catalogue that writes "18" for 18 mm and "2" for 2 cm). With no
 * setting a bare number stays as stored: nothing is guessed. Pure, no Nest, no DB.
 */

export const LENGTH_UNITS = ['mm', 'cm', 'in'] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];

export interface LengthUnitRule {
  /** Unit of a bare number ("18"); null = not set (a bare number keeps no unit). */
  defaultUnit: LengthUnit | null;
  /** A bare number below this is in `smallUnit` instead ("2" = 2 cm when below 5). null = no such rule. */
  smallBelow: number | null;
  smallUnit: LengthUnit | null;
}

export interface ProductUnitSettings {
  thickness: LengthUnitRule;
}

export const EMPTY_LENGTH_RULE: LengthUnitRule = {
  defaultUnit: null,
  smallBelow: null,
  smallUnit: null,
};

export const EMPTY_UNIT_SETTINGS: ProductUnitSettings = {
  thickness: EMPTY_LENGTH_RULE,
};

const MM_PER: Record<LengthUnit, number> = { mm: 1, cm: 10, in: 25.4 };

const isUnit = (u: unknown): u is LengthUnit =>
  typeof u === 'string' && (LENGTH_UNITS as readonly string[]).includes(u);

/** Settings as stored → a clean rule (bad values dropped, never thrown). */
export function resolveLengthUnitRule(raw: unknown): LengthUnitRule {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const defaultUnit = isUnit(r.defaultUnit) ? r.defaultUnit : null;
  const below = Number(r.smallBelow);
  const smallUnit = isUnit(r.smallUnit) ? r.smallUnit : null;
  const smallBelow =
    smallUnit && Number.isFinite(below) && below > 0 && below <= 1000 ? below : null;
  return { defaultUnit, smallBelow, smallUnit: smallBelow ? smallUnit : null };
}

export function resolveUnitSettings(raw: unknown): ProductUnitSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { thickness: resolveLengthUnitRule(r.thickness) };
}

/** Unit words in English, Hindi and Hinglish → unit. */
export function unitOfWord(word: string): LengthUnit | null {
  const w = word.trim().toLowerCase().replace(/\.$/, '');
  if (/^(mm|millimet(?:er|re)s?|मिमी|मि\.?मी|एमएम)$/.test(w)) return 'mm';
  if (/^(cm|centimet(?:er|re)s?|सेमी|से\.?मी|सेंटीमीटर|सीएम)$/.test(w)) return 'cm';
  if (/^(in|inch|inches|inchs|"|″|इंच)$/.test(w)) return 'in';
  return null;
}

const NUM = String.raw`\d+\s+\d+\s*\/\s*\d+|\d+(?:\.\d+)?(?:\s*\/\s*\d+)?`;
const UNIT = String.raw`mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|inch(?:es|s)?|"|″|मिमी|सेमी|सेंटीमीटर|इंच|एमएम|सीएम`;

/** "3/4" → 0.75, "1 1/2" → 1.5, "18" → 18. */
export function parseNumberWord(raw: string): number | null {
  const s = raw.trim();
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixed) {
    const d = Number(mixed[3]);
    return d ? Number(mixed[1]) + Number(mixed[2]) / d : null;
  }
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+)$/.exec(s);
  if (frac) {
    const d = Number(frac[2]);
    return d ? Number(frac[1]) / d : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface ParsedLength {
  /** The number as written (the larger end of a range "17-18"). */
  value: number;
  /** Unit written, or the one the business rule gave; null = no unit known. */
  unit: LengthUnit | null;
  /** true when the unit came from the business rule, not from the text. */
  fromRule: boolean;
  /** Millimetres, or null when the unit is unknown. */
  mm: number | null;
}

/** The unit a bare number has under the business rule (null = no rule says). */
export function unitForBareNumber(value: number, rule: LengthUnitRule): LengthUnit | null {
  if (rule.smallBelow !== null && rule.smallUnit && value < rule.smallBelow) return rule.smallUnit;
  return rule.defaultUnit;
}

/**
 * One length as written: "18 mm", "2cm", "3/4 inch", "17-18mm" (the larger), "18" (bare). A bare
 * number takes its unit from `rule`; with no rule it has none (never a guess).
 */
export function parseLength(
  raw: unknown,
  rule: LengthUnitRule = EMPTY_LENGTH_RULE,
): ParsedLength | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const s = String(raw).trim();
  if (!s) return null;
  const re = new RegExp(String.raw`(${NUM})(?:\s*(?:-|–|to)\s*(${NUM}))?\s*(${UNIT})?`, 'i');
  const m = re.exec(s);
  if (!m) return null;
  const a = parseNumberWord(m[1]);
  const b = m[2] ? parseNumberWord(m[2]) : null;
  const value = Math.max(a ?? NaN, b ?? -Infinity);
  if (!Number.isFinite(value) || value <= 0) return null;
  const written = m[3] ? unitOfWord(m[3]) : null;
  const unit = written ?? unitForBareNumber(value, rule);
  return {
    value,
    unit,
    fromRule: !written && !!unit,
    mm: unit ? Math.round(value * MM_PER[unit] * 10) / 10 : null,
  };
}

/** Millimetres for a stored value under the business rule; null = unknown. */
export function lengthMm(raw: unknown, rule: LengthUnitRule = EMPTY_LENGTH_RULE): number | null {
  return parseLength(raw, rule)?.mm ?? null;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);
const UNIT_LABEL: Record<LengthUnit, string> = { mm: 'mm', cm: 'cm', in: 'inch' };

/**
 * What the AI sees: "2 cm (20 mm)", "18 mm", "3/4 inch (19 mm)". A bare number with no rule stays
 * as stored with "(unit not stated)", so the AI says it as stored and does not hand over for it.
 */
export function displayLength(raw: unknown, rule: LengthUnitRule = EMPTY_LENGTH_RULE): string | null {
  const p = parseLength(raw, rule);
  if (!p) return null;
  const asWritten = String(raw).trim();
  if (!p.unit || p.mm === null) return `${asWritten} (unit not stated)`;
  const main = p.fromRule ? `${fmt(p.value)} ${UNIT_LABEL[p.unit]}` : asWritten;
  return p.unit === 'mm' ? main : `${main} (${fmt(p.mm)} mm)`;
}

/** Same length? Within half a millimetre, or 1 mm for inch values (3/4 inch = 19.05 mm ≈ 19 / 20 mm). */
export function sameLength(aMm: number, bMm: number, unit?: LengthUnit | null): boolean {
  const tol = unit === 'in' ? 1.3 : 0.5;
  return Math.abs(aMm - bMm) <= tol;
}

/** Thickness lines in a product text: "Thickness: 2", "thickness - 18mm", "मोटाई: 2 cm". */
const THICKNESS_LINE = new RegExp(
  String.raw`(thickness|thick|मोटाई)(\s*[:=–-]\s*|\s+)((?:${NUM})(?:\s*(?:-|–|to)\s*(?:${NUM}))?(?:\s*(?:${UNIT}))?)(?![\d/])`,
  'gi',
);

/** Rewrite the thickness values of a product text with their unit ("Thickness: 2" → "Thickness: 2 cm (20 mm)"). */
export function normaliseThicknessInText(
  text: string,
  rule: LengthUnitRule = EMPTY_LENGTH_RULE,
): string {
  if (!text) return text;
  return text.replace(THICKNESS_LINE, (whole, word: string, sep: string, value: string) => {
    const shown = displayLength(value, rule);
    return shown ? `${word}${sep}${shown}` : whole;
  });
}

const LENGTH_IN_TEXT = new RegExp(
  String.raw`(?<![\d./])(${NUM})(?:\s*(?:-|–|to)\s*(${NUM}))?\s*(${UNIT})(?![\p{L}])`,
  'giu',
);

/** Every length with a written unit in a text, in mm. */
export function lengthsInText(text: string): Array<{ mm: number; unit: LengthUnit }> {
  const out: Array<{ mm: number; unit: LengthUnit }> = [];
  for (const m of String(text || '').matchAll(LENGTH_IN_TEXT)) {
    const unit = unitOfWord(m[3]);
    if (!unit) continue;
    for (const part of [m[1], m[2]]) {
      const n = part ? parseNumberWord(part) : null;
      if (n && n > 0) out.push({ mm: n * MM_PER[unit], unit });
    }
  }
  return out;
}

/** Does `text` state the length `value` `unit` (in any unit: "20 mm" matches "2 cm", "3/4 inch" ≈ "19 mm")? */
export function lengthInText(value: number, unitWord: string, text: string): boolean {
  const unit = unitOfWord(unitWord);
  if (!unit) return false;
  const mm = value * MM_PER[unit];
  return lengthsInText(text).some((l) => sameLength(mm, l.mm, unit === 'in' || l.unit === 'in' ? 'in' : null));
}
