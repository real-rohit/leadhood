/**
 * Public website data, fetched on the server. Responses are cached by Next for a minute
 * (and by the API in Redis), so a busy site costs almost nothing per visit.
 */

import { env } from '@/config/env.config';

export type SiteCta = {
  label: string;
  action: 'whatsapp' | 'call' | 'form' | 'link' | 'download';
  href?: string;
  /** For 'form': the website form the button scrolls to. */
  formId?: string;
};

/** A website form as the public page draws it (no routing; see backend site-forms.util.ts). */
export type PublicSiteForm = {
  id: string;
  name: string;
  fields: {
    key: string;
    label: string;
    type: 'text' | 'textarea' | 'email' | 'phone' | 'number' | 'select' | 'checkbox' | 'date';
    required: boolean;
    placeholder?: string;
    help?: string;
    options?: string[];
  }[];
  submitLabel: string;
  thankYouMessage: string | null;
  redirectUrl: string | null;
};

export type SiteBlock = { id: string; type: string } & Record<string, unknown>;

export type PublicSite = {
  name: string;
  subdomain: string;
  theme: string;
  brand: { primaryColor?: string; accentColor?: string; logoUrl?: string; photoFocus?: Record<string, string> };
  contact: {
    whatsapp?: string;
    phone?: string;
    email?: string;
    address?: string;
    mapUrl?: string;
    hours?: string;
  };
  seo: { title?: string; description?: string; ogImage?: string };
  version: number;
  publishedAt: string | null;
  /** Tracked-link ref for WhatsApp buttons (chats get attributed to the website). */
  refCode?: string | null;
  /** G11.6: the site's own domain once live (its main address). */
  domain?: string | null;
  /** G11.6: the blog lives at this origin + /blog (company.com/blog), once live. */
  blogOrigin?: string | null;
};

export type PublicPageResponse = {
  site: PublicSite;
  nav: { title: string; path: string }[];
  page: {
    title: string;
    seo: {
      title?: string;
      description?: string;
      ogImage?: string;
      noindex?: boolean;
      /** G10.2 (blog posts): per-post settings. */
      nofollow?: boolean;
      canonical?: string;
      ogTitle?: string;
      ogDescription?: string;
    };
    blocks: SiteBlock[];
    updatedAt: string;
  };
  path: string;
  preview?: boolean;
  /** Website forms placed on this page, by id. */
  forms?: Record<string, PublicSiteForm>;
  /** A campaign landing page (focused: no menu, no floating chat button). */
  landing?: boolean;
  /** Leadhood's own pages (its blog, G9.A1): no visitor tracking, no "Website by" line. */
  platform?: boolean;
};

/** Server-side API base (internal URL when the API isn't reachable at the public one). */
export function serverApiBase(): string {
  return (
    process.env.API_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:4000/api'
  ).replace(/\/+$/, '');
}

/** Browser-side API base for events and forms. */
export function browserApiBase(): string {
  return env.NEXT_PUBLIC_API_URL.replace(/\/+$/, '');
}

export function pathFromSegments(segments: string[] | undefined): string {
  const joined = (segments || []).map((s) => decodeURIComponent(s)).join('/');
  return joined ? `/${joined}` : '/';
}

/**
 * The page at a path, or (G11.5) the business's website address a blog post's page sends
 * readers to: `{ redirect }`. Null when there is no such page.
 */
export async function fetchPublicPage(
  subdomain: string,
  path: string,
): Promise<PublicPageResponse | { redirect: string } | null> {
  const url = `${serverApiBase()}/public/sites/${encodeURIComponent(subdomain)}?path=${encodeURIComponent(path)}`;
  const res = await fetch(url, { next: { revalidate: 60, tags: [`site:${subdomain}`] } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Site API ${res.status}`);
  const body = (await res.json()) as PublicPageResponse | { redirect?: unknown };
  if ('redirect' in body) return typeof body.redirect === 'string' && /^https:\/\//.test(body.redirect) ? { redirect: body.redirect } : null;
  return body as PublicPageResponse;
}

/**
 * G9.4: where a missing address of the site goes, else null (the API then logs it as not
 * found). Not cached, so every miss counts.
 */
export async function fetchRedirect(subdomain: string, path: string): Promise<string | null> {
  try {
    const url = `${serverApiBase()}/public/sites/${encodeURIComponent(subdomain)}/redirect?path=${encodeURIComponent(path)}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { to: string | null };
    return typeof body.to === 'string' && body.to.startsWith('/') && !body.to.startsWith('//') ? body.to : null;
  } catch {
    return null;
  }
}

export async function fetchPreviewPage(
  subdomain: string,
  path: string,
  token: string,
): Promise<PublicPageResponse | null> {
  const url = `${serverApiBase()}/public/sites/${encodeURIComponent(subdomain)}/preview?path=${encodeURIComponent(path)}&token=${encodeURIComponent(token)}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as PublicPageResponse;
}

/**
 * Canonical origin for a site: its own domain once live (G11.6), else its Leadhood address when
 * a sites root domain is configured.
 */
export function siteOrigin(subdomain: string, domain?: string | null): string | null {
  if (domain) return `https://${domain}`;
  const root = process.env.NEXT_PUBLIC_SITES_ROOT_DOMAIN;
  return root ? `https://${subdomain}.${root}` : null;
}

/** G11.6: the site's live own domain, and where its blog lives (company.com/blog), if anywhere. */
export async function fetchSiteMount(subdomain: string): Promise<{ domain: string | null; blogOrigin: string | null }> {
  try {
    const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(subdomain)}/domain`, {
      next: { revalidate: 60, tags: [`site:${subdomain}`] },
    });
    if (!res.ok) return { domain: null, blogOrigin: null };
    const body = (await res.json()) as { domain?: string | null; blogOrigin?: string | null };
    return { domain: body.domain || null, blogOrigin: body.blogOrigin || null };
  } catch {
    return { domain: null, blogOrigin: null };
  }
}

/** G11.6: the site's live own domain (for routes that don't load the whole page). */
export async function fetchSiteDomain(subdomain: string): Promise<string | null> {
  return (await fetchSiteMount(subdomain)).domain;
}

/** G12.1: the owner's AI training choice and the site's llms.txt (null when there is no site). */
export async function fetchSiteAi(subdomain: string): Promise<{ aiTraining: 'allow' | 'block'; llms: string } | null> {
  try {
    const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(subdomain)}/ai`, {
      next: { revalidate: 600, tags: [`site:${subdomain}`] },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { aiTraining?: string; llms?: string };
    return { aiTraining: body.aiTraining === 'block' ? 'block' : 'allow', llms: typeof body.llms === 'string' ? body.llms : '' };
  } catch {
    return null;
  }
}

export const isBlogPath = (path: string) => path === '/blog' || path.startsWith('/blog/');

/** Where a page lives for Google: a blog page at company.com/blog, else the site's address. */
export function pageOrigin(site: Pick<PublicSite, 'subdomain' | 'domain' | 'blogOrigin'>, path: string): string | null {
  if (site.blogOrigin && isBlogPath(path)) return site.blogOrigin;
  return siteOrigin(site.subdomain, site.domain);
}

export function whatsappHref(site: PublicSite, pageTitle: string): string | null {
  if (!site.contact.whatsapp) return null;
  // The ref lets Leadhood attribute the chat (and any sale) to the website.
  const ref = site.refCode ? ` (ref ${site.refCode})` : '';
  const text = `Hi ${site.name}, I found you on your website (${pageTitle}).${ref}`;
  return `https://wa.me/${site.contact.whatsapp}?text=${encodeURIComponent(text)}`;
}

/** Where a CTA goes; null when the business hasn't set up that channel. */
export function ctaHref(
  cta: SiteCta,
  site: PublicSite,
  pageTitle: string,
  hasContactBlock: boolean,
  formIdsOnPage: string[] = [],
): string | null {
  switch (cta.action) {
    case 'whatsapp':
      return whatsappHref(site, pageTitle) ?? (site.contact.phone ? `tel:${site.contact.phone}` : null);
    case 'call':
      return site.contact.phone
        ? `tel:${site.contact.phone.replace(/[^\d+]/g, '')}`
        : site.contact.whatsapp
          ? `tel:+${site.contact.whatsapp}`
          : null;
    case 'form':
      if (cta.formId && formIdsOnPage.includes(cta.formId)) return `#form-${cta.formId}`;
      if (formIdsOnPage.length) return `#form-${formIdsOnPage[0]}`;
      return hasContactBlock ? '#contact' : '/contact';
    case 'link':
    case 'download':
      return cta.href ?? null;
    default:
      return null;
  }
}
