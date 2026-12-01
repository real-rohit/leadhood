import { promises as dns } from 'node:dns';
import { safeFetch } from '../../website-check/safe-fetch.util.js';
import { extractPageText } from '../../vendors/vendor-website.util.js';
import { cleanDomain } from '../prospecting.util.js';
import { contactLinks, domainCandidates, extractEmails, pageMatchesCompany } from '../email-finder.util.js';

const PAGE_TIMEOUT_MS = 8_000;
const MX_TIMEOUT_MS = 5_000;

export type Page = { finalUrl: string; status: number; body: string | null };

/** What the finder needs from the outside world; swapped in tests. */
export interface FinderDeps {
  fetchPage(url: string): Promise<Page | null>;
  takesMail(domain: string): Promise<boolean>;
}

/** Real pages through safeFetch (never private / internal addresses, redirects re-checked, capped). */
export const realFinderDeps: FinderDeps = {
  async fetchPage(url) {
    try {
      const p = await safeFetch(url, PAGE_TIMEOUT_MS);
      return { finalUrl: p.finalUrl, status: p.status, body: p.body };
    } catch {
      return null;
    }
  },
  /** The domain has a mail server (MX record). Free and harmless: no mail server is contacted. */
  async takesMail(domain) {
    try {
      const mx = await Promise.race([
        dns.resolveMx(domain),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), MX_TIMEOUT_MS)),
      ]);
      return Array.isArray(mx) && mx.some((r) => !!r.exchange);
    } catch {
      return false;
    }
  },
};

export type CompanySite = { domain: string | null; siteEmails: string[]; takesMail: boolean };

/**
 * The company's website (the known one, else the first guessed address whose page names the
 * company), the addresses its home, contact and about pages publish, and whether it takes mail.
 * At most 6 guesses + 3 pages per company.
 */
export async function findCompanySite(company: string | null, knownDomain: string | null, deps: FinderDeps = realFinderDeps): Promise<CompanySite> {
  let domain = cleanDomain(knownDomain);
  let home: Page | null = null;
  if (domain) {
    home = await deps.fetchPage(`https://${domain}/`);
  } else {
    for (const cand of domainCandidates(company)) {
      const page = await deps.fetchPage(`https://${cand}/`);
      if (!page || page.status >= 400 || !page.body) continue;
      const { title, text } = extractPageText(page.body, 20_000);
      if (!pageMatchesCompany(`${title} ${text}`, company)) continue;
      home = page;
      domain = cleanDomain(page.finalUrl) || cand;
      break;
    }
  }
  if (!domain) return { domain: null, siteEmails: [], takesMail: false };
  const emails = new Set<string>();
  if (home?.body && home.status < 400) {
    extractEmails(home.body).forEach((e) => emails.add(e));
    for (const link of contactLinks(home.body, home.finalUrl)) {
      const page = await deps.fetchPage(link);
      if (page?.body && page.status < 400) extractEmails(page.body).forEach((e) => emails.add(e));
    }
  }
  return { domain, siteEmails: [...emails], takesMail: await deps.takesMail(domain) };
}
