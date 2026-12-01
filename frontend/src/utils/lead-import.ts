export type LeadImportField =
  | 'name'
  | 'phone'
  | 'email'
  | 'company'
  | 'country'
  | 'city'
  | 'state'
  | 'product'
  | 'businessType'
  | 'segment'
  | 'skip';

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export interface MappedLeadRow {
  name: string;
  phone: string;
  email?: string;
  company?: string;
  country?: string;
  city?: string;
  state?: string;
  product?: string;
  businessType?: string;
  /** Inbox/mobile "Lead type" — nurture segment label. */
  segment?: string;
  extraFields?: Record<string, string>;
}

export interface ColumnMapping {
  name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  country: string | null;
  city: string | null;
  state: string | null;
  product: string | null;
  businessType: string | null;
  segment: string | null;
}

export const EMPTY_COLUMN_MAPPING: ColumnMapping = {
  name: null,
  phone: null,
  email: null,
  company: null,
  country: null,
  city: null,
  state: null,
  product: null,
  businessType: null,
  segment: null,
};

const NAME_HEADERS = [
  'name',
  'full name',
  'fullname name',
  'contact name',
  'customer name',
  'lead name',
  'contact',
  'naam',
];
const PHONE_HEADERS = [
  'phone',
  'phone number',
  'mobile',
  'mobile number',
  'whatsapp',
  'whatsapp number',
  'contact number',
  'number',
  'phonenumber',
  'tel',
  'telephone',
];
const EMAIL_HEADERS = ['email', 'email address', 'e-mail', 'mail'];
const COMPANY_HEADERS = [
  'company',
  'company name',
  'organization',
  'organisation',
  'business',
  'firm',
];
const COUNTRY_HEADERS = [
  'country',
  'country code',
  'countrycode',
  'dial code',
  'dialcode',
  'isd',
  'isd code',
];
const CITY_HEADERS = ['city', 'site city', 'town', 'location city'];
const STATE_HEADERS = ['state', 'province', 'region'];
const PRODUCT_HEADERS = [
  'product',
  'product interest',
  'product type',
  'material',
];
const LEAD_TYPE_HEADERS = [
  'lead type',
  'lead_type',
  'customer type',
  'buyer type',
  'segment',
  'nurture segment',
  'lead segment',
  'segment name',
  'buyer segment',
];
const BUSINESS_TYPE_HEADERS = [
  'business type',
  'business_type',
  'business category',
];

/** Common country labels → dial digits. */
const COUNTRY_ALIASES: Record<string, string> = {
  india: '91',
  in: '91',
  'united states': '1',
  usa: '1',
  us: '1',
  canada: '1',
  ca: '1',
  uk: '44',
  'united kingdom': '44',
  gb: '44',
  uae: '971',
  'united arab emirates': '971',
  ae: '971',
  'saudi arabia': '966',
  saudi: '966',
  sa: '966',
};

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}

function findHeader(
  headers: string[],
  candidates: string[],
  used: Set<string> = new Set(),
): string | null {
  const available = headers.filter((h) => !used.has(h));
  const normalized = available.map((h) => ({ raw: h, key: normalizeHeader(h) }));
  for (const candidate of candidates) {
    const hit = normalized.find((h) => h.key === candidate);
    if (hit) return hit.raw;
  }
  for (const candidate of candidates) {
    const hit = normalized.find(
      (h) => h.key.includes(candidate) || candidate.includes(h.key),
    );
    if (hit) return hit.raw;
  }
  return null;
}

/** Detect the most likely delimiter from the header line. */
function detectDelimiter(text: string): ',' | ';' | '\t' {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const counts = {
    ',': (firstLine.match(/,/g) || []).length,
    ';': (firstLine.match(/;/g) || []).length,
    '\t': (firstLine.match(/\t/g) || []).length,
  };
  if (counts['\t'] >= counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[',']) return ';';
  return ',';
}

/** Minimal CSV parser supporting quotes and CRLF. */
export function parseCsv(text: string): ParsedCsv {
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let current: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushField = () => {
    current.push(field);
    field = '';
  };
  const pushRow = () => {
    if (current.some((c) => c.trim())) {
      rows.push(current);
    }
    current = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\n') {
      pushField();
      pushRow();
    } else if (ch === '\r') {
      if (next !== '\n') {
        pushField();
        pushRow();
      }
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || current.length > 0) {
    pushField();
    pushRow();
  }

  if (rows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = rows[0].map((h) => h.trim());
  const dataRows = rows.slice(1).map((r) => {
    const padded = [...r];
    while (padded.length < headers.length) padded.push('');
    return padded.slice(0, headers.length).map((c) => c.trim());
  });

  return { headers, rows: dataRows };
}

export function suggestColumnMapping(headers: string[]): ColumnMapping {
  const used = new Set<string>();
  const pick = (candidates: string[]) => {
    const hit = findHeader(headers, candidates, used);
    if (hit) used.add(hit);
    return hit;
  };

  return {
    name: pick(NAME_HEADERS),
    phone: pick(PHONE_HEADERS),
    email: pick(EMAIL_HEADERS),
    country: pick(COUNTRY_HEADERS),
    city: pick(CITY_HEADERS),
    state: pick(STATE_HEADERS),
    product: pick(PRODUCT_HEADERS),
    segment: pick(LEAD_TYPE_HEADERS),
    businessType: pick(BUSINESS_TYPE_HEADERS),
    // After business type so "Business Type" is not stolen by company/"business".
    company: pick(COMPANY_HEADERS),
  };
}

/** Turn "91", "+91", "India", "IN" into dial digits. */
export function normalizeCountryCode(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 1 && digits.length <= 4) return digits;

  const alias = COUNTRY_ALIASES[trimmed.toLowerCase()];
  return alias || null;
}

/** Prefix country onto local phone when phone has no country code yet. */
export function mergeCountryIntoPhone(
  phone: string,
  country: string | undefined | null,
): string {
  const phoneDigits = phone.replace(/\D/g, '');
  const cc = normalizeCountryCode(country);
  if (!cc || !phoneDigits) return phone.trim();

  if (phone.trim().startsWith('+') || phoneDigits.startsWith(cc)) {
    return phone.trim();
  }

  // Local-looking numbers: prepend country digits
  if (phoneDigits.length <= 10) {
    return `${cc}${phoneDigits}`;
  }

  return phone.trim();
}

export function mappedHeaderSet(mapping: ColumnMapping): Set<string> {
  return new Set(
    Object.values(mapping).filter((v): v is string => !!v && v.trim().length > 0),
  );
}

export function unmappedCsvHeaders(
  headers: string[],
  mapping: ColumnMapping,
): string[] {
  const used = mappedHeaderSet(mapping);
  return headers.filter((h) => h.trim() && !used.has(h));
}

function collectExtraFields(
  headers: string[],
  row: string[],
  mapping: ColumnMapping,
): Record<string, string> | undefined {
  const extras: Record<string, string> = {};
  const used = mappedHeaderSet(mapping);
  headers.forEach((header, i) => {
    if (!header.trim() || used.has(header)) return;
    const val = row[i]?.trim();
    if (!val) return;
    extras[header] = val;
  });
  return Object.keys(extras).length > 0 ? extras : undefined;
}

export function applyColumnMapping(
  headers: string[],
  rows: string[][],
  mapping: ColumnMapping,
  options?: { includeUnmapped?: boolean },
): MappedLeadRow[] {
  const idx = (header: string | null) =>
    header ? headers.findIndex((h) => h === header) : -1;

  const nameIdx = idx(mapping.name);
  const phoneIdx = idx(mapping.phone);
  const emailIdx = idx(mapping.email);
  const companyIdx = idx(mapping.company);
  const countryIdx = idx(mapping.country);
  const cityIdx = idx(mapping.city);
  const stateIdx = idx(mapping.state);
  const productIdx = idx(mapping.product);
  const businessTypeIdx = idx(mapping.businessType);
  const segmentIdx = idx(mapping.segment);

  const optional = (i: number, row: string[]) =>
    i >= 0 && row[i]?.trim() ? row[i] : undefined;

  return rows
    .map((row) => {
      const country = countryIdx >= 0 ? row[countryIdx] || undefined : undefined;
      const rawPhone = phoneIdx >= 0 ? row[phoneIdx] || '' : '';
      const extraFields = options?.includeUnmapped
        ? collectExtraFields(headers, row, mapping)
        : undefined;
      return {
        name: nameIdx >= 0 ? row[nameIdx] || '' : '',
        phone: mergeCountryIntoPhone(rawPhone, country),
        email: emailIdx >= 0 ? row[emailIdx] || undefined : undefined,
        company: companyIdx >= 0 ? row[companyIdx] || undefined : undefined,
        country,
        city: optional(cityIdx, row),
        state: optional(stateIdx, row),
        product: optional(productIdx, row),
        businessType: optional(businessTypeIdx, row),
        segment: optional(segmentIdx, row),
        extraFields,
      };
    })
    .filter((r) => r.phone.trim() || r.name.trim());
}

function isPhoneToken(token: string): boolean {
  const digits = token.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

/**
 * Detect comma/semicolon/space-separated phone-only lists.
 * e.g. "9876543210, 9123456780, +91 9988776655"
 */
function extractBulkPhones(text: string): string[] | null {
  const letterNoise = text.replace(/[\d\s+\-().,;/\n\r]/g, '');
  if (letterNoise.length > 0) return null;

  let parts = text
    .split(/[,;/\n\r]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Space-separated phones on one line (no commas)
  if (parts.length === 1) {
    const spaceParts = parts[0].split(/\s+/).filter(Boolean);
    // Only treat as bulk if multiple tokens and each looks like a phone
    if (spaceParts.length >= 2 && spaceParts.every(isPhoneToken)) {
      parts = spaceParts;
    }
  }

  if (parts.length < 2) return null;
  if (!parts.every(isPhoneToken)) return null;
  return parts;
}

/**
 * Parse paste input:
 * - Comma-separated phones: "9876543210, 9123456780, 9988776655"
 * - One-per-line phones / "Name Phone"
 * - "Name, 9876543210"
 */
export function parsePasteList(text: string): MappedLeadRow[] {
  const bulk = extractBulkPhones(text.trim());
  if (bulk) {
    return bulk.map((phone) => ({ name: '', phone }));
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rows: MappedLeadRow[] = [];

  for (const line of lines) {
    const lineBulk = extractBulkPhones(line);
    if (lineBulk) {
      for (const phone of lineBulk) {
        rows.push({ name: '', phone });
      }
      continue;
    }

    // CSV-ish "name, phone"
    if (line.includes(',')) {
      const parts = line.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const maybePhone = parts[parts.length - 1];
        if (isPhoneToken(maybePhone)) {
          const nameParts = parts.slice(0, -1);
          // If every part is a phone, already handled by lineBulk — so this is name+phone
          if (!nameParts.every(isPhoneToken)) {
            rows.push({
              name: nameParts.join(', ').trim(),
              phone: maybePhone,
            });
            continue;
          }
        }
      }
    }

    const phoneMatch = extractPhoneFromLine(line);
    if (!phoneMatch) continue;

    const name = line
      .replace(phoneMatch.raw, ' ')
      .replace(/[,|:;\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    rows.push({
      name,
      phone: phoneMatch.raw,
    });
  }

  return rows;
}

function extractPhoneFromLine(
  line: string,
): { raw: string; digits: string } | null {
  const matches = [...line.matchAll(/(\+?\d[\d\s\-().]{7,20}\d)/g)];
  if (matches.length === 0) {
    const digitsOnly = line.replace(/\D/g, '');
    if (digitsOnly.length >= 8 && digitsOnly.length <= 15) {
      return { raw: line.trim(), digits: digitsOnly };
    }
    return null;
  }

  let best = matches[matches.length - 1];
  let bestDigits = best[1].replace(/\D/g, '');
  for (const m of matches) {
    const d = m[1].replace(/\D/g, '');
    if (d.length >= bestDigits.length && d.length >= 8 && d.length <= 15) {
      best = m;
      bestDigits = d;
    }
  }

  if (bestDigits.length < 8) return null;
  return { raw: best[1].trim(), digits: bestDigits };
}

export function downloadSampleCsv() {
  const content = [
    'Name,Phone,Country,City,State,Product,Lead Type,Business Type,Email,Company,Source,GSTIN',
    'Rahul Sharma,9876543210,91,Jaipur,Rajasthan,Alaska White,Dukandar,Alaska Granite,rahul@example.com,Sharma Exports,IndiaMart,08ABCDE1234F1Z5',
    'Priya Patel,9123456780,India,Kishangarh,Rajasthan,Italian Marble,Home buyer,Imported / Italian Marble,priya@example.com,Patel Stones,Walk-in,',
    'John Smith,5551234567,1,Dubai,,Black Galaxy,Export,Normal Granite,john@example.com,Acme Inc,Website,',
  ].join('\n');

  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lead-import-sample.csv';
  a.click();
  URL.revokeObjectURL(url);
}
