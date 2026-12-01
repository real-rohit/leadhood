/**
 * Merge fields in subjects and blocks: `{{first_name}}`, with a fallback `{{first_name|there}}`.
 * Unknown fields render their fallback (or nothing), never the raw braces. Pure.
 */

/** Fields every recipient has (CSV columns add more). Shown in the editor's "Insert field" menu. */
export const MERGE_FIELDS = [
  'first_name',
  'name',
  'email',
  'phone',
  'company',
  'business_name',
  'unsubscribe_url',
] as const;

const FIELD_RE = /\{\{\s*([a-z0-9_]+)\s*(?:\|([^}]*))?\}\}/gi;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Fill `{{field}}`; `html` escapes the values (the text around them is the caller's). */
export function fillMergeFields(
  text: string,
  data: Record<string, string | null | undefined>,
  opts: { html?: boolean } = {},
): string {
  return (text || '').replace(FIELD_RE, (_m, key: string, fallback?: string) => {
    const raw = data[key.toLowerCase()];
    const value = raw && String(raw).trim() ? String(raw).trim() : (fallback || '').trim();
    return opts.html ? escapeHtml(value) : value;
  });
}

/** Field names a text uses (lower-case, unique). */
export function usedMergeFields(text: string): string[] {
  return [...new Set([...(text || '').matchAll(FIELD_RE)].map((m) => m[1].toLowerCase()))];
}

export function firstNameOf(name: string | null | undefined): string {
  const clean = (name || '').trim();
  if (!clean || /^\+?\d[\d\s-]*$/.test(clean)) return '';
  return clean.split(/\s+/)[0];
}

/** Merge data for one person. CSV `fields` keys are lower-cased and snake_cased. */
export function mergeDataFor(input: {
  name?: string | null;
  email: string;
  phone?: string | null;
  company?: string | null;
  businessName?: string | null;
  fields?: Record<string, string> | null;
}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.fields || {})) {
    const key = k.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (key && typeof v === 'string') out[key] = v;
  }
  out.name = (input.name || '').trim();
  out.first_name = firstNameOf(input.name);
  out.email = input.email;
  out.phone = (input.phone || '').trim();
  out.company = (input.company || '').trim();
  out.business_name = (input.businessName || '').trim();
  return out;
}

/** Sample data for previews and test sends. */
export function sampleMergeData(businessName: string, email = 'you@example.com'): Record<string, string> {
  return mergeDataFor({ name: 'Asha Sharma', email, phone: '+91 98765 43210', company: 'Sharma Builders', businessName });
}
