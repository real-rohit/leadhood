/**
 * Free email finding for people saved from LinkedIn (Prospecting step 2): the company's website,
 * the addresses it publishes, and a guess from the person's name. Pure: the fetching and the DNS
 * check live in email-finder.client.ts. Nothing here is a checked address.
 */
import { cleanDomain, cleanEmail } from './prospecting.util.js';

/** Words that say what kind of company it is, not which one. */
const LEGAL_WORDS = new Set([
  'pvt', 'private', 'ltd', 'limited', 'llp', 'inc', 'co', 'company', 'corp', 'corporation',
  'the', 'and', 'india', 'group', 'enterprises', 'enterprise', 'industries', 'international',
]);

export function companyTokens(company: string | null | undefined): string[] {
  return String(company || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !LEGAL_WORDS.has(w));
}

/** Websites to try for a company with no known site, most likely first (at most 6). */
export function domainCandidates(company: string | null | undefined): string[] {
  const words = companyTokens(company);
  if (!words.length) return [];
  const joined = words.join('');
  const dashed = words.join('-');
  const short = words.slice(0, 2).join('');
  const bases = [...new Set([joined, short, dashed])].filter((b) => b.length >= 3 && b.length <= 40);
  const out: string[] = [];
  for (const b of bases) for (const tld of ['.com', '.in', '.co.in']) out.push(`${b}${tld}`);
  return out.slice(0, 6);
}

/** Does this page belong to the company? A significant word of its name must be on it. */
export function pageMatchesCompany(pageText: string, company: string | null | undefined): boolean {
  const text = pageText.toLowerCase();
  const words = companyTokens(company).filter((w) => w.length >= 4);
  if (!words.length) return false;
  const joined = companyTokens(company).join(' ');
  return text.includes(joined) || words.filter((w) => text.includes(w)).length >= Math.min(2, words.length);
}

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const JUNK_EMAIL = /(@(example|domain|email|yourdomain|sentry|wixpress|godaddy)\.|\.(png|jpe?g|gif|webp|svg)$|^(noreply|no-reply|donotreply)@)/i;

/** Addresses a page publishes (mailto links and text, "name [at] site [dot] com" too), lower case. */
export function extractEmails(html: string): string[] {
  const text = String(html || '')
    .replace(/&#64;|&#x40;/gi, '@')
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, '@')
    .replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.');
  const out = new Set<string>();
  for (const m of text.match(EMAIL_IN_TEXT) || []) {
    const e = cleanEmail(m.replace(/^mailto:/i, '').replace(/\.$/, ''));
    if (e && !JUNK_EMAIL.test(e)) out.add(e);
  }
  return [...out];
}

/** Links worth reading for contact details: contact / about pages on the same site (at most 2). */
export function contactLinks(html: string, pageUrl: string): string[] {
  const out: string[] = [];
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return out;
  }
  for (const m of String(html || '').matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1];
    const label = m[2].replace(/<[^>]+>/g, ' ').toLowerCase();
    if (!/contact|about|reach|enquir|get in touch/.test(`${href.toLowerCase()} ${label}`)) continue;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      continue;
    }
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    if (!/^https?:$/.test(u.protocol)) continue;
    const s = u.toString();
    if (!out.includes(s)) out.push(s);
    if (out.length >= 2) break;
  }
  return out;
}

/** First and last name, without titles and initials ("Dr. R. K. Sharma" → first "sharma", no last). */
export function nameParts(name: string | null | undefined): { first: string; last: string } {
  const words = String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\s.'-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[.'-]/g, ''))
    .filter((w) => w && !['mr', 'mrs', 'ms', 'dr', 'er', 'ca', 'adv', 'shri', 'smt'].includes(w) && /^[a-z]+$/.test(w));
  const real = words.filter((w) => w.length > 1);
  return { first: real[0] || '', last: real.length > 1 ? real[real.length - 1] : '' };
}

const GENERIC = /^(info|contact|sales|enquiry|enquiries|inquiry|support|hello|office|admin|mail|marketing|hr|careers|jobs|accounts|help|team|business)\b/;

export type FoundEmail = {
  /** The person's own address, or a guess at it. */
  email: string | null;
  source: 'website' | 'guess' | null;
  /** The company's general address from its site. */
  companyEmail: string | null;
};

/**
 * Picks the person's address from what the site publishes (one with their first or last name in it),
 * else guesses first.last@ (or first@ without a last name) when the domain takes mail. The company's
 * general address is kept apart.
 */
export function chooseEmail(input: {
  name: string | null | undefined;
  domain: string | null;
  siteEmails: string[];
  domainTakesMail: boolean;
}): FoundEmail {
  const domain = cleanDomain(input.domain);
  const { first, last } = nameParts(input.name);
  const onDomain = input.siteEmails.filter((e) => !domain || e.endsWith(`@${domain}`));
  const pool = onDomain.length ? onDomain : input.siteEmails;
  const generic = pool.find((e) => GENERIC.test(e.split('@')[0])) || null;
  const personal = pool.find((e) => {
    const local = e.split('@')[0];
    if (GENERIC.test(local)) return false;
    return (first.length >= 3 && local.includes(first)) || (last.length >= 3 && local.includes(last));
  });
  if (personal) return { email: personal, source: 'website', companyEmail: generic };
  if (domain && input.domainTakesMail && first) {
    const guess = cleanEmail(last ? `${first}.${last}@${domain}` : `${first}@${domain}`);
    return { email: guess, source: guess ? 'guess' : null, companyEmail: generic };
  }
  return { email: null, source: null, companyEmail: generic };
}
