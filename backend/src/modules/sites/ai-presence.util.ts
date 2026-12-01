import { normalizeName } from './ai-visibility.util.js';

/**
 * G12.6: the sites AI answers read about local businesses in India, where a business should be
 * listed with the same name, phone and city everywhere. Pure helpers.
 */
export interface ListingSite {
  key: string;
  name: string;
  /** Domains a profile on this site lives on (to match cited sites and profile links). */
  domains: string[];
  /** Where the owner adds or claims the listing. */
  addUrl: string;
}

export const STANDARD_LISTINGS: ListingSite[] = [
  {
    key: 'google',
    name: 'Google Business Profile',
    domains: [
      'google.com',
      'g.page',
      'maps.app.goo.gl',
      'goo.gl',
      'business.site',
    ],
    addUrl: 'https://business.google.com',
  },
  {
    key: 'bing',
    name: 'Bing Places',
    domains: ['bing.com', 'bingplaces.com'],
    addUrl: 'https://www.bingplaces.com',
  },
  {
    key: 'apple',
    name: 'Apple Business Connect',
    domains: ['apple.com', 'maps.apple.com'],
    addUrl: 'https://businessconnect.apple.com',
  },
  {
    key: 'justdial',
    name: 'JustDial',
    domains: ['justdial.com'],
    addUrl: 'https://www.justdial.com/Free-Listing',
  },
  {
    key: 'indiamart',
    name: 'IndiaMART',
    domains: ['indiamart.com'],
    addUrl: 'https://seller.indiamart.com',
  },
  {
    key: 'tradeindia',
    name: 'TradeIndia',
    domains: ['tradeindia.com'],
    addUrl: 'https://www.tradeindia.com',
  },
  {
    key: 'sulekha',
    name: 'Sulekha',
    domains: ['sulekha.com'],
    addUrl: 'https://www.sulekha.com',
  },
  {
    key: 'facebook',
    name: 'Facebook page',
    domains: ['facebook.com', 'fb.com'],
    addUrl: 'https://www.facebook.com/pages/create',
  },
  {
    key: 'instagram',
    name: 'Instagram',
    domains: ['instagram.com'],
    addUrl: 'https://www.instagram.com',
  },
  {
    key: 'youtube',
    name: 'YouTube channel',
    domains: ['youtube.com', 'youtu.be'],
    addUrl: 'https://www.youtube.com',
  },
  {
    key: 'linkedin',
    name: 'LinkedIn page',
    domains: ['linkedin.com'],
    addUrl: 'https://www.linkedin.com/company/setup/new',
  },
];

const onDomain = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

/** The known listing site a domain belongs to (null for any other site). */
export function listingSiteFor(domain: string): ListingSite | null {
  const host = domain.toLowerCase().replace(/^www\./, '');
  return (
    STANDARD_LISTINGS.find((s) => s.domains.some((d) => onDomain(host, d))) ??
    null
  );
}

/** A profile link on this listing site (or any https link for a cited site). */
export function linkFits(site: string, url: string): boolean {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    host = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
  const known = STANDARD_LISTINGS.find((s) => s.key === site);
  if (known) return known.domains.some((d) => onDomain(host, d));
  return onDomain(host, site);
}

/** The page's visible text, for matching (scripts, styles and tags removed). */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .slice(0, 400_000);
}

export interface Nap {
  name: string | null;
  /** Phone numbers of the business (any format). */
  phones: string[];
  city: string | null;
}

/**
 * Whether a listing page shows the business's name, phone and city. The phone matches on its
 * last 10 digits (so +91, spaces and dashes don't matter); the name without "Pvt Ltd" and such.
 */
export function napOnPage(
  text: string,
  nap: Nap,
): { name: boolean | null; phone: boolean | null; city: boolean | null } {
  const words = ` ${normalizeName(text)} `;
  const digits = text.replace(/\D/g, '');
  const name = nap.name ? normalizeName(nap.name) : '';
  const phones = nap.phones
    .map((p) => p.replace(/\D/g, '').slice(-10))
    .filter((p) => p.length === 10);
  const city = nap.city ? normalizeName(nap.city) : '';
  return {
    name: name ? words.includes(` ${name} `) : null,
    phone: phones.length ? phones.some((p) => digits.includes(p)) : null,
    city: city ? words.includes(` ${city} `) : null,
  };
}
