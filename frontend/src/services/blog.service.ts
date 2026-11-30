import type { WebsitePlatform } from './website-check.service';
import api from '@/utils/api';
import type { PublicPageResponse } from '@/lib/site-public';

export type PostState = 'draft' | 'scheduled' | 'published';

export type BlogPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  bodyHtml: string;
  bodyJson: Record<string, unknown> | null;
  coverMaterialId: string | null;
  coverUrl: string | null;
  /** G10.1: what the cover shows (alt text). */
  coverAlt: string | null;
  tags: string[];
  authorName: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  /** G10.2 SEO settings. */
  focusKeyphrase: string | null;
  relatedKeyphrases: string[];
  ogTitle: string | null;
  ogDescription: string | null;
  ogImageMaterialId: string | null;
  canonical: string | null;
  noindex: boolean;
  nofollow: boolean;
  cornerstone: boolean;
  /** G10.3: author profile, primary category, table of contents, schema type. */
  authorId: string | null;
  category: string | null;
  showToc: boolean;
  schemaType: SchemaType;
  state: PostState;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
  words: number;
  readingMinutes: number;
  path: string;
  /** G9.2: how an AI draft was made (null = written by hand). */
  ai: PostAi | null;
  /** "Fill in" lines left; publishing waits until there are none. */
  fillInsLeft: number;
  /** G9.3: the day a draft is planned for (YYYY-MM-DD). */
  plannedFor: string | null;
  /** Social post drafts made from it (G9.3) and drafts sent to the business's own site (G9.7). */
  shared: PostShare[];
};

export type SchemaType = 'BlogPosting' | 'Article' | 'NewsArticle';

/** G10.3: a writer of the blog, shown under their posts. */
export type BlogAuthor = {
  id: string;
  name: string;
  jobTitle: string | null;
  bio: string | null;
  photoMaterialId: string | null;
  photoUrl: string | null;
  posts: number;
};
export type AuthorInput = Partial<Pick<BlogAuthor, 'name' | 'jobTitle' | 'bio' | 'photoMaterialId'>>;

/** G10.3: an earlier version of a post. */
export type PostRevision = {
  id: string;
  title: string;
  words: number;
  reason: 'autosave' | 'save' | 'publish' | 'restore' | 'link';
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
};
export type PostRevisionFull = PostRevision & { excerpt: string | null; bodyHtml: string; bodyJson: Record<string, unknown> | null };
export type LinkTarget = { kind: 'page' | 'post' | 'product'; title: string; path: string; keyphrase?: string | null };
/** G11.4: what happened at each destination of a publish. */
export type PublishResult = {
  target: 'ventaiq' | 'website' | 'social';
  ok: boolean;
  state?: 'live' | 'scheduled' | 'draft' | 'missing' | string;
  message?: string;
  link?: string | null;
};
export type PublishEverywhereInput = { at?: string | null; website?: boolean; websiteMode?: 'draft' | 'publish'; social?: boolean };
/** G11.4: how the business publishes its blog. */
export type BlogPublishing = {
  mainAddress: 'website' | 'ventaiq';
  /** G11.5: the Leadhood page of a post live on the website sends readers there. */
  redirectToWebsite: boolean;
  websiteMode: 'draft' | 'publish';
  webhookUrl: string | null;
  webhookSecret: string | null;
  website: { platform: WebsitePlatform; siteUrl: string; status: string } | null;
  feedUrl: string | null;
};
export type BlogPublishingInput = Partial<Pick<BlogPublishing, 'mainAddress' | 'redirectToWebsite' | 'websiteMode' | 'webhookUrl'>> & { newSecret?: boolean };

/** G11.2: an older post that should link to this one. */
export type InboundLink = { postId: string; title: string; phrase: string; sentence: string };
export type SaveReason = 'save' | 'autosave' | 'restore';

/** G10.7: older posts that need work, and links in and out of each live post. */
export type BlogHealth = {
  hasSearchData: boolean;
  decay: { id: string; title: string; clicksNow: number; clicksBefore: number; change: number }[];
  competing: { query: string; source: 'keyphrase' | 'google'; posts: { id: string; title: string }[] }[];
  orphans: { id: string; title: string }[];
  links: Record<string, { in: number; outInternal: number; outExternal: number }>;
  /** G11.2: dead outside links, checked weekly. */
  broken: { checkedAt: string | null; links: { postId: string; title: string; url: string; status: number | null }[] };
};
/** G10.7: one post measured. */
export type PostPerformance = {
  keyphrase: string | null;
  weeks: { week: string; clicks: number; impressions: number; position: number | null; keyphrasePosition: number | null }[];
  clicksLast4: number;
  clicksPrev4: number;
  views: number;
  whatsappClicks: number;
  enquiries: number;
  sales: number;
  links: { in: { id: string; title: string }[]; outInternal: number; outExternal: number };
  sameKeyphrase: { id: string; title: string }[];
};

export type PostShare =
  | { kind?: 'social'; socialPostId: string; at: string }
  | {
      kind: WebsitePlatform;
      externalId: string;
      editUrl: string | null;
      at: string;
      /** G10.6: published there (when Leadhood last looked), its address, the SEO fields sent. */
      published?: boolean;
      link?: string | null;
      checkedAt?: string;
      seoSent?: string[];
      /** G11.5: brought in from that site (not written in Leadhood). */
      imported?: boolean;
    };

/** G11.5: how bringing in the website's existing posts went. */
export type BlogImportState = {
  state: 'running' | 'done' | 'failed';
  platform: WebsitePlatform | null;
  startedAt: string;
  finishedAt: string | null;
  found: number;
  imported: number;
  skipped: number;
  failed: number;
  coversMissing: number;
  error: string | null;
  titles: string[];
};

export type AssistAction =
  | 'simpler'
  | 'shorter'
  | 'longer'
  | 'friendlier'
  | 'grammar'
  | 'translate_english'
  | 'translate_hindi'
  | 'translate_hinglish'
  | 'list'
  | 'continue'
  | 'custom'
  | 'outline'
  | 'intro'
  | 'conclusion'
  | 'faq'
  | 'tldr'
  | 'keyphrases'
  | 'seo_titles'
  | 'meta_descriptions';
export type AssistInput = {
  action: AssistAction;
  text?: string;
  title?: string;
  body?: string;
  focusKeyphrase?: string;
  language?: 'English' | 'Hindi' | 'Hinglish';
  /** G11.2: the owner's own instruction (action 'custom'). */
  instruction?: string;
};
export type AssistResult = {
  action: AssistAction;
  shape: 'paragraphs' | 'items' | 'faq' | 'options';
  paragraphs?: string[];
  items?: string[];
  faq?: { q: string; a: string }[];
  options?: string[];
  checkNumbers: string[];
  stockPhrases: string[];
  usage: { used: number; cap: number };
};
export type LinkSuggestion = { kind: 'post' | 'page'; title: string; path: string; cornerstone: boolean };

export type RefreshReason =
  | { kind: 'clicks'; before: number; now: number }
  | { kind: 'product'; product: string; changedAt: string }
  | { kind: 'age'; months: number };
export type CalendarWeek = {
  start: string;
  end: string;
  posts: { id: string; title: string; state: PostState; day: string }[];
  short: boolean;
  current: boolean;
};
export type BlogPlan = {
  postsPerWeek: number;
  weeks: CalendarWeek[];
  unplanned: { id: string; title: string }[];
  refresh: Record<string, RefreshReason[]>;
  search: BlogSearch;
};

export type PostSearch = {
  clicks: number;
  impressions: number;
  position: number | null;
  searches: { query: string; clicks: number; impressions: number; position: number }[];
};
/** G9.6: Google numbers per post and suggestions. */
export type BlogSearch = {
  source: 'own' | 'platform' | null;
  byPost: Record<string, PostSearch>;
  merge: { query: string; posts: { id: string; title: string; path: string; impressions: number; position: number }[] }[];
  write: { query: string; impressions: number; position: number }[];
};

export type PostAi = {
  source: string;
  idea: string;
  target: string;
  language: string;
  outline: string[];
  facts: { id: string; label: string }[];
  fillIns: string[];
  stockPhrases: string[];
  createdAt: string;
};

export type IdeaSource = 'questions' | 'search' | 'product' | 'season' | 'industry' | 'manual';
export type BlogIdea = { key: string; source: IdeaSource; title: string; target: string; why: string; score: number };
export type BlogIdeas = {
  ideas: BlogIdea[];
  usage: { used: number; cap: number; nextAt: string | null };
  hasSearchConsole: boolean;
};
export type BlogBrief = { target: string; audience: string; angle: string; outline: string[] };
export type BlogLanguage = 'English' | 'Hindi' | 'Hinglish';
type IdeaPick = Pick<BlogIdea, 'source' | 'title' | 'target'>;
/** Only what the server takes (an idea from the list also has its key, reason and score). */
const pickOf = ({ source, title, target }: IdeaPick): IdeaPick => ({ source, title, target });

export type BlogPostRow = BlogPost & { views: number; whatsappClicks: number; enquiries: number; sales: number };

export type PostInput = Partial<
  Pick<
    BlogPost,
    | 'title'
    | 'slug'
    | 'excerpt'
    | 'bodyHtml'
    | 'bodyJson'
    | 'coverMaterialId'
    | 'coverAlt'
    | 'focusKeyphrase'
    | 'relatedKeyphrases'
    | 'ogTitle'
    | 'ogDescription'
    | 'ogImageMaterialId'
    | 'canonical'
    | 'noindex'
    | 'nofollow'
    | 'cornerstone'
    | 'tags'
    | 'authorName'
    | 'seoTitle'
    | 'seoDescription'
    | 'plannedFor'
    | 'authorId'
    | 'category'
    | 'showToc'
    | 'schemaType'
  >
>;

/** G9.1: the blog of the business's Leadhood site. */
export const BlogService = {
  list: () => api.get<BlogPostRow[]>('/sites/me/posts'),
  get: (id: string) => api.get<BlogPost>(`/sites/me/posts/${id}`),
  create: (input: PostInput) => api.post<BlogPost>('/sites/me/posts', input),
  /** warnings: photos the safety filter had to remove (G10.1). */
  update: (id: string, input: PostInput, reason: SaveReason = 'save') =>
    api.patch<BlogPost & { warnings?: string[] }>(`/sites/me/posts/${id}${reason === 'save' ? '' : `?reason=${reason}`}`, input),
  // G10.3 editor: authors, version history, link targets, products for product cards.
  authors: () => api.get<BlogAuthor[]>('/sites/me/blog-editor/authors'),
  createAuthor: (input: AuthorInput) => api.post<BlogAuthor>('/sites/me/blog-editor/authors', input),
  updateAuthor: (id: string, input: AuthorInput) => api.patch<BlogAuthor>(`/sites/me/blog-editor/authors/${id}`, input),
  removeAuthor: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/blog-editor/authors/${id}`),
  revisions: (postId: string) => api.get<PostRevision[]>(`/sites/me/blog-editor/posts/${postId}/revisions`),
  revision: (postId: string, revisionId: string) => api.get<PostRevisionFull>(`/sites/me/blog-editor/posts/${postId}/revisions/${revisionId}`),
  linkTargets: (postId?: string) => api.get<LinkTarget[]>(`/sites/me/blog-editor/link-targets${postId ? `?postId=${postId}` : ''}`),
  productChoices: () => api.get<{ id: string; name: string }[]>('/sites/me/blog-editor/products'),
  // G10.7 measuring.
  health: () => api.get<BlogHealth>('/sites/me/blog-editor/health'),
  performance: (postId: string) => api.get<PostPerformance>(`/sites/me/blog-editor/posts/${postId}/performance`),
  // G11.4 one publish for every destination, and the publishing settings.
  publishEverywhere: (id: string, input: PublishEverywhereInput) =>
    api.post<{ post: BlogPost; results: PublishResult[] }>(`/sites/me/posts/${id}/publish-everywhere`, input),
  updateEverywhere: (id: string) => api.post<{ post: BlogPost; results: PublishResult[] }>(`/sites/me/posts/${id}/update-everywhere`, {}),
  unpublishEverywhere: (id: string, website: boolean) =>
    api.post<{ post: BlogPost; results: PublishResult[] }>(`/sites/me/posts/${id}/unpublish-everywhere`, { website }),
  publishing: () => api.get<BlogPublishing>('/sites/me/blog-publishing'),
  updatePublishing: (input: BlogPublishingInput) => api.put<BlogPublishing>('/sites/me/blog-publishing', input),
  importStatus: () => api.get<BlogImportState | null>('/sites/me/blog-import'),
  startImport: () => api.post<BlogImportState>('/sites/me/blog-import', {}),
  testWebhook: () => api.post<{ sent: boolean; status?: number; error?: string }>('/sites/me/blog-publishing/test-webhook', {}),
  // G11.2 links from older posts.
  inboundLinks: (postId: string) => api.get<InboundLink[]>(`/sites/me/blog-editor/posts/${postId}/inbound-links`),
  addInboundLink: (postId: string, fromId: string) =>
    api.post<{ ok: boolean; added: boolean }>(`/sites/me/blog-editor/posts/${postId}/inbound-links/${fromId}`, {}),
  publish: (id: string, at?: string | null) => api.post<BlogPost>(`/sites/me/posts/${id}/publish`, at ? { at } : {}),
  unpublish: (id: string) => api.post<BlogPost>(`/sites/me/posts/${id}/unpublish`, {}),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/posts/${id}`),
  // G10.4 writing assistant (results only; nothing is saved).
  assist: (input: AssistInput) => api.post<AssistResult>('/sites/me/blog-assist', input),
  assistUsage: () => api.get<{ used: number; cap: number }>('/sites/me/blog-assist/usage'),
  altText: (materialId: string, title?: string, focusKeyphrase?: string) =>
    api.post<{ alt: string; usage: { used: number; cap: number } }>('/sites/me/blog-assist/alt-text', { materialId, title, focusKeyphrase }),
  linkSuggestions: (postId: string, text: string) =>
    api.post<LinkSuggestion[]>(`/sites/me/blog-assist/posts/${postId}/links`, { text: text.slice(0, 30000) }),
  // G10.5 preview: the post as it will look (unsaved changes included), and a 7-day share link.
  preview: (id: string, input: PostInput) => api.post<PublicPageResponse>(`/sites/me/posts/${id}/preview`, input),
  sharePreview: (id: string) => api.post<{ token: string; expiresAt: string }>(`/sites/me/posts/${id}/share-preview`, {}),
  stopSharingPreview: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/posts/${id}/share-preview`),
  // G9.3 calendar, sharing, refresh
  plan: () => api.get<BlogPlan>('/sites/me/blog-plan'),
  setTarget: (postsPerWeek: number) => api.put<{ postsPerWeek: number }>('/sites/me/blog-plan/target', { postsPerWeek }),
  share: (id: string, url: string) => api.post<{ socialPostId: string }>(`/sites/me/blog-plan/posts/${id}/share`, { url }),
  markFresh: (id: string) => api.post<BlogPost>(`/sites/me/blog-plan/posts/${id}/fresh`, {}),
  // G9.2 AI drafts
  ideas: () => api.get<BlogIdeas>('/sites/me/blog-ai/ideas'),
  brief: (idea: IdeaPick, language: BlogLanguage) => api.post<BlogBrief>('/sites/me/blog-ai/brief', { idea: pickOf(idea), language }),
  draft: (input: { idea: IdeaPick; brief: BlogBrief; language: BlogLanguage; experience?: string }) =>
    api.post<BlogPost>('/sites/me/blog-ai/draft', {
      ...input,
      idea: pickOf(input.idea),
      brief: { ...input.brief, outline: input.brief.outline.map((h) => h.trim()).filter(Boolean) },
    }),
};
