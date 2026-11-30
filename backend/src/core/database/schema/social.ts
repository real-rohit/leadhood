import {
  boolean,
  numeric,
  vector,
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  index,
  uniqueIndex,
  jsonb,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export type SocialPostStatus =
  | 'draft'
  | 'pending_approval'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed'
  | 'cancelled';

/**
 * Where on Facebook / Instagram a post goes (social_posts.metadata.placement; missing = feed).
 * Stories and Reels take exactly one photo/video (Reels: one video).
 */
export type SocialPlacement = 'feed' | 'story' | 'reel';

export type SocialChannel = 'facebook' | 'instagram' | 'linkedin' | 'youtube';

/** Channels connected through our own OAuth app (tokens live in social_accounts). */
export type SocialOAuthProvider = 'linkedin' | 'youtube';

export type SocialAccountStatus = 'connected' | 'expired' | 'disconnected';

export type SocialOAuthClientSource = 'platform' | 'org';

export type SocialPostTargetStatus =
  'pending' | 'publishing' | 'published' | 'failed' | 'skipped';

/** One photo/video on a post. Files come from the marketing library (public bucket URLs). */
export type SocialPostMedia = {
  url: string;
  mediaType: 'image' | 'video';
  mimeType?: string | null;
  marketingMaterialId?: string | null;
};

/**
 * Organic social posts the org publishes to its own Facebook Page / Instagram account.
 * One post fans out to one row per channel account in social_post_targets.
 */
export const socialPosts = pgTable(
  'social_posts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 32 })
      .$type<SocialPostStatus>()
      .notNull()
      .default('draft'),
    caption: text('caption').notNull().default(''),
    media: jsonb('media').$type<SocialPostMedia[]>().notNull().default([]),
    /** When to publish; null on a draft. Approving a post with no time publishes it now. */
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** 'user' today; 'ai' once the content engine drafts posts. */
    source: varchar('source', { length: 16 })
      .$type<'user' | 'ai'>()
      .notNull()
      .default('user'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    /** Content format the AI planner used (null for hand-written posts). */
    format: varchar('format', { length: 32 }),
    /**
     * First 256 dims of the caption embedding, re-normalised (Matryoshka prefix). Used for
     * repetition checks; HNSW-indexed (see migration 0154).
     */
    embedding: vector('embedding', { dimensions: 256 }),
    /** Which embedding space `embedding` is in; only same-model vectors are compared. */
    embeddingModel: varchar('embedding_model', { length: 128 }),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('social_posts_org_status_idx').on(table.organizationId, table.status),
    index('social_posts_org_scheduled_idx').on(
      table.organizationId,
      table.scheduledAt,
    ),
    index('social_posts_due_idx').on(table.status, table.scheduledAt),
    index('social_posts_source_created_idx').on(table.source, table.createdAt),
  ],
);

/**
 * A post on one channel account. instanceId points at instagram_instances,
 * messenger_instances (Facebook Page) or social_accounts (LinkedIn / YouTube) depending on
 * channel, so it has no FK.
 */
export const socialPostTargets = pgTable(
  'social_post_targets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    postId: uuid('post_id')
      .notNull()
      .references(() => socialPosts.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 16 })
      .$type<SocialChannel>()
      .notNull(),
    instanceId: uuid('instance_id').notNull(),
    /** Channel-specific caption; null = use the post caption. */
    captionOverride: text('caption_override'),
    status: varchar('status', { length: 16 })
      .$type<SocialPostTargetStatus>()
      .notNull()
      .default('pending'),
    externalId: varchar('external_id', { length: 128 }),
    permalink: text('permalink'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    /** Publish progress kept across retries (e.g. IG container ids) so a retry never posts twice. */
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('social_post_targets_post_idx').on(table.postId),
    uniqueIndex('social_post_targets_post_channel_instance_uq').on(
      table.postId,
      table.channel,
      table.instanceId,
    ),
    index('social_post_targets_instance_published_idx').on(
      table.instanceId,
      table.publishedAt,
    ),
  ],
);

export interface SocialPostingTime {
  /** 0 = Sunday … 6 = Saturday; omit for every day. */
  weekday?: number;
  /** "HH:mm" in the org's timezone. */
  time: string;
}

/** What the AI planner writes and how often. Stored on social_content_profiles.strategy. */
export interface SocialContentStrategy {
  postsPerWeek: number;
  /** Allowed content formats (ids from content-rules.util.ts). Empty = all. */
  formats: string[];
  formatWeights: Record<string, number>;
  postingTimes: SocialPostingTime[];
  /** Accounts AI drafts post to; null = every connected account. */
  defaultTargets: { channel: SocialChannel; instanceId: string }[] | null;
  /** e.g. "English", "Hinglish (Hindi in Latin script mixed with English)". */
  language: string;
  /** Free-form voice notes from the owner ("we never say cheap", "speak like a craftsman"). */
  voiceNotes: string;
  /** Offers the AI may announce, exactly as written. Empty = no offer posts. */
  currentOffers: string;
  /** Hashtags the brand uses; the writer picks from these first. */
  hashtags: string[];
  maxHashtags: number;
  maxEmoji: number;
}

export interface SocialVoiceExample {
  text: string;
  source: 'instagram' | 'facebook' | 'manual';
  addedAt: string;
}

export interface SocialPlannerRun {
  id: string;
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  requested: number;
  created?: number;
  dropped?: { format: string; reason: string }[];
  costUsd?: number;
  error?: string;
  /** Format multipliers learned from this business's results (G1.4), when there was data. */
  learned?: Record<string, number>;
}

/** One per org: brand voice, content strategy and AI budget for social posts. */
export const socialContentProfiles = pgTable('social_content_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' })
    .unique(),
  strategy: jsonb('strategy')
    .$type<Partial<SocialContentStrategy>>()
    .notNull()
    .default({}),
  bannedPhrases: jsonb('banned_phrases')
    .$type<string[]>()
    .notNull()
    .default([]),
  voiceExamples: jsonb('voice_examples')
    .$type<SocialVoiceExample[]>()
    .notNull()
    .default([]),
  /** Monthly cap on marketing AI spend (USD). 0 = AI drafting off. */
  monthlyBudgetUsd: numeric('monthly_budget_usd', { precision: 10, scale: 2 })
    .notNull()
    .default('5'),
  /** Plan the next week automatically every Monday. */
  autoPlan: boolean('auto_plan').notNull().default(false),
  lastRun: jsonb('last_run').$type<SocialPlannerRun | null>(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

/**
 * A LinkedIn author (member profile or company page) or YouTube channel connected through
 * Leadhood's OAuth app. One sign-in can add several rows (every page the member administers);
 * they share a grantKey so a token refresh updates all of them.
 */
export const socialAccounts = pgTable(
  'social_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 16 })
      .$type<SocialOAuthProvider>()
      .notNull(),
    /** LinkedIn author URN (urn:li:person:… / urn:li:organization:…) or YouTube channel id. */
    externalId: varchar('external_id', { length: 128 }).notNull(),
    /** 'person' | 'organization' on LinkedIn, 'channel' on YouTube. */
    kind: varchar('kind', { length: 16 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    handle: varchar('handle', { length: 255 }),
    avatarUrl: text('avatar_url'),
    /** The signed-in member / Google account the token belongs to. */
    grantKey: varchar('grant_key', { length: 128 }).notNull(),
    /** Whose OAuth app issued the token ('platform' = Leadhood's, 'org' = the org's own); refresh must use the same one. */
    clientSource: varchar('client_source', { length: 16 })
      .$type<SocialOAuthClientSource>()
      .notNull()
      .default('platform'),
    /** AES-256-GCM, see social-crypto.util.ts. */
    accessTokenEnc: text('access_token_enc'),
    refreshTokenEnc: text('refresh_token_enc'),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }),
    scopes: text('scopes'),
    status: varchar('status', { length: 16 })
      .$type<SocialAccountStatus>()
      .notNull()
      .default('connected'),
    lastError: text('last_error'),
    /** When owners were last warned that this connection is about to expire. */
    expiryNotifiedAt: timestamp('expiry_notified_at', { withTimezone: true }),
    connectedBy: uuid('connected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('social_accounts_org_provider_external_uq').on(
      table.organizationId,
      table.provider,
      table.externalId,
    ),
    index('social_accounts_grant_idx').on(table.provider, table.grantKey),
    index('social_accounts_expiry_idx').on(table.status, table.tokenExpiresAt),
  ],
);

/**
 * An org's own LinkedIn / Google OAuth app, entered in Social Media → Settings with the in-app
 * setup guide. Used instead of Leadhood's platform app when present (own quota, own approvals).
 */
export const socialOAuthApps = pgTable(
  'social_oauth_apps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 16 })
      .$type<SocialOAuthProvider>()
      .notNull(),
    clientId: varchar('client_id', { length: 255 }).notNull(),
    /** AES-256-GCM, see social-crypto.util.ts. */
    clientSecretEnc: text('client_secret_enc').notNull(),
    /** Space-separated OAuth scopes to request (LinkedIn depends on the products approved). */
    scopes: text('scopes').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('social_oauth_apps_org_provider_uq').on(
      table.organizationId,
      table.provider,
    ),
  ],
);

export type SocialCommentChannel = 'facebook' | 'instagram';
export type SocialCommentStatus = 'new' | 'handled' | 'ignored';
export type SocialCommentIntent = 'lead' | 'question' | 'other';
export type SocialCommentKind = 'comment' | 'mention' | 'tag';

/** What was read out of a comment's text (size, budget, contact details). */
export interface SocialCommentFacts {
  /** Requirement in square feet when the comment names one ("7,000 sq ft" → 7000). */
  areaSqft?: number;
  /** Budget in rupees ("50 lakh" → 5000000). */
  budgetInr?: number;
  phone?: string;
  email?: string;
  /** Words that made this look like an enquiry. */
  signals?: string[];
}

/** A comment on a connected Facebook Page post or Instagram post, kept for lead capture and replies. */
export const socialComments = pgTable(
  'social_comments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 16 })
      .$type<SocialCommentChannel>()
      .notNull(),
    /** messenger_instances.id / instagram_instances.id the comment arrived on. */
    instanceId: uuid('instance_id').notNull(),
    /** Meta's comment id. */
    externalId: varchar('external_id', { length: 128 }).notNull(),
    postExternalId: varchar('post_external_id', { length: 128 }),
    parentExternalId: varchar('parent_external_id', { length: 128 }),
    authorExternalId: varchar('author_external_id', { length: 128 }),
    authorName: varchar('author_name', { length: 255 }),
    authorUsername: varchar('author_username', { length: 255 }),
    text: text('text').notNull(),
    commentedAt: timestamp('commented_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    intent: varchar('intent', { length: 16 })
      .$type<SocialCommentIntent>()
      .notNull()
      .default('other'),
    facts: jsonb('facts').$type<SocialCommentFacts>().notNull().default({}),
    status: varchar('status', { length: 16 })
      .$type<SocialCommentStatus>()
      .notNull()
      .default('new'),
    /** leads.id this comment created or was added to. */
    leadId: uuid('lead_id'),
    publicReplyText: text('public_reply_text'),
    publicRepliedAt: timestamp('public_replied_at', { withTimezone: true }),
    /** A private reply (DM to the commenter): Meta allows one per comment, within 7 days. */
    privateReplyText: text('private_reply_text'),
    privateRepliedAt: timestamp('private_replied_at', { withTimezone: true }),
    /** The commenter's Instagram / Messenger id from the private reply: the DM chat's customer id. */
    dmRecipientId: varchar('dm_recipient_id', { length: 128 }),
    /** comment = on our own post; mention = @mention in someone's caption/comment; tag = a photo we are tagged in. */
    kind: varchar('kind', { length: 16 })
      .$type<SocialCommentKind>()
      .notNull()
      .default('comment'),
    /** Hidden from the public (Meta "hide comment"); the author and their friends still see it. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    /** Deleted on Meta from Leadhood; the row stays for the lead history. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Link to the post (mentions and tags are on other people's posts). */
    permalink: text('permalink'),
    mediaUrl: text('media_url'),
    repliedBy: uuid('replied_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('social_comments_org_channel_ext_uidx').on(
      table.organizationId,
      table.channel,
      table.externalId,
    ),
    index('social_comments_org_status_idx').on(
      table.organizationId,
      table.status,
      table.commentedAt,
    ),
    index('social_comments_author_idx').on(
      table.organizationId,
      table.channel,
      table.authorExternalId,
    ),
  ],
);

export type CommentTargetPlatform = 'instagram' | 'facebook';
/** hashtag = Instagram hashtag search, competitor = a competitor's post, manual = added by a person. */
export type CommentTargetSource = 'hashtag' | 'competitor' | 'manual';
export type CommentTargetStatus = 'new' | 'claimed' | 'posted' | 'skipped';

/**
 * Comment Assist: other people's public posts a team member may comment on. Leadhood finds them and
 * the AI drafts the comment; a person always presses the platform's own Post button (the
 * extension only fills the comment box). Nothing here is ever posted by Leadhood itself.
 */
export const socialCommentTargets = pgTable(
  'social_comment_targets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    platform: varchar('platform', { length: 12 })
      .$type<CommentTargetPlatform>()
      .notNull(),
    source: varchar('source', { length: 12 })
      .$type<CommentTargetSource>()
      .notNull(),
    /** Clean post link (no query string); one row per post. */
    permalink: text('permalink').notNull(),
    externalId: varchar('external_id', { length: 128 }),
    authorUsername: varchar('author_username', { length: 255 }),
    caption: text('caption'),
    mediaType: varchar('media_type', { length: 24 }),
    likes: integer('likes'),
    comments: integer('comments'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    hashtag: varchar('hashtag', { length: 80 }),
    drafts: jsonb('drafts').$type<string[]>().notNull().default([]),
    status: varchar('status', { length: 12 })
      .$type<CommentTargetStatus>()
      .notNull()
      .default('new'),
    claimedBy: uuid('claimed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    /** The text the person posted (after any edit). */
    finalText: text('final_text'),
    doneBy: uuid('done_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    /** person | ai_not_fit | same_author | expired */
    skipReason: varchar('skip_reason', { length: 40 }),
    addedBy: uuid('added_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('social_comment_targets_org_link_uidx').on(
      table.organizationId,
      table.permalink,
    ),
    index('social_comment_targets_org_status_idx').on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index('social_comment_targets_done_idx').on(
      table.organizationId,
      table.doneBy,
      table.doneAt,
    ),
  ],
);
