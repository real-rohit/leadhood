/**
 * Supplier capture (Leadhood Capture browser extension → MCP import_vendors / POST /vendors/capture):
 * pure helpers to turn what a B2B directory page shows into a clean vendor record.
 */

/** Dialling codes for the countries that list on stone / B2B directories. Name → code. */
const COUNTRY_DIAL: Record<string, string> = {
  india: '91',
  turkey: '90',
  turkiye: '90',
  china: '86',
  iran: '98',
  italy: '39',
  greece: '30',
  spain: '34',
  portugal: '351',
  egypt: '20',
  morocco: '212',
  tunisia: '216',
  'viet nam': '84',
  vietnam: '84',
  brazil: '55',
  pakistan: '92',
  'united arab emirates': '971',
  uae: '971',
  'saudi arabia': '966',
  oman: '968',
  afghanistan: '93',
  namibia: '264',
  'south africa': '27',
  'united states': '1',
  usa: '1',
  'united kingdom': '44',
  france: '33',
  germany: '49',
  mexico: '52',
  indonesia: '62',
  bangladesh: '880',
  nepal: '977',
  'sri lanka': '94',
};

export function dialCodeForCountry(
  country: string | null | undefined,
): string | null {
  const k = String(country ?? '')
    .trim()
    .toLowerCase();
  return COUNTRY_DIAL[k] ?? null;
}

/**
 * A directory phone ("0030-2510 611 679", "90-2524000045", "+91-9116354235", "0086-180…") as
 * "+<country code><number>", or null when it is not a usable number. A number written without its
 * country code gets the listed country's code; a national trunk 0 is dropped.
 */
export function normalizeCapturedPhone(
  raw: string | null | undefined,
  country?: string | null,
): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let digits = s.replace(/\D/g, '');
  if (!digits) return null;
  const plus = s.startsWith('+');
  if (!plus && digits.startsWith('00')) digits = digits.slice(2);
  const dial = dialCodeForCountry(country);
  if (!plus && dial) {
    // National format: "0 532 …", or a bare number of up to 10 digits (an Indian mobile can itself
    // start with 91). Every listed code plus its national number is longer than 10 digits.
    if (digits.startsWith('0')) digits = dial + digits.slice(1);
    else if (digits.length <= 10) digits = dial + digits;
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export interface CapturedOffering {
  name: string;
  /** Price text as the site shows it: "$250 - $350 / Tons", "€340 / Tons". */
  price?: string | null;
  minOrder?: string | null;
  grade?: string | null;
  sizes?: string | null;
  url?: string | null;
}

/** Offering notes: the full price text (a range is not one number), minimum order and the page link. */
export function capturedOfferingNotes(
  o: CapturedOffering,
  site: string,
): string | null {
  const parts = [
    o.price ? `Listed price: ${o.price}` : null,
    o.minOrder ? `Min order: ${o.minOrder}` : null,
    o.url ? `${site}: ${o.url}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** Vendor profile notes block for one capture. */
export function capturedProfileNotes(v: {
  site: string;
  title?: string | null;
  address?: string | null;
  established?: string | null;
  mainProducts?: string | null;
  profileUrl?: string | null;
}): string {
  return [
    `Captured from ${v.site}.`,
    v.title ? `Contact title: ${v.title}.` : null,
    v.address ? `Address: ${v.address}.` : null,
    v.established ? `Established: ${v.established}.` : null,
    v.mainProducts ? `Main products: ${v.mainProducts}.` : null,
    v.profileUrl ? `Profile: ${v.profileUrl}` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The person's own tags for a captured lead: trimmed, no duplicates, max 10. */
export function captureTags(extra?: string[] | null): string[] {
  const out: string[] = [];
  for (const t of Array.isArray(extra) ? extra : []) {
    const s = String(t ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out.slice(0, 10);
}
