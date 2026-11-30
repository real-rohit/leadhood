import api from '@/utils/api';

export type FindingLevel = 'critical' | 'warn' | 'tip';

export type WebsiteFinding = {
  id: string;
  level: FindingLevel;
  params?: Record<string, string | number>;
  examples?: string[];
};

export type WebsiteReport = {
  url: string;
  finalUrl: string;
  checkedAt: string;
  score: number;
  pagesChecked: number;
  stoppedEarly: boolean;
  speed: { score: number; lcpMs: number | null; cls: number | null; tbtMs: number | null } | null;
  findings: WebsiteFinding[];
  pages: { url: string; status: number; title: string; words: number }[];
  competitors: {
    url: string;
    ok: boolean;
    error?: string;
    title?: string;
    hasDescription?: boolean;
    h1?: boolean;
    schema?: string[];
    whatsapp?: boolean;
    words?: number;
  }[];
  /** G12.5: ready for AI answers (absent on reports from before it). */
  ai?: { score: number; fixes: string[] };
};

export type PageFix = {
  url: string;
  current: { title: string; description: string };
  title: string;
  description: string;
  reasons: string[];
  source: 'ai' | 'template';
};

export type FixPack = {
  createdAt: string;
  source: 'ai' | 'template';
  pages: PageFix[];
  faqs: { question: string; answer: string | null; factIds: string[]; fillIn: string | null }[];
  altTexts: { page: string; image: string; suggestion: string | null }[];
  products: { name: string; title: string; description: string; outline: string[] }[];
  schema: { localBusiness: string | null; faq: string | null };
  whatsapp: { url: string; code: string; html: string } | null;
};

export type WebsiteCheck = {
  id: string;
  url: string;
  status: 'running' | 'done' | 'failed';
  score: number | null;
  error: string | null;
  report: WebsiteReport | null;
  /** G7.2: the written fixes, once asked for. */
  fixPack?: FixPack | null;
  /** 'weekly' = the automatic weekly re-check (G7.5). */
  source?: 'owner' | 'weekly';
  createdAt: string;
  finishedAt: string | null;
};

export type WebsitePlatform = 'wordpress' | 'shopify' | 'ghost' | 'webflow' | 'blogger';

/** G11.5: how each platform is named on screen (brand names, not translated). */
export const PLATFORM_NAMES: Record<WebsitePlatform, string> = {
  wordpress: 'WordPress',
  shopify: 'Shopify',
  ghost: 'Ghost',
  webflow: 'Webflow',
  blogger: 'Blogger',
};
export const platformName = (p: string | null | undefined) =>
  (p && PLATFORM_NAMES[p as WebsitePlatform]) || 'WordPress';

/** Platforms whose pages and photos the website check can also fix (the others: the blog only). */
export const canFixPages = (p: WebsitePlatform) => p === 'wordpress' || p === 'shopify';

export type WebflowSiteOption = {
  id: string;
  displayName: string;
  url: string;
  collections: {
    id: string;
    displayName: string;
    slug: string;
    fields: Record<string, string> | null;
    unfilled: string[];
    usable: boolean;
  }[];
};

export type WebsiteConnection = {
  id: string;
  platform: WebsitePlatform;
  siteUrl: string;
  account: string;
  seoPlugin: 'rankmath' | 'yoast' | null;
  status: 'connected' | 'failed';
  lastError: string | null;
  createdAt: string;
  /** G11.5 Blogger: the Google account's blogs and the one posts go to. */
  blogs?: { id: string; name: string; url: string }[] | null;
  blogId?: string | null;
};

export type WebsiteChange = {
  id: string;
  checkId: string | null;
  platform: WebsitePlatform;
  field: 'title' | 'description' | 'alt';
  url: string;
  target: { type: string; id: string; label: string };
  before: string | null;
  after: string;
  status: 'proposed' | 'applied' | 'failed' | 'undone' | 'skipped';
  /** For a skipped change: why it must be pasted by hand. For a failed one: the site's error. */
  error: string | null;
  appliedAt: string | null;
  undoneAt: string | null;
};

export type ConnectWebsiteInput = {
  platform: WebsitePlatform;
  siteUrl?: string;
  username?: string;
  password?: string;
  shop?: string;
  token?: string;
  /** G11.5 Webflow: the blog collection. */
  collectionId?: string;
};

/** G7.1 website check: crawl, measure and compare any website with the CRM. */
export const WebsiteCheckService = {
  start: (url: string, competitors: string[]) => api.post<WebsiteCheck>('/website-checks', { url, competitors }),
  list: () => api.get<Omit<WebsiteCheck, 'report'>[]>('/website-checks'),
  get: (id: string) => api.get<WebsiteCheck>(`/website-checks/${id}`),
  writeFixes: (id: string) => api.post<FixPack>(`/website-checks/${id}/fixes`, {}),
  // G7.3: make the fixes on the business's own WordPress or Shopify site.
  connection: () => api.get<WebsiteConnection | null>('/website-connection'),
  connect: (input: ConnectWebsiteInput) => api.put<WebsiteConnection>('/website-connection', input),
  disconnect: () => api.delete<{ ok: boolean }>('/website-connection'),
  /** G11.5: Google sign-in for Blogger (the browser goes there and comes back to the blog). */
  bloggerConnectUrl: () => api.get<{ url: string }>('/website-connection/blogger/connect-url'),
  bloggerPickBlog: (blogId: string) => api.post<{ ok: boolean }>('/website-connection/blogger/blog', { blogId }),
  /** G11.5: a Webflow token's site(s) and CMS collections, to pick the blog collection. */
  webflowCollections: (token: string) =>
    api.post<{ sites: WebflowSiteOption[] }>('/website-connection/webflow-collections', { token }),
  /** G11.5: logs in again with the saved login; says whether it still works. */
  testConnection: () =>
    api.post<{ ok: boolean; problem: string | null; canUpload: boolean | null; connection: WebsiteConnection }>('/website-connection/test', {}),
  /** G9.7: a blog post saved as a draft on the connected WordPress or Shopify site. */
  sendBlogDraft: (postId: string) =>
    api.post<{
      platform: WebsitePlatform;
      siteUrl: string;
      id: string;
      editUrl: string | null;
      photosUploaded: number;
      featuredImage: boolean;
      warnings: string[];
      /** G10.6 */
      updated: boolean;
      published: boolean;
      link: string | null;
      seoSent: string[];
    }>(
      `/website-connection/blog-drafts/${postId}`,
      {},
    ),
  /** G10.6: whether the copy on the business's site is still there and published (looked up now). */
  blogDraftStatus: (postId: string) =>
    api.get<{ externalId: string; published?: boolean; link?: string | null; missing: boolean } | null>(
      `/website-connection/blog-drafts/${postId}`,
    ),
  changes: (checkId: string) => api.get<WebsiteChange[]>(`/website-checks/${checkId}/changes`),
  prepareChanges: (checkId: string) => api.post<WebsiteChange[]>(`/website-checks/${checkId}/changes`, {}),
  applyChanges: (ids: string[]) => api.post<WebsiteChange[]>('/website-changes/apply', { ids }),
  undoChange: (id: string) => api.post<WebsiteChange>(`/website-changes/${id}/undo`, {}),
};
