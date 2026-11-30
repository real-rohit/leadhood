import type { PublicPageResponse } from '@/lib/site-public';
import api from '@/utils/api';

export type SiteCta = { label: string; action: 'whatsapp' | 'call' | 'form' | 'link' | 'download'; href?: string; formId?: string };
export type SiteBlock = { id: string; type: string } & Record<string, unknown>;

export type Site = {
  id: string;
  subdomain: string;
  theme: string;
  brand: { primaryColor?: string; accentColor?: string; logoUrl?: string; photoFocus?: Record<string, string> };
  contact: { whatsapp?: string; phone?: string; email?: string; address?: string; mapUrl?: string; hours?: string };
  /** aiTraining (G12.1): may AI companies train models on the site (AI answer engines are always let in). */
  seo: { title?: string; description?: string; ogImage?: string; aiTraining?: 'allow' | 'block' };
  status: 'draft' | 'published';
  version: number;
  publishedAt: string | null;
  updatedAt: string;
  /** G11.6: the site's own domain and where its setup stands. */
  customDomain?: string | null;
  domainState?: { status?: SiteDomainStatus };
};

export type SiteDomainStatus = 'waiting_dns' | 'certificate' | 'live';

/** G11.6: the website on the business's own domain. */
export type SiteDomain = {
  domain: string | null;
  /** G11.6: host = the whole site on the domain; path = only the blog, at domain/blog. */
  mode: 'host' | 'path';
  blogUrl: string | null;
  /** Where the company's server forwards /blog and /_next/ (path mode). */
  forwardTo: string | null;
  status: SiteDomainStatus | null;
  problem: string | null;
  checkedAt: string | null;
  liveAt: string | null;
  dns: {
    apex: boolean;
    /** What the DNS provider calls "Name" or "Host": "@" or "blog". */
    host: string;
    cname: { name: string; value: string | null };
    a: { name: string; values: string[] };
    txt: { name: string; host: string; value: string };
  } | null;
  ventaiqAddress: string | null;
  published: boolean;
  certificatesOn: boolean;
};

export type SitePage = {
  id: string;
  slug: string;
  title: string;
  kind: string;
  blocks: SiteBlock[];
  seo: { title?: string; description?: string };
  showInNav: boolean;
  hidden: boolean;
  sortOrder: number;
  publishedAt: string | null;
  updatedAt: string;
};

export type MySite = { site: Site; pages: SitePage[]; hasUnpublishedChanges: boolean };

export type SiteStats = {
  days: number;
  totals: Record<string, number>;
  daily: { day: string; kind: string; count: number }[];
  topPages: { path: string; views: number }[];
  leads: number;
  /** G12.3: visits AI answers sent, per engine, with the contacts made on those visits. */
  ai?: {
    visits: number;
    contacts: number;
    engines: { engine: AiEngine; visits: number; contacts: number }[];
    pages: { path: string; visits: number }[];
  };
};

export type AiEngine = 'chatgpt' | 'perplexity' | 'gemini' | 'copilot' | 'claude' | 'meta_ai' | 'grok' | 'deepseek' | 'other_ai';

/** G12.3: the AI answer engines by their product names (not translated). */
export const AI_ENGINE_NAMES: Record<AiEngine, string> = {
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  gemini: 'Gemini',
  copilot: 'Copilot',
  claude: 'Claude',
  meta_ai: 'Meta AI',
  grok: 'Grok',
  deepseek: 'DeepSeek',
  other_ai: 'Other AI',
};

export type ArtProposal = {
  theme: string;
  reason: string;
  source: 'ai' | 'rules';
  pages: { pageId: string; order: string[]; variants: Record<string, string>; heroPhotoId: string | null }[];
  /** Photo subject positions by URL. */
  focus: Record<string, string>;
};

export type BrandSuggestion = {
  /** The style that suits the business's industry. */
  theme: string;
  logoUrl: string | null;
  /** Colours read from the logo; null without a readable logo. */
  palette: { primaryColor: string; accentColor: string | null; monochrome: boolean } | null;
};

/* eslint-disable no-restricted-syntax -- public-site theme presets are the org's own brand choice, not Leadhood UI (mirrors site.module.css) */
export const SITE_THEMES: { id: string; label: string; swatch: [string, string, string]; font: string; serif?: boolean }[] = [
  { id: 'classic', label: 'Classic', swatch: ['#ffffff', '#1f6feb', '#f2a541'], font: 'Manrope' },
  { id: 'modern', label: 'Modern', swatch: ['#eef2ff', '#4f46e5', '#06b6d4'], font: 'Plus Jakarta Sans' },
  { id: 'bold', label: 'Bold', swatch: ['#0f1115', '#f97316', '#facc15'], font: 'Archivo' },
  { id: 'elegant', label: 'Elegant', swatch: ['#fbf8f3', '#8a5a2b', '#c9a227'], font: 'Playfair Display', serif: true },
  { id: 'fresh', label: 'Fresh', swatch: ['#f0faf5', '#15803d', '#f59e0b'], font: 'Poppins' },
  { id: 'minimal', label: 'Minimal', swatch: ['#ffffff', '#111111', '#cccccc'], font: 'Manrope' },
  { id: 'luxe', label: 'Luxe', swatch: ['#121110', '#c8a96a', '#2e2b27'], font: 'Cormorant Garamond', serif: true },
  { id: 'studio', label: 'Studio', swatch: ['#f7f7f5', '#111111', '#d4502b'], font: 'Space Grotesk' },
  { id: 'heritage', label: 'Heritage', swatch: ['#fffaf2', '#9c3d1f', '#d89b2b'], font: 'DM Serif Display', serif: true },
  { id: 'industrial', label: 'Industrial', swatch: ['#1c1d1f', '#e8590c', '#c9c9c4'], font: 'Oswald' },
];
/* eslint-enable no-restricted-syntax */

export const BLOCK_LABELS: Record<string, string> = {
  hero: 'Hero banner',
  text: 'Text',
  features: 'Highlights',
  products: 'Products / services',
  gallery: 'Photo gallery',
  testimonials: 'Customer reviews',
  projects: 'Projects',
  faq: 'FAQ',
  stats: 'Numbers',
  specs: 'Specs table',
  applications: 'Where it is used',
  portfolio: 'Project portfolio',
  story: 'Steps / story',
  cta: 'Call to action',
  contact: 'Contact details & form',
  form: 'Lead form',
  cta_buttons: 'Buttons (call, WhatsApp, form, download)',
};

/** Public URL of the site: its subdomain when a sites domain is configured, else /site/{sub}. */
export function siteUrl(subdomain: string, path = '/'): string {
  const root = process.env.NEXT_PUBLIC_SITES_ROOT_DOMAIN;
  const suffix = path === '/' ? '' : path;
  if (root) return `https://${subdomain}.${root}${suffix}`;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/site/${subdomain}${suffix}`;
}

export const SitesService = {
  get: () => api.get<{ site: MySite | null }>('/sites/me'),
  generate: (data: { theme?: string; useAi?: boolean }) =>
    api.post<{ subdomain: string; usedAi: boolean; site: MySite }>('/sites/me/generate', data),
  update: (data: Partial<Pick<Site, 'subdomain' | 'theme' | 'brand' | 'contact' | 'seo'>>) =>
    api.patch<MySite>('/sites/me', data),
  checkSubdomain: (value: string) =>
    api.get<{ available: boolean; reason: string | null }>('/sites/me/subdomain-check', { value }),
  createPage: (data: { title: string; slug?: string }) => api.post<MySite>('/sites/me/pages', data),
  updatePage: (
    id: string,
    data: Partial<Pick<SitePage, 'title' | 'slug' | 'blocks' | 'seo' | 'showInNav' | 'hidden' | 'sortOrder'>>,
  ) => api.patch<MySite>(`/sites/me/pages/${id}`, data),
  deletePage: (id: string) => api.delete<MySite>(`/sites/me/pages/${id}`),
  publish: () => api.post<MySite>('/sites/me/publish', {}),
  domain: () => api.get<SiteDomain>('/sites/me/domain'),
  setDomain: (domain: string, mode: 'host' | 'path' = 'host') => api.put<SiteDomain>('/sites/me/domain', { domain, mode }),
  checkDomain: () => api.post<SiteDomain>('/sites/me/domain/check', {}),
  removeDomain: () => api.delete<SiteDomain>('/sites/me/domain'),
  unpublish: () => api.post<MySite>('/sites/me/unpublish', {}),
  /** The draft page with the given sections resolved, for the visual editor; nothing is saved. */
  renderPage: (id: string, blocks: SiteBlock[]) => api.post<PublicPageResponse>(`/sites/me/pages/${id}/render`, { blocks }),
  proposeArt: () => api.post<ArtProposal>('/sites/me/art-direction', {}),
  applyArt: (proposal: ArtProposal) => api.post<MySite>('/sites/me/art-direction/apply', proposal),
  industryPack: () => api.get<{ pack: string; blocks: SiteBlock[] }>('/sites/me/industry-pack'),
  brandSuggestion: (logoUrl?: string) =>
    api.get<BrandSuggestion>('/sites/me/brand-suggestion', logoUrl ? { logoUrl } : undefined),
  previewToken: () => api.get<{ token: string; subdomain: string; expiresAt: string }>('/sites/me/preview-token'),
  stats: (days = 30) => api.get<SiteStats>('/sites/me/stats', { days }),
  products: (q: string, ids?: string[]) =>
    api.get<{ id: string; name: string; imageUrl: string | null }[]>(
      '/sites/me/products',
      ids?.length ? { q, ids: ids.join(',') } : { q },
    ),
  categories: () => api.get<{ id: string; name: string }[]>('/sites/me/categories'),
};
