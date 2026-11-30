/**
 * Description text for a product synced from the external stock (EasyStone) feed.
 *
 * The feed sometimes sends missing sizes as the literal string "nullxnull" (or "null",
 * "0x0"), which went straight into the product card a customer sees ("Dimension: nullxnull").
 * A field with no real value now gets no line at all instead of junk or "N/A".
 */

export interface ExternalStockHit {
  color?: unknown;
  slab_dimension?: unknown;
  slab_thickness?: unknown;
  total_slabs?: unknown;
  price?: unknown;
  show_price?: unknown;
}

/** A field value worth showing: not empty, not "null"/"undefined"/"N/A", not "nullxnull" / "0x0". */
export function cleanExternalField(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  const parts = text
    .split(/\s*[x×*]\s*/i)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const junk = (p: string) =>
    p === 'null' || p === 'undefined' || p === 'n/a' || p === 'na' || p === 'nan' || /^0+(\.0+)?$/.test(p);
  if (!parts.length || parts.every(junk)) return null;
  // "120xnull" — half a size is still a broken size.
  if (parts.length > 1 && parts.some(junk)) return null;
  return text;
}

export function externalProductDescription(hit: ExternalStockHit): string {
  const lines: string[] = [];
  const color = cleanExternalField(hit.color);
  const dimension = cleanExternalField(hit.slab_dimension);
  const thickness = cleanExternalField(hit.slab_thickness);
  const slabs = cleanExternalField(hit.total_slabs);
  if (color) lines.push(`Color: ${color}`);
  if (dimension) lines.push(`Dimension: ${dimension}`);
  if (thickness) lines.push(`Thickness: ${thickness}`);
  if (slabs) lines.push(`Total Slabs: ${slabs}`);
  // Kept as before: search/export-price code reads this line to mean "no number".
  if (!hit.price || hit.show_price === false) lines.push('Price: Price on Request');
  return lines.join('\n');
}
