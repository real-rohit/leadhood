import type {
  EmailCheckStatus,
  ProspectFilters,
} from '../../core/database/schema/prospecting.js';

/** Most people one list may take (one paid enrichment each). */
export const MAX_PEOPLE_MAX = 1000;
export const MAX_PEOPLE_MIN = 1;
/** Apollo's search page size limit. */
export const SEARCH_PAGE_MAX = 100;
/** Apollo bulk enrichment takes up to 10 people per call. */
export const ENRICH_BATCH = 10;
/** Emails checked per job. */
export const VERIFY_BATCH = 20;
/** A saved check is reused for this long. */
export const VERIFY_CACHE_DAYS = 90;
export const PREVIEW_SAMPLE = 10;
export const VERIFIERS = ['none', 'zerobounce', 'hunter'] as const;
export type Verifier = (typeof VERIFIERS)[number];

/** Apollo's seniority values. */
export const SENIORITIES = [
  'owner',
  'founder',
  'c_suite',
  'partner',
  'vp',
  'head',
  'director',
  'manager',
  'senior',
  'entry',
] as const;

/** Apollo's company size ranges ("min,max"). */
export const EMPLOYEE_RANGES = [
  '1,10',
  '11,20',
  '21,50',
  '51,100',
  '101,200',
  '201,500',
  '501,1000',
  '1001,5000',
  '5001,10000',
  '10001,1000000',
] as const;

const LIST_MAX = 20;
const ITEM_MAX = 120;

const textOf = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

function cleanList(v: unknown, allowed?: readonly string[]): string[] | undefined {
  const raw = Array.isArray(v)
    ? v
    : typeof v === 'string'
      ? v.split(/[\n,;]+/)
      : [];
  const out: string[] = [];
  for (const item of raw) {
    const s = textOf(item).trim().slice(0, ITEM_MAX);
    if (!s) continue;
    if (allowed && !allowed.includes(s)) continue;
    if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= LIST_MAX) break;
  }
  return out.length ? out : undefined;
}

/** A clean domain ("https://www.Acme.com/x" → "acme.com"), or null. */
export function cleanDomain(v: unknown): string | null {
  let s = textOf(v).trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) && s.length <= 200 ? s : null;
}

/**
 * The filters a person or an AI gave, kept to what the provider understands. Comma or new-line
 * separated text works for every list field. Ranges and seniorities outside Apollo's values are dropped.
 */
export function cleanFilters(raw: unknown): ProspectFilters {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: ProspectFilters = {};
  const set = <K extends keyof ProspectFilters>(k: K, v: ProspectFilters[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('titles', cleanList(r.titles));
  set('seniorities', cleanList(r.seniorities, SENIORITIES));
  set('locations', cleanList(r.locations));
  set('companyLocations', cleanList(r.companyLocations));
  set('industries', cleanList(r.industries));
  set('employeeRanges', cleanList(r.employeeRanges, EMPLOYEE_RANGES));
  const domains = cleanList(r.companyDomains)
    ?.map((d) => cleanDomain(d))
    .filter((d): d is string => !!d);
  set('companyDomains', domains?.length ? domains : undefined);
  const kw = textOf(r.keywords).trim().slice(0, 300);
  if (kw) out.keywords = kw;
  return out;
}

/** A search needs at least one filter, so nobody pages through the whole provider by mistake. */
export function hasAnyFilter(f: ProspectFilters): boolean {
  return Object.values(f).some((v) => (Array.isArray(v) ? v.length > 0 : !!v));
}

/** Query string for Apollo's People API Search (POST /api/v1/mixed_people/api_search). */
export function apolloSearchQuery(f: ProspectFilters, page: number, perPage: number): string {
  const q = new URLSearchParams();
  const many = (key: string, vals?: string[]) => vals?.forEach((v) => q.append(`${key}[]`, v));
  many('person_titles', f.titles);
  if (f.titles?.length) q.set('include_similar_titles', 'true');
  many('person_seniorities', f.seniorities);
  many('person_locations', f.locations);
  many('organization_locations', f.companyLocations);
  many('organization_industries', f.industries);
  many('organization_num_employees_ranges', f.employeeRanges);
  many('q_organization_domains_list', f.companyDomains);
  if (f.keywords) q.set('q_keywords', f.keywords);
  q.set('page', String(Math.max(1, Math.floor(page))));
  q.set('per_page', String(Math.min(SEARCH_PAGE_MAX, Math.max(1, Math.floor(perPage)))));
  return q.toString();
}

/** One person from a search page (no email, last name hidden by the provider). */
export interface SearchPerson {
  ref: string;
  name: string;
  title: string | null;
  company: string | null;
  hasEmail: boolean;
}

export function searchPersonFromApollo(raw: unknown): SearchPerson | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, any>;
  const ref = textOf(p.id).trim();
  if (!ref || ref.length > 64) return null;
  const name = [textOf(p.first_name).trim(), textOf(p.last_name_obfuscated ?? p.last_name).trim()]
    .filter(Boolean)
    .join(' ')
    .slice(0, 200);
  if (!name) return null;
  return {
    ref,
    name,
    title: textOf(p.title).trim().slice(0, 300) || null,
    company: textOf(p.organization?.name).trim().slice(0, 300) || null,
    hasEmail: p.has_email === true || p.has_email === 'Yes',
  };
}

/** What enrichment gives back for one person. */
export interface EnrichedPerson {
  ref: string;
  name: string | null;
  title: string | null;
  company: string | null;
  companyDomain: string | null;
  city: string | null;
  country: string | null;
  profileUrl: string | null;
  email: string | null;
  /** The provider's own view of the email, mapped. */
  providerStatus: EmailCheckStatus;
}

const EMAIL_RE = /^[^\s@<>()",;:]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function cleanEmail(v: unknown): string | null {
  const s = textOf(v).trim().toLowerCase();
  return s.length <= 320 && EMAIL_RE.test(s) ? s : null;
}

/** Only https://www.linkedin.com/in/<slug>/ links are kept. */
export function cleanLinkedinUrl(v: unknown): string | null {
  const m = /linkedin\.com\/in\/([^/?#\s]+)/i.exec(textOf(v));
  return m ? `https://www.linkedin.com/in/${m[1].toLowerCase()}/` : null;
}

/**
 * Apollo's email_status → ours. "verified" is the only status Apollo stands behind; guessed /
 * extrapolated ones stay "unknown" until a verifier checks them.
 */
export function mapApolloEmailStatus(v: unknown): EmailCheckStatus {
  const s = textOf(v).trim().toLowerCase();
  if (s === 'verified') return 'valid';
  if (s === 'unavailable' || s === 'bounced' || s === 'invalid') return 'invalid';
  return 'unknown';
}

export function enrichedFromApollo(raw: unknown): EnrichedPerson | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, any>;
  const ref = textOf(p.id).trim();
  if (!ref) return null;
  const org = (p.organization && typeof p.organization === 'object' ? p.organization : {}) as Record<string, any>;
  const email = cleanEmail(p.email);
  const name =
    textOf(p.name).trim() ||
    [textOf(p.first_name).trim(), textOf(p.last_name).trim()].filter(Boolean).join(' ');
  return {
    ref,
    name: name.slice(0, 200) || null,
    title: textOf(p.title).trim().slice(0, 300) || null,
    company: textOf(org.name).trim().slice(0, 300) || null,
    companyDomain: cleanDomain(org.primary_domain ?? org.website_url),
    city: textOf(p.city).trim().slice(0, 120) || null,
    country: textOf(p.country).trim().slice(0, 80) || null,
    profileUrl: cleanLinkedinUrl(p.linkedin_url),
    email,
    providerStatus: email ? mapApolloEmailStatus(p.email_status) : 'invalid',
  };
}

/** ZeroBounce v2 status → ours. catch-all = risky; spamtrap / abuse / do_not_mail = invalid. */
export function mapZeroBounceStatus(v: unknown): EmailCheckStatus {
  const s = textOf(v).trim().toLowerCase();
  if (s === 'valid') return 'valid';
  if (s === 'catch-all') return 'risky';
  if (s === 'unknown') return 'unknown';
  return 'invalid';
}

/** Hunter's status (+ result for webmail addresses) → our email status. */
export function mapHunterStatus(status: unknown, result?: unknown): EmailCheckStatus {
  const s = textOf(status).trim().toLowerCase();
  if (s === 'valid') return 'valid';
  if (s === 'accept_all') return 'risky';
  if (s === 'webmail') {
    const r = textOf(result).trim().toLowerCase();
    return r === 'deliverable' ? 'valid' : r === 'undeliverable' ? 'invalid' : 'risky';
  }
  if (s === 'unknown') return 'unknown';
  return 'invalid';
}

/** May this address be used (exported, mailed later)? */
export function isUsable(status: EmailCheckStatus | null | undefined, allowRisky: boolean): boolean {
  return status === 'valid' || (allowRisky && status === 'risky');
}

/** "sk_live_abc123" → "…c123"; null when no key is saved. */
export function keyHint(key: string | null | undefined): string | null {
  const k = (key ?? '').trim();
  return k ? `…${k.slice(-4)}` : null;
}

/** Credits the provider may charge for a list: one enrichment per person, one check per email. */
export function costEstimate(people: number, verifier: Verifier) {
  const n = Math.max(0, Math.floor(people));
  return { enrichments: n, emailChecks: verifier === 'none' ? 0 : n };
}

const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : String(v);
  // A cell starting with = + - @ would run as a formula in a spreadsheet.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

/** LinkedIn saves: at most this many people a save, and a day per person. */
export const LINKEDIN_SAVE_MAX = 25;
export const LINKEDIN_DAILY_MAX = 150;

export interface LinkedinPerson {
  /** li:<profile slug>, one row per profile in a list. */
  ref: string;
  name: string;
  title: string | null;
  company: string | null;
  city: string | null;
  profileUrl: string;
}

/** "Head of Purchase at Shree Builders | Marble" → "Shree Builders". */
export function companyFromHeadline(headline: string | null): string | null {
  if (!headline) return null;
  const m = /\s(?:at|@)\s+(.+)$/i.exec(headline);
  if (!m) return null;
  const company = m[1].split(/\s[|•·–-]\s/)[0].trim();
  return company ? company.slice(0, 300) : null;
}

/**
 * One person read from a LinkedIn search result (what the person saw on screen). Needs a name and
 * a /in/ profile link; a name that is only "LinkedIn Member" (out of network, hidden) is skipped.
 */
export function cleanLinkedinPerson(raw: unknown): LinkedinPerson | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const profileUrl = cleanLinkedinUrl(r.profileUrl ?? r.url);
  if (!profileUrl) return null;
  const slug = /\/in\/([^/]+)\//.exec(profileUrl)?.[1] ?? '';
  const name = textOf(r.name).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!name || /^linkedin member$/i.test(name) || !slug) return null;
  const title = textOf(r.title ?? r.headline).replace(/\s+/g, ' ').trim().slice(0, 300) || null;
  const company = textOf(r.company).replace(/\s+/g, ' ').trim().slice(0, 300) || companyFromHeadline(title);
  return {
    ref: `li:${slug}`.slice(0, 64),
    name,
    title,
    company,
    city: textOf(r.city ?? r.location).replace(/\s+/g, ' ').trim().slice(0, 120) || null,
    profileUrl,
  };
}
