import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';
import { socialPosts, socialPostTargets } from './social.js';

export type MarketingLinkKind =
  'social_post' | 'site' | 'manual' | 'campaign' | 'blog' | 'local';

/**
 * A tracked "chat on WhatsApp" link (/r/{code}). The redirect counts the click and opens the
 * business's WhatsApp with a message that keeps "ref {code}", so the first message of a new
 * chat tells us which post or page started it.
 */
export const marketingLinks = pgTable(
  'marketing_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 12 }).notNull(),
    kind: varchar('kind', { length: 16 }).$type<MarketingLinkKind>().notNull(),
    socialPostId: uuid('social_post_id').references(() => socialPosts.id, {
      onDelete: 'set null',
    }),
    socialPostTargetId: uuid('social_post_target_id').references(
      () => socialPostTargets.id,
      { onDelete: 'set null' },
    ),
    /** facebook | instagram | linkedin | youtube | website | … */
    channel: varchar('channel', { length: 16 }),
    label: varchar('label', { length: 255 }),
    /** wa.me digits the link opens. */
    phoneDigits: varchar('phone_digits', { length: 20 }).notNull(),
    message: text('message').notNull(),
    clicks: integer('clicks').notNull().default(0),
    lastClickedAt: timestamp('last_clicked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('marketing_links_code_uq').on(table.code),
    uniqueIndex('marketing_links_target_uq').on(table.socialPostTargetId),
    index('marketing_links_org_idx').on(table.organizationId, table.createdAt),
  ],
);

/** First-touch: the tracked link (post / page) a lead's chat started from. One per lead. */
export const marketingAttributions = pgTable(
  'marketing_attributions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    linkId: uuid('link_id').references(() => marketingLinks.id, {
      onDelete: 'set null',
    }),
    code: varchar('code', { length: 12 }).notNull(),
    channel: varchar('channel', { length: 16 }),
    socialPostId: uuid('social_post_id').references(() => socialPosts.id, {
      onDelete: 'set null',
    }),
    /** 'new_lead' when the ref'd message started the lead, 'returning' for an existing one. */
    leadState: varchar('lead_state', { length: 16 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('marketing_attributions_lead_uq').on(table.leadId),
    index('marketing_attributions_org_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('marketing_attributions_post_idx').on(table.socialPostId),
  ],
);

export interface WeeklyBriefSummary {
  headline: string;
  worked: string[];
  improve: string[];
  actions: string[];
}

/** Monday marketing brief (G1.3): the numbers, plus plain-language wording (AI or template). */
export const socialWeeklyBriefs = pgTable(
  'social_weekly_briefs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Monday (UTC) of the week the brief was made in; one brief per org per week. */
    weekStart: date('week_start').notNull(),
    periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
    periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
    metrics: jsonb('metrics').$type<Record<string, unknown>>().notNull(),
    summary: jsonb('summary').$type<WeeklyBriefSummary>().notNull(),
    /** 'ai' = worded by the org's AI; 'template' = AI unavailable or over budget. */
    source: varchar('source', { length: 16 })
      .$type<'ai' | 'template'>()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('social_weekly_briefs_org_week_uq').on(
      table.organizationId,
      table.weekStart,
    ),
  ],
);

/**
 * A dated offer the AI may announce (G2.1), replacing the free-text "Current offers" box.
 * Live = active, started, not yet ended. Posts are never scheduled after it ends.
 */
export const marketingOffers = pgTable(
  'marketing_offers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 160 }).notNull(),
    /** Terms exactly as the AI may state them ("10% off Statuario, min 500 sq ft"). */
    details: text('details').notNull().default(''),
    /** Optional occasion it's tied to ("Diwali", "Wedding season"). */
    occasion: varchar('occasion', { length: 80 }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** Null = runs until switched off. */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    /** Products it applies to (empty = all). */
    productIds: jsonb('product_ids').$type<string[]>().notNull().default([]),
    status: varchar('status', { length: 16 })
      .$type<'active' | 'archived'>()
      .notNull()
      .default('active'),
    createdBy: uuid('created_by').references(() => users.id, {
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
    index('marketing_offers_org_live_idx').on(
      table.organizationId,
      table.status,
      table.endsAt,
    ),
  ],
);

export interface InboxQuestionTopic {
  title: string;
  /** A representative customer question, with personal details removed. */
  example: string;
  /** About how many customer questions fall in this topic. */
  asked: number;
  /** One-line post idea that answers it. */
  postIdea: string;
}

/** Latest "what customers keep asking" result per org (G2.2); refreshed on request. */
export const socialInboxInsights = pgTable(
  'social_inbox_insights',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    topics: jsonb('topics').$type<InboxQuestionTopic[]>().notNull().default([]),
    /** Customer questions found in the period (after dedupe counting). */
    questionsFound: integer('questions_found').notNull().default(0),
    periodDays: integer('period_days').notNull().default(30),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('social_inbox_insights_org_uq').on(table.organizationId),
  ],
);

export type ReviewRequestStatus =
  /** Claimed by the sweep; the message is going out. */
  | 'sending'
  | 'sent'
  | 'replied'
  /** Turned into a testimonial and a draft post. */
  | 'used'
  | 'skipped'
  | 'failed';

export interface ReviewPhoto {
  storageKey: string;
  mimeType: string;
  fileName: string;
}

/** G2.4: one photo-and-review request per won deal, and what the customer sent back. */
export const marketingReviewRequests = pgTable(
  'marketing_review_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id'),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    status: varchar('status', { length: 16 })
      .$type<ReviewRequestStatus>()
      .notNull()
      .default('sending'),
    /** 'message' inside WhatsApp's 24h window, else 'template'. */
    sentVia: varchar('sent_via', { length: 16 }).$type<
      'message' | 'template'
    >(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    replyText: text('reply_text'),
    photos: jsonb('photos').$type<ReviewPhoto[]>().notNull().default([]),
    /** The customer said we may share it (or the owner confirmed they did). */
    consent: boolean('consent').notNull().default(false),
    testimonialId: uuid('testimonial_id'),
    postId: uuid('post_id'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('marketing_review_requests_lead_uq').on(table.leadId),
    index('marketing_review_requests_org_status_idx').on(
      table.organizationId,
      table.status,
      table.sentAt,
    ),
  ],
);

export type WebsiteCheckStatus = 'running' | 'done' | 'failed';

/** G7.1: a website checked against the business's own data (its site, or a competitor's). */
export const websiteChecks = pgTable(
  'website_checks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    url: varchar('url', { length: 500 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<WebsiteCheckStatus>()
      .notNull()
      .default('running'),
    score: integer('score'),
    /** WebsiteReport (modules/website-check/website-check.util.ts). */
    report: jsonb('report').$type<Record<string, unknown>>(),
    /** FixPack (modules/website-check/website-fix.util.ts), written on request (G7.2). */
    fixPack: jsonb('fix_pack').$type<Record<string, unknown>>(),
    /** 'owner' = asked for on the screen; 'weekly' = the weekly re-check (G7.5). */
    source: varchar('source', { length: 16 })
      .$type<'owner' | 'weekly'>()
      .notNull()
      .default('owner'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('website_checks_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);

/** G11.5: Webflow's blog collection and which of its fields hold what (found when connecting). */
export interface WebflowFieldMap {
  body: string;
  summary?: string;
  image?: string;
  metaTitle?: string;
  metaDescription?: string;
  date?: string;
}
export interface WebsiteConnectionSettings {
  /** G11.5: the Google account and the blogs it can post on (the connection uses one). */
  blogger?: {
    email: string | null;
    blogs: { id: string; name: string; url: string }[];
  };
  webflow?: {
    siteId: string;
    collectionId: string;
    collectionSlug: string;
    /** The live site's address, for post links (custom domain, else *.webflow.io). */
    siteUrl: string;
    fields: WebflowFieldMap;
  };
}

/** G7.3 + G11.5: the business websites Leadhood can publish to (and fix, for WordPress/Shopify). */
export const WEBSITE_PLATFORMS = [
  'wordpress',
  'shopify',
  'ghost',
  'webflow',
  'blogger',
] as const;
export type WebsitePlatform = (typeof WEBSITE_PLATFORMS)[number];
export const WEBSITE_PLATFORM_NAMES: Record<WebsitePlatform, string> = {
  wordpress: 'WordPress',
  shopify: 'Shopify',
  ghost: 'Ghost',
  webflow: 'Webflow',
  blogger: 'Blogger',
};
export type WebsiteChangeField = 'title' | 'description' | 'alt';
export type WebsiteChangeStatus =
  'proposed' | 'applied' | 'failed' | 'undone' | 'skipped';

/**
 * G7.3: the business's own WordPress or Shopify site, connected so Leadhood can make the fixes
 * itself. One per business; the password or token is encrypted at rest.
 */
export const websiteConnections = pgTable(
  'website_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    platform: varchar('platform', { length: 16 })
      .$type<WebsitePlatform>()
      .notNull(),
    /** The public website (as checked). */
    siteUrl: varchar('site_url', { length: 500 }).notNull(),
    /** WordPress: the site root the REST API lives under; Shopify: the myshopify.com domain. */
    apiBase: varchar('api_base', { length: 500 }).notNull(),
    /** WordPress user name, or the Shopify shop name. */
    account: varchar('account', { length: 200 }).notNull(),
    secretEnc: text('secret_enc').notNull(),
    /** WordPress: 'rankmath' | 'yoast' | null. */
    seoPlugin: varchar('seo_plugin', { length: 16 }),
    /** G11.5: per-platform settings (Webflow: site, blog collection, field map). */
    settings: jsonb('settings')
      .$type<WebsiteConnectionSettings>()
      .notNull()
      .default({}),
    status: varchar('status', { length: 16 })
      .$type<'connected' | 'failed'>()
      .notNull()
      .default('connected'),
    lastError: text('last_error'),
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
    uniqueIndex('website_connections_org_uniq').on(table.organizationId),
  ],
);

/** G7.3: one change to one field on the business's site, with the value before it (for undo). */
export const websiteChanges = pgTable(
  'website_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    connectionId: uuid('connection_id').references(
      () => websiteConnections.id,
      { onDelete: 'set null' },
    ),
    checkId: uuid('check_id').references(() => websiteChecks.id, {
      onDelete: 'set null',
    }),
    platform: varchar('platform', { length: 16 })
      .$type<WebsitePlatform>()
      .notNull(),
    field: varchar('field', { length: 16 })
      .$type<WebsiteChangeField>()
      .notNull(),
    /** The page (or, for alt text, the image) the change is for. */
    url: varchar('url', { length: 1000 }).notNull(),
    /** Where it lives on the platform: { type, id, label }. */
    target: jsonb('target')
      .$type<{ type: string; id: string; label: string }>()
      .notNull(),
    /** Null = the field was empty (undo clears it again). */
    before: text('before'),
    after: text('after').notNull(),
    status: varchar('status', { length: 16 })
      .$type<WebsiteChangeStatus>()
      .notNull()
      .default('proposed'),
    error: text('error'),
    appliedBy: uuid('applied_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    undoneBy: uuid('undone_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('website_changes_org_check_idx').on(
      table.organizationId,
      table.checkId,
    ),
  ],
);

/**
 * G7.4: the business's Google Search Console, connected read-only. 'pending' until the owner
 * picks which of their Search Console sites is theirs; 'expired' when Google stops accepting
 * the token.
 */
export const searchConsoleConnections = pgTable(
  'search_console_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    googleEmail: varchar('google_email', { length: 320 }),
    /** Which Google app issued the token: Leadhood's ('platform') or the business's ('org'). */
    clientSource: varchar('client_source', { length: 16 })
      .$type<'platform' | 'org'>()
      .notNull()
      .default('platform'),
    refreshTokenEnc: text('refresh_token_enc').notNull(),
    accessTokenEnc: text('access_token_enc'),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }),
    /** The Search Console property, e.g. "sc-domain:stone.in" or "https://stone.in/". */
    siteUrl: varchar('site_url', { length: 500 }),
    status: varchar('status', { length: 16 })
      .$type<'pending' | 'connected' | 'expired'>()
      .notNull()
      .default('pending'),
    lastError: text('last_error'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    /** Week (Monday) of the last drop alert, so a drop is told once a week. */
    lastAlertWeek: varchar('last_alert_week', { length: 10 }),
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
    uniqueIndex('search_console_connections_org_uniq').on(table.organizationId),
  ],
);

/** G7.4: one day of Google search numbers for one page ('page') or one search ('query'). */
export const searchConsoleStats = pgTable(
  'search_console_stats',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** 'pq' (G9.6): one search on one page; key = "search\tpage URL". */
    kind: varchar('kind', { length: 8 })
      .$type<'page' | 'query' | 'pq'>()
      .notNull(),
    key: varchar('key', { length: 1000 }).notNull(),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    /** Average position that day (1 = top of Google). */
    position: real('position').notNull().default(0),
  },
  (table) => [
    uniqueIndex('search_console_stats_uniq').on(
      table.organizationId,
      table.kind,
      table.date,
      table.key,
    ),
  ],
);

/**
 * G7.5: the script for the business's own website (a tracked WhatsApp button and an enquiry
 * form) and the weekly re-check. One per business; the public key is what the script tag says.
 */
export const websiteWidgets = pgTable(
  'website_widgets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    publicKey: varchar('public_key', { length: 40 }).notNull(),
    /** The business's website: enquiries are accepted from it only, and it is re-checked weekly. */
    siteUrl: varchar('site_url', { length: 500 }),
    buttonEnabled: boolean('button_enabled').notNull().default(true),
    formEnabled: boolean('form_enabled').notNull().default(true),
    position: varchar('position', { length: 8 })
      .$type<'right' | 'left'>()
      .notNull()
      .default('right'),
    buttonText: varchar('button_text', { length: 40 }),
    language: varchar('language', { length: 16 })
      .$type<'english' | 'hindi'>()
      .notNull()
      .default('english'),
    watchEnabled: boolean('watch_enabled').notNull().default(true),
    /** Last time (and page) the script loaded on the website: it is installed. */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    lastSeenPage: varchar('last_seen_page', { length: 1000 }),
    lastWatchAt: timestamp('last_watch_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('website_widgets_org_uniq').on(table.organizationId),
    uniqueIndex('website_widgets_key_uniq').on(table.publicKey),
  ],
);

/**
 * G7.6: one import of the business's existing website into its Leadhood site. `proof` says how
 * the owner showed the website is theirs; `backup` holds the pages it changed, for undo.
 */
export const siteImports = pgTable(
  'site_imports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    url: varchar('url', { length: 500 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<'running' | 'done' | 'failed' | 'undone'>()
      .notNull()
      .default('running'),
    /** 'cms' | 'search_console' | 'widget' | 'meta_tag' */
    proof: varchar('proof', { length: 24 }).notNull(),
    consentBy: uuid('consent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    consentAt: timestamp('consent_at', { withTimezone: true }).notNull(),
    /** SiteImportReport (modules/website-check/site-import.service.ts). */
    report: jsonb('report').$type<Record<string, unknown>>(),
    backup: jsonb('backup').$type<Record<string, unknown>>(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('site_imports_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);

/**
 * G8.1: an offline campaign (newspaper ad, hoarding, exhibition, vehicle sticker, visiting card…)
 * with its tracked QR code (a G1 link, channel 'offline') and what it cost, so the owner sees
 * enquiries and sales per rupee spent.
 */
export const marketingCampaigns = pgTable(
  'marketing_campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    /** See CAMPAIGN_KINDS in modules/social/growth/marketing-campaigns.util.ts. */
    kind: varchar('kind', { length: 24 }).notNull(),
    costInr: integer('cost_inr').notNull().default(0),
    startsOn: date('starts_on'),
    endsOn: date('ends_on'),
    notes: text('notes'),
    linkId: uuid('link_id').references(() => marketingLinks.id, {
      onDelete: 'set null',
    }),
    archived: boolean('archived').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, {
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
    index('marketing_campaigns_org_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);
