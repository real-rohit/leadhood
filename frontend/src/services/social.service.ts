import api from '@/utils/api';

export type SocialChannel = 'facebook' | 'instagram' | 'linkedin' | 'youtube';

/** Channels connected with a "Connect" button (Leadhood's own OAuth app). */
export type SocialOAuthProvider = 'linkedin' | 'youtube';

export type CampaignKind =
  | 'newspaper'
  | 'hoarding'
  | 'exhibition'
  | 'vehicle'
  | 'visiting_card'
  | 'flyer'
  | 'product_tag'
  | 'shop_board'
  | 'radio_tv'
  | 'other';

export type CampaignResult = {
  scans: number;
  enquiries: number;
  won: number;
  revenue: number;
  costPerEnquiry: number | null;
  costPerSale: number | null;
  returnPerRupee: number | null;
  scanToEnquiry: number | null;
};

/** G8.1: an offline campaign with its tracked QR code. */
export type MarketingCampaign = CampaignResult & {
  id: string;
  name: string;
  kind: CampaignKind;
  costInr: number;
  startsOn: string | null;
  endsOn: string | null;
  notes: string | null;
  archived: boolean;
  createdAt: string;
  code: string | null;
  url: string | null;
};

export type CampaignInput = Partial<Pick<MarketingCampaign, 'name' | 'kind' | 'costInr' | 'startsOn' | 'endsOn' | 'notes' | 'archived'>>;

export const SOCIAL_CHANNEL_LABEL: Record<SocialChannel, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
};

export type SocialOAuthAccount = {
  id: string;
  provider: SocialOAuthProvider;
  /** 'person' | 'organization' on LinkedIn, 'channel' on YouTube. */
  kind: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  status: 'connected' | 'expired' | 'disconnected';
  lastError: string | null;
  /** When it stops working unless reconnected; null = it renews itself. */
  expiresAt: string | null;
  createdAt: string;
};

export type SocialProviderSetup = {
  /** Connect works (the org's own app or Leadhood's). */
  configured: boolean;
  source: 'org' | 'platform' | null;
  platformAvailable: boolean;
  /** Paste this into the LinkedIn app / Google OAuth client. */
  redirectUri: string;
  ownApp: { clientId: string; scopes: string; updatedAt: string } | null;
  companyPages: boolean;
  personalProfile: boolean;
};

export type SocialAccountsResponse = {
  providers: {
    linkedin: SocialProviderSetup;
    youtube: SocialProviderSetup & { privacyStatus: string; dailyUploadLimit: number };
  };
  accounts: SocialOAuthAccount[];
};

export type SocialPostStatus =
  | 'draft'
  | 'pending_approval'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed'
  | 'cancelled';

export type SocialTargetStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'skipped';

export type SocialChannelAccount = {
  channel: SocialChannel;
  instanceId: string;
  name: string;
  handle: string | null;
  status: string;
  connected: boolean;
};

export type SocialPostMedia = {
  url: string;
  mediaType: 'image' | 'video';
  mimeType?: string | null;
  marketingMaterialId?: string | null;
};

export type SocialPostTarget = {
  id: string;
  channel: SocialChannel;
  instanceId: string;
  captionOverride: string | null;
  status: SocialTargetStatus;
  externalId: string | null;
  permalink: string | null;
  error: string | null;
  attempts: number;
  publishedAt: string | null;
  /** The post is live but its first comment was refused. */
  firstCommentError?: string | null;
};

/** A product of the Instagram shop tagged on a post. */
export type SocialProductTag = { productId: string; name?: string; x?: number; y?: number };
export type SocialPlacement = 'feed' | 'story' | 'reel';

export type SocialPost = {
  id: string;
  status: SocialPostStatus;
  caption: string;
  media: SocialPostMedia[];
  scheduledAt: string | null;
  publishedAt: string | null;
  source: 'user' | 'ai';
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  /** Content format the AI planner used; null for hand-written posts. */
  format: string | null;
  metadata: {
    aiOriginal?: string;
    factLabels?: string[];
    scores?: { specificity: number; naturalness: number };
    placement?: SocialPlacement;
    firstComment?: string;
    productTags?: SocialProductTag[];
  } & Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  targets: SocialPostTarget[];
};

export type SocialPostInput = {
  caption?: string;
  media?: { marketingMaterialId: string }[];
  targets?: { channel: SocialChannel; instanceId: string; captionOverride?: string | null }[];
  scheduledAt?: string | null;
  /** False = publish without the tracked WhatsApp line. */
  trackedLink?: boolean;
  placement?: SocialPlacement;
  /** Posted as the first comment after publishing (Facebook + Instagram). Empty = none. */
  firstComment?: string | null;
  /** Instagram shop products tagged on the post. */
  productTags?: SocialProductTag[];
};

export type SocialSettings = {
  requireApproval: boolean;
  /** Add a tracked "chat on WhatsApp" link to every published post. */
  trackedLinks: boolean;
  /** Number post links open; null = website's or connected WhatsApp number. */
  whatsappNumber: string | null;
  /** Operations forms whose updates with photos become draft posts. */
  opsDraftForms: string[];
  /** Ask customers for a photo and review after a won deal. */
  reviewRequests: ReviewRequestSettings;
  /** Monday WhatsApp + bell report to owners/admins. */
  weeklyReport?: boolean;
};

export type ReviewRequestSettings = {
  enabled: boolean;
  delayDays: number;
  /** {first_name}, {business} and {product} are filled in. */
  message: string;
  /** Approved WhatsApp template for customers whose 24h window has closed. */
  templateId: string | null;
};

export type SocialSettingsUpdate = Partial<Omit<SocialSettings, 'reviewRequests'>> & {
  reviewRequests?: Partial<ReviewRequestSettings>;
};

export type ReviewRequestStatus = 'sending' | 'sent' | 'replied' | 'used' | 'skipped' | 'failed';

export type ReviewRequest = {
  id: string;
  leadId: string;
  customerName: string;
  status: ReviewRequestStatus;
  sentVia: 'message' | 'template' | null;
  sentAt: string | null;
  repliedAt: string | null;
  replyText: string | null;
  photoCount: number;
  consent: boolean;
  testimonialId: string | null;
  postId: string | null;
  error: string | null;
};

export type PerformanceTotals = {
  posts: number;
  reach: number;
  interactions: number;
  clicks: number;
  enquiries: number;
  won: number;
  revenue: number;
};

export type PostPerformance = {
  postId: string;
  caption: string;
  format: string | null;
  source: 'user' | 'ai';
  publishedAt: string | null;
  channels: {
    channel: SocialChannel;
    permalink: string | null;
    reach: number | null;
    likes: number | null;
    comments: number | null;
    saves: number | null;
    shares: number | null;
    views: number | null;
    clicks: number;
    linkCode: string | null;
  }[];
  totals: PerformanceTotals;
};

export type AuditFinding = {
  id: string;
  level: 'critical' | 'warn' | 'tip';
  params?: Record<string, string | number>;
  href: string;
};

export type AccountAudit = { score: number; findings: AuditFinding[]; checkedAt: string };

export type WeeklyBrief = {
  id: string;
  weekStart: string;
  periodFrom: string;
  periodTo: string;
  summary: { headline: string; worked: string[]; improve: string[]; actions: string[] };
  source: 'ai' | 'template';
  createdAt: string;
};

export type GrowthLearning = {
  measuredPosts: number;
  formatFactors: Record<string, number>;
  topPosts: { caption: string; format: string | null; enquiries: number; won: number; saves: number; reach: number }[];
  bestHours: { hour: number; avgReach: number; posts: number }[];
  timeZone: string;
};

/** An AI offer idea (not saved until the owner adds it). */
export interface OfferIdea {
  title: string;
  details: string;
  occasion: string;
  days: number;
}

export type MarketingOffer = {
  id: string;
  title: string;
  details: string;
  occasion: string | null;
  startsAt: string;
  endsAt: string | null;
  productIds: string[];
  status: 'active' | 'archived';
  state: 'live' | 'upcoming' | 'ended' | 'archived';
};

export type OfferInput = {
  title?: string;
  details?: string;
  occasion?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
};

export type InboxIdeas = {
  topics: { title: string; example: string; asked: number; postIdea: string }[];
  questionsFound: number;
  periodDays: number;
  createdAt: string;
};

export type PerformanceOverview = {
  days: number;
  totals: PerformanceTotals;
  byChannel: (PerformanceTotals & { channel: SocialChannel })[];
  byFormat: (PerformanceTotals & { format: string; label: string | null })[];
  website: { enquiries: number; won: number; revenue: number };
  ownWebsite: { enquiries: number; won: number; revenue: number };
  posts: PostPerformance[];
  hasInstagramInsights: boolean;
};

export type PostingTime = { weekday?: number; time: string };

export type ContentStrategy = {
  postsPerWeek: number;
  formats: string[];
  formatWeights: Record<string, number>;
  postingTimes: PostingTime[];
  defaultTargets: { channel: SocialChannel; instanceId: string }[] | null;
  language: string;
  voiceNotes: string;
  currentOffers: string;
  hashtags: string[];
  maxHashtags: number;
  maxEmoji: number;
};

export type PlannerRun = {
  id: string;
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  requested: number;
  created?: number;
  dropped?: { format: string; reason: string }[];
  costUsd?: number;
  error?: string;
};

export type ContentProfile = {
  strategy: ContentStrategy;
  bannedPhrases: string[];
  voiceExamples: { text: string; source: 'instagram' | 'facebook' | 'manual'; addedAt: string }[];
  monthlyBudgetUsd: number;
  spentThisMonthUsd: number;
  autoPlan: boolean;
  lastRun: PlannerRun | null;
  formats: { id: string; label: string; available: boolean }[];
};

export type ContentProfileUpdate = {
  strategy?: Partial<ContentStrategy>;
  bannedPhrases?: string[];
  monthlyBudgetUsd?: number;
  autoPlan?: boolean;
};

export type AiDraft = {
  format: string;
  caption: string;
  mediaIds: string[];
  factLabels: string[];
  scores?: { specificity: number; naturalness: number };
  /** What the quality checks flagged; empty when the draft passed. */
  issues: string[];
};

/** True when a human changed an AI draft before it went out. */
export function isEditedAiPost(p: SocialPost): boolean {
  return p.source === 'ai' && Boolean(p.metadata?.aiOriginal) && p.metadata.aiOriginal !== p.caption;
}

export const SOCIAL_STATUS_LABEL: Record<SocialPostStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Needs approval',
  scheduled: 'Scheduled',
  publishing: 'Publishing',
  published: 'Published',
  partially_published: 'Partly published',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const SOCIAL_STATUS_COLOR: Record<SocialPostStatus, string> = {
  draft: 'gray',
  pending_approval: 'yellow',
  scheduled: 'blue',
  publishing: 'cyan',
  published: 'green',
  partially_published: 'orange',
  failed: 'red',
  cancelled: 'gray',
};

/** Only the owner or an admin approve posts and change social settings (mirrors the backend). */
export function isSocialApprover(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'super_admin';
}

export type MetaPage = {
  pageId: string;
  name: string;
  avatarUrl: string | null;
  instagram: { id: string; username: string | null; name: string | null; avatarUrl: string | null } | null;
  alreadyFacebook: boolean;
  alreadyInstagram: boolean;
};

export type MetaDiscovery = { sessionId: string; pages: MetaPage[]; missingPermissions: string[] };

export type SocialCommentFacts = {
  areaSqft?: number;
  budgetInr?: number;
  phone?: string;
  email?: string;
  signals?: string[];
};

export type SocialComment = {
  id: string;
  channel: 'facebook' | 'instagram';
  authorName: string | null;
  authorUsername: string | null;
  text: string;
  commentedAt: string;
  isReply: boolean;
  intent: 'lead' | 'question' | 'other';
  facts: SocialCommentFacts;
  status: 'new' | 'handled' | 'ignored';
  leadId: string | null;
  leadName: string | null;
  publicReplyText: string | null;
  publicRepliedAt: string | null;
  privateReplyText: string | null;
  privateRepliedAt: string | null;
  canPrivateReply: boolean;
  lastError: string | null;
  /** comment = on our own post; mention / tag = on someone else's post. */
  kind: 'comment' | 'mention' | 'tag';
  hidden: boolean;
  permalink: string | null;
  mediaUrl: string | null;
  /** False for mentions and tags: they can only be replied to. */
  canModerate: boolean;
};

export type SocialCommentList = {
  counts: { new: number; newLeads: number; newMentions: number };
  comments: SocialComment[];
};

export type CommentReplyDraft = {
  draft: { publicText: string; privateText: string } | null;
  reason: string | null;
};

export type MentionSyncResult = { accounts: number; found: number; added: number; errors: string[] };

// ── Social Insights (Facebook Page + Instagram) ──

export type InsightPost = {
  channel: 'facebook' | 'instagram';
  accountName: string;
  id: string;
  caption: string;
  type: string | null;
  permalink: string | null;
  thumbnailUrl: string | null;
  postedAt: string | null;
  reach: number | null;
  views: number | null;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  engagement: number;
};

export type InsightDay = {
  day: string;
  reach: number | null;
  views: number | null;
  engagement: number | null;
  newFollowers: number | null;
};

export type InsightAccount = {
  channel: 'facebook' | 'instagram';
  instanceId: string;
  name: string;
  followers: number | null;
  newFollowers: number | null;
  reach: number | null;
  views: number | null;
  engagement: number | null;
  visits: number | null;
  posts: number;
  daily: InsightDay[];
  lastSyncedAt: string | null;
  error: string | null;
};

export type SocialInsightsOverview = {
  connected: boolean;
  days: number;
  range: { from: string; to: string };
  timezone: string;
  accounts: InsightAccount[];
  totals: { followers: number; newFollowers: number; reach: number; views: number; engagement: number; posts: number };
  topPosts: InsightPost[];
  bestTimes: {
    basedOnPosts: number;
    enough: boolean;
    slots: { weekday: number; hour: number; posts: number; avgEngagement: number }[];
    byWeekday: (number | null)[];
    byHour: (number | null)[];
  };
  attribution: {
    enquiries: number;
    won: number;
    revenue: number;
    clicks: number;
    posts: {
      postId: string;
      caption: string;
      publishedAt: string | null;
      enquiries: number;
      won: number;
      revenue: number;
      clicks: number;
    }[];
  };
  generatedAt: string;
  cached: boolean;
};

// ── Hashtags & public accounts ──

export type PublicPost = {
  id: string;
  caption: string;
  likes: number | null;
  comments: number | null;
  mediaType: string | null;
  permalink: string | null;
  mediaUrl: string | null;
  postedAt: string | null;
};

export type HashtagSearchResult = {
  hashtag: string;
  kind: 'top' | 'recent';
  posts: PublicPost[];
  avgLikes: number | null;
  avgComments: number | null;
  relatedHashtags: { tag: string; count: number }[];
  cached: boolean;
};

export type PublicAccountResult = {
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profilePictureUrl: string | null;
  followers: number | null;
  follows: number | null;
  mediaCount: number | null;
  posts: PublicPost[];
  avgLikes: number | null;
  avgComments: number | null;
  engagementRate: number | null;
  postsPerWeek: number | null;
  topHashtags: { tag: string; count: number }[];
  cached: boolean;
};

// ── Instagram shop product tags ──

export type ShoppingStatus = {
  connected: boolean;
  anyEligible: boolean;
  accounts: {
    instanceId: string;
    name: string;
    eligible: boolean;
    reason: string | null;
    catalogs: { id: string; name: string | null; shopName: string | null; productCount: number | null }[];
  }[];
};

export type ShopProduct = {
  productId: string;
  name: string;
  imageUrl: string | null;
  retailerId: string | null;
  crmProductId: string | null;
  taggable: boolean;
};

export type CommentCaptureSettings = {
  createLeads: boolean;
  mode: 'intent' | 'all';
  autoReply: { enabled: boolean; mode: 'ai' | 'template'; publicText: string; privateText: string };
  whatsappHandoff: { enabled: boolean; instanceId: string | null; templateId: string | null };
};

export type HandoffNumber = {
  id: string;
  name: string | null;
  phoneNumber: string | null;
  status: string;
  aiMode: string | null;
  provider: 'evolution' | 'doubletick' | 'meta_cloud';
};

export type HandoffTemplateStatus = {
  id: string;
  name: string;
  status: string;
  rejectedReason: string | null;
  bodyText: string | null;
} | null;

export type CommentBackfillResult = {
  at: string;
  days: number;
  found: number;
  added: number;
  errors: string[];
};

export type SetupStatus = 'ok' | 'warn' | 'missing' | 'unknown';

export type SetupCheck = {
  id: string;
  group: 'general' | 'meta' | 'linkedin' | 'youtube';
  status: SetupStatus;
  data?: Record<string, any>;
};

export type SetupStatusResponse = {
  checks: SetupCheck[];
  summary: { ok: number; needsAttention: number };
  urls: {
    linkedinRedirect: string;
    youtubeRedirect: string;
    pageWebhook: string;
    instagramWebhook: string;
    loginDomain: string;
  };
};

export type SetupLiveResponse = { checks: SetupCheck[] };

export type MetaStatus = {
  configured: boolean;
  appId: string | null;
  /** Facebook Login for Business configuration id, when the server has one. */
  configId: string | null;
  graphVersion: string;
  scopes: string[];
};

type MetaNamed = { id: string; name: string };

/** The org's one Meta connection (Connect Meta business). Never carries a token. */
export type MetaBusinessStatus = {
  configured: boolean;
  appId: string | null;
  configId: string | null;
  graphVersion: string;
  exists: boolean;
  connected: boolean;
  status: 'not_connected' | 'connected' | 'expiring' | 'invalid' | 'disconnected';
  needsReconnect: boolean;
  tokenType?: string | null;
  expiresAt?: string | null;
  daysLeft?: number | null;
  business?: MetaNamed | null;
  signedInAs?: string | null;
  grantedScopes?: string[];
  missingScopes?: string[];
  assets: {
    pages: MetaNamed[];
    instagram: (MetaNamed & { pageId: string | null })[];
    adAccounts: MetaNamed[];
    whatsappAccounts: (MetaNamed & { phoneNumbers: MetaNamed[] })[];
    catalogs: MetaNamed[];
    datasets: MetaNamed[];
  };
  lastCheckedAt?: string | null;
  lastError?: string | null;
};

export type MetaBusinessDiscovery = {
  sessionId: string;
  signedInAs: string | null;
  tokenType: string;
  expiresAt: string | null;
  missingScopes: string[];
  businesses: MetaNamed[];
  pages: (MetaNamed & {
    avatarUrl: string | null;
    instagram: (MetaNamed & { connected: boolean }) | null;
    selected: boolean;
  })[];
  adAccounts: (MetaNamed & { currency: string | null; active: boolean; businessId: string | null; selected: boolean })[];
  whatsappAccounts: (MetaNamed & {
    phoneNumbers: { id: string; displayPhone: string; verifiedName: string | null; connected: boolean; justCreated: boolean }[];
  })[];
  catalogs: (MetaNamed & { selected: boolean })[];
  datasets: (MetaNamed & { selected: boolean })[];
};

export type MetaBusinessSelection = {
  sessionId: string;
  businessId?: string;
  pages: string[];
  instagram: string[];
  adAccounts: string[];
  whatsappNumbers: { wabaId: string; phoneNumberId: string }[];
  catalogs: string[];
  datasets: string[];
};

export type MetaBusinessSaveResult = {
  saved: {
    pages: number;
    pagesAdded: number;
    leadWebhooks: number;
    instagram: number;
    adAccounts: number;
    whatsappNumbers: number;
    catalogs: number;
    datasets: number;
  };
  warnings: string[];
  connection: MetaBusinessStatus;
};

export const SocialService = {
  channels: () => api.get<SocialChannelAccount[]>('/social/channels'),
  accounts: {
    list: () => api.get<SocialAccountsResponse>('/social/accounts'),
    connect: (provider: SocialOAuthProvider) =>
      api.post<{ url: string }>(`/social/accounts/${provider}/connect`, {}),
    disconnect: (id: string) => api.delete<{ ok: true }>(`/social/accounts/${id}`),
    saveApp: (
      provider: SocialOAuthProvider,
      data: { clientId: string; clientSecret?: string; linkedinPersonal?: boolean; linkedinPages?: boolean },
    ) => api.put<{ ok: true; verified: boolean }>(`/social/accounts/apps/${provider}`, data),
    removeApp: (provider: SocialOAuthProvider) => api.delete<{ ok: true }>(`/social/accounts/apps/${provider}`),
  },
  comments: {
    list: (params: {
      status?: 'new' | 'handled' | 'ignored' | 'all';
      intent?: string;
      channel?: 'facebook' | 'instagram';
      kind?: 'comment' | 'mention';
      limit?: number;
      offset?: number;
    }) => api.get<SocialCommentList>('/social/comments', params),
    draft: (id: string) => api.post<CommentReplyDraft>(`/social/comments/${id}/draft`, {}),
    hide: (id: string, hidden: boolean) =>
      api.post<{ ok: true; hidden: boolean }>(`/social/comments/${id}/hide`, { hidden }),
    remove: (id: string) => api.delete<{ ok: true; deleted: true }>(`/social/comments/${id}`),
    syncMentions: () => api.post<MentionSyncResult>('/social/mentions/sync', {}),
    settings: () => api.get<CommentCaptureSettings>('/social/comments/settings'),
    saveSettings: (data: {
      createLeads?: boolean;
      mode?: 'intent' | 'all';
      autoReply?: Partial<CommentCaptureSettings['autoReply']>;
      whatsappHandoff?: Partial<CommentCaptureSettings['whatsappHandoff']>;
    }) => api.put<CommentCaptureSettings>('/social/comments/settings', data),
    handoffNumbers: () => api.get<HandoffNumber[]>('/social/comments/handoff-numbers'),
    handoffTemplate: () => api.get<HandoffTemplateStatus>('/social/comments/handoff-template'),
    lastBackfill: () => api.get<CommentBackfillResult | null>('/social/comments/backfill'),
    backfill: (days: number) => api.post<{ queued: true; days: number }>('/social/comments/backfill', { days }),
    reply: (id: string, data: { publicText?: string; privateText?: string }) =>
      api.post<{ ok: true }>(`/social/comments/${id}/reply`, data),
    setStatus: (id: string, status: 'new' | 'handled' | 'ignored') =>
      api.post<{ ok: true }>(`/social/comments/${id}/status`, { status }),
    createLead: (id: string) => api.post<{ leadId: string }>(`/social/comments/${id}/lead`, {}),
  },
  insights: {
    get: (days: number) => api.get<SocialInsightsOverview>('/social/insights', { days }),
    refresh: (days: number) => api.post<SocialInsightsOverview>(`/social/insights/refresh?days=${days}`, {}),
  },
  discover: {
    hashtag: (data: { hashtag: string; kind?: 'top' | 'recent'; refresh?: boolean }) =>
      api.post<HashtagSearchResult>('/social/discover/hashtag', data),
    account: (data: { username: string; refresh?: boolean }) =>
      api.post<PublicAccountResult>('/social/discover/account', data),
    queueComment: (data: { permalink: string; caption?: string; author?: string }) =>
      api.post<{ added: boolean; alreadyCommented?: boolean }>('/social/discover/queue-comment', data),
    draftPost: (data: { caption: string; author?: string }) =>
      api.post<{ caption?: string } & Record<string, unknown>>('/social/discover/draft-post', data),
  },
  shopping: {
    status: (instanceId?: string) =>
      api.get<ShoppingStatus>('/social/shopping/status', instanceId ? { instanceId } : undefined),
    products: (params: { q?: string; instanceId?: string }) =>
      api.get<{ instanceId: string; catalogId: string; products: ShopProduct[] }>('/social/shopping/products', params),
  },
  setup: {
    status: () => api.get<SetupStatusResponse>('/social/setup-status'),
    live: () => api.post<SetupLiveResponse>('/social/setup-status/live', {}),
  },
  meta: {
    status: () => api.get<MetaStatus>('/social/meta/status'),
    connect: (login: { code?: string; accessToken?: string }) => api.post<MetaDiscovery>('/social/meta/connect', login),
    save: (data: { sessionId: string; selections: { pageId: string; facebook: boolean; instagram: boolean }[] }) =>
      api.post<{ facebook: number; instagram: number; skipped: string[] }>('/social/meta/save', data),
    disconnect: (channel: 'facebook' | 'instagram', id: string) =>
      api.delete<{ ok: true }>(`/social/meta/${channel}/${id}`),
  },
  metaBusiness: {
    status: () => api.get<MetaBusinessStatus>('/social/meta/business'),
    discover: (login: {
      code?: string;
      accessToken?: string;
      whatsappSignup?: { wabaId: string; phoneNumberId: string; businessId?: string };
    }) => api.post<MetaBusinessDiscovery>('/social/meta/business/discover', login),
    save: (data: MetaBusinessSelection) => api.post<MetaBusinessSaveResult>('/social/meta/business/save', data),
    updateAssets: (data: {
      adAccounts?: string[];
      catalogs?: string[];
      datasets?: string[];
      removePages?: string[];
      removeWhatsappAccounts?: string[];
    }) => api.put<MetaBusinessStatus>('/social/meta/business/assets', data),
    check: () => api.post<MetaBusinessStatus>('/social/meta/business/check', {}),
    disconnect: () => api.delete<{ ok: true; wasConnected: boolean }>('/social/meta/business'),
  },
  settings: () => api.get<SocialSettings>('/social/settings'),
  performance: (days: number) => api.get<PerformanceOverview>('/social/performance', { days }),
  audit: () => api.get<AccountAudit>('/social/performance/audit'),
  brief: () => api.get<{ brief: WeeklyBrief | null }>('/social/performance/brief'),
  refreshBrief: () => api.post<{ brief: WeeklyBrief | null }>('/social/performance/brief', {}),
  learning: () => api.get<GrowthLearning>('/social/performance/learning'),
  ideas: () => api.get<{ ideas: InboxIdeas | null }>('/social/performance/ideas'),
  refreshIdeas: () => api.post<{ ideas: InboxIdeas | null }>('/social/performance/ideas', {}),
  campaigns: {
    list: (archived = false) =>
      api.get<{ businessName: string | null; campaigns: MarketingCampaign[]; totals: CampaignResult & { costInr: number } }>(
        `/social/campaigns${archived ? '?archived=1' : ''}`,
      ),
    create: (data: CampaignInput) => api.post<MarketingCampaign>('/social/campaigns', data),
    update: (id: string, data: CampaignInput) => api.patch<MarketingCampaign>(`/social/campaigns/${id}`, data),
  },
  offers: {
    list: () => api.get<MarketingOffer[]>('/social/offers'),
    create: (data: OfferInput) => api.post<MarketingOffer>('/social/offers', data),
    update: (id: string, data: OfferInput) => api.patch<MarketingOffer>(`/social/offers/${id}`, data),
    stop: (id: string) => api.delete<MarketingOffer>(`/social/offers/${id}`),
    ideas: () => api.get<{ ideas: OfferIdea[] }>('/social/offers/ideas'),
  },
  reviews: {
    list: () =>
      api.get<{ requests: ReviewRequest[]; counts: Record<ReviewRequestStatus, number> }>('/social/reviews'),
    use: (id: string) => api.post<ReviewRequest>(`/social/reviews/${id}/use`, {}),
    dismiss: (id: string) => api.post<{ ok: boolean }>(`/social/reviews/${id}/dismiss`, {}),
  },
  updateSettings: (data: SocialSettingsUpdate) =>
    api.patch<SocialSettings>('/social/settings', data),
  list: (params: { from?: string; to?: string; status?: string; limit?: number } = {}) =>
    api.get<SocialPost[]>('/social/posts', params),
  get: (id: string) => api.get<SocialPost>(`/social/posts/${id}`),
  create: (data: SocialPostInput) => api.post<SocialPost>('/social/posts', data),
  update: (id: string, data: SocialPostInput) => api.patch<SocialPost>(`/social/posts/${id}`, data),
  remove: (id: string) => api.delete<{ success: boolean }>(`/social/posts/${id}`),
  submit: (id: string, scheduledAt?: string | null) =>
    api.post<SocialPost>(`/social/posts/${id}/submit`, scheduledAt === undefined ? {} : { scheduledAt }),
  approve: (id: string) => api.post<SocialPost>(`/social/posts/${id}/approve`, {}),
  reject: (id: string, reason?: string) =>
    api.post<SocialPost>(`/social/posts/${id}/reject`, reason ? { reason } : {}),
  unschedule: (id: string) => api.post<SocialPost>(`/social/posts/${id}/unschedule`, {}),
  retry: (id: string) => api.post<SocialPost>(`/social/posts/${id}/retry`, {}),
  ai: {
    profile: () => api.get<ContentProfile>('/social/ai/profile'),
    updateProfile: (data: ContentProfileUpdate) => api.patch<ContentProfile>('/social/ai/profile', data),
    addVoiceExample: (text: string) => api.post<ContentProfile>('/social/ai/voice-examples', { text }),
    removeVoiceExample: (index: number) =>
      api.delete<ContentProfile>(`/social/ai/voice-examples/${index}`),
    importVoice: () =>
      api.post<{ added: number; errors: string[] }>('/social/ai/voice-examples/import', {}),
    plan: (data: { days?: number; count?: number } = {}) => api.post<PlannerRun>('/social/ai/plan', data),
    draft: (data: { brief?: string; format?: string }) => api.post<AiDraft>('/social/ai/draft', data),
    rewrite: (data: { caption: string; instruction: string }) =>
      api.post<{ caption: string; issues: string[] }>('/social/ai/rewrite', data),
  },
};
