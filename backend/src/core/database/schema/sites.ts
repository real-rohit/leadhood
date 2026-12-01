import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { products } from './products.js';
import { users } from './users.js';
import { marketingLinks, type WebsitePlatform } from './marketing_growth.js';

export type SiteCtaAction = 'whatsapp' | 'call' | 'form' | 'link' | 'download';

export interface SiteCta {
  label: string;
  action: SiteCtaAction;
  /** For action 'link' / 'download': an http(s) URL or a site path like "/products". */
  href?: string;
  /** For action 'form': the site form the button scrolls to (else the contact section). */
  formId?: string;
}

/** A campaign landing page's settings (site_pages.campaign, kind 'landing'). */
export interface SitePageCampaign {
  /** What the page is for, in the owner's words ("Get kitchen granite enquiries in Jaipur"). */
  goal?: string;
  /** The form the page collects leads with. */
  formId?: string;
  /** Used when the visitor's link has no utm_* tags (e.g. a QR code on a hoarding). */
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

export interface SiteBrand {
  primaryColor?: string;
  accentColor?: string;
  logoUrl?: string;
  /** Where each photo's subject sits (by URL), as CSS object-position, so crops keep it (G3.5). */
  photoFocus?: Record<string, string>;
}

export interface SiteContact {
  whatsapp?: string;
  phone?: string;
  email?: string;
  address?: string;
  mapUrl?: string;
  hours?: string;
}

export interface SiteSeo {
  title?: string;
  description?: string;
  ogImage?: string;
  /** G9.5: keep out of Google (thin local pages until they have enough of their own). */
  noindex?: boolean;
  /** G10.2: Google should not follow the page's links. */
  nofollow?: boolean;
  /** G10.2: another address is the main copy of this page. */
  canonical?: string;
  /** G10.2: what WhatsApp, Facebook and X show when the page is shared. */
  ogTitle?: string;
  ogDescription?: string;
  /** G12.1 (site only): may AI companies train models on the site? Search bots are always let in. */
  aiTraining?: 'allow' | 'block';
}

/** G10.2: a blog post's SEO settings (kept in site_posts.seo). */
export interface PostSeo extends SiteSeo {
  focusKeyphrase?: string;
  relatedKeyphrases?: string[];
  ogImageMaterialId?: string;
  cornerstone?: boolean;
  /** G10.3: the schema.org type of the article (FAQ data comes from the FAQ block). */
  schemaType?: 'BlogPosting' | 'Article' | 'NewsArticle';
}

/**
 * A page is a list of typed blocks (see modules/sites/site-blocks.util.ts). Stored as JSON so
 * themes and blocks can evolve without migrations; normalised on every write.
 */
export type SiteBlock = { id: string; type: string } & Record<string, unknown>;

/** G11.6: progress of a site's own domain. */
export interface SiteDomainState {
  /**
   * waiting_dns → certificate (DNS points to Leadhood) → live (HTTPS serves this site).
   * In 'path' mode waiting_dns means "waiting for the company's server to forward /blog".
   */
  status?: 'waiting_dns' | 'certificate' | 'live';
  /**
   * G11.6: 'host' (default): the whole site on the domain (blog.company.com). 'path': only the
   * blog, at company.com/blog, forwarded by the company's own server or a Cloudflare Worker.
   */
  mode?: 'host' | 'path';
  addedAt?: string;
  checkedAt?: string;
  liveAt?: string;
  /** Plain-words reason the last check did not pass. */
  problem?: string;
  /** How the DNS check passed: a CNAME to the site's Leadhood address, or an A record + TXT. */
  via?: 'cname' | 'txt' | 'proxy';
  /** Failed checks in a row while live (the site falls back after a few). */
  failures?: number;
}

/** One public website per org, generated from its CRM data. */
export const sites = pgTable('sites', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' })
    .unique(),
  /** {subdomain}.<SITES_ROOT_DOMAIN>, and /site/{subdomain} on the app domain. */
  subdomain: varchar('subdomain', { length: 63 }).notNull().unique(),
  /** G11.6: the site's own domain (blog.company.com), lower-case, no scheme. */
  customDomain: varchar('custom_domain', { length: 255 }).unique(),
  /** G11.6: where the own-domain setup stands (see site-domain.util.ts). */
  domainState: jsonb('domain_state')
    .$type<SiteDomainState>()
    .notNull()
    .default({}),
  theme: varchar('theme', { length: 32 }).notNull().default('classic'),
  brand: jsonb('brand').$type<SiteBrand>().notNull().default({}),
  contact: jsonb('contact').$type<SiteContact>().notNull().default({}),
  seo: jsonb('seo').$type<SiteSeo>().notNull().default({}),
  status: varchar('status', { length: 16 })
    .$type<'draft' | 'published'>()
    .notNull()
    .default('draft'),
  /** Bumped on every publish; part of the public cache key. */
  version: integer('version').notNull().default(0),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const sitePages = pgTable(
  'site_pages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** '' is the home page; otherwise lower-case, hyphenated. */
    slug: varchar('slug', { length: 120 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    kind: varchar('kind', { length: 24 }).notNull().default('custom'),
    /** Working copy edited in the dashboard. */
    blocks: jsonb('blocks').$type<SiteBlock[]>().notNull().default([]),
    /** Snapshot served publicly (products, reviews and photos resolved at publish time). */
    publishedBlocks: jsonb('published_blocks').$type<SiteBlock[] | null>(),
    seo: jsonb('seo').$type<SiteSeo>().notNull().default({}),
    showInNav: boolean('show_in_nav').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Hidden pages are kept but not published. */
    hidden: boolean('hidden').notNull().default(false),
    /** kind 'landing': the campaign the page is for (goal, form, default UTM tags). */
    campaign: jsonb('campaign').$type<SitePageCampaign>().notNull().default({}),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('site_pages_site_slug_uq').on(table.siteId, table.slug),
    index('site_pages_org_idx').on(table.organizationId),
  ],
);

/** Daily counters per page, flushed in batches from Redis (never one row per visit). */
export const siteDailyStats = pgTable(
  'site_daily_stats',
  {
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    path: varchar('path', { length: 200 }).notNull(),
    /** view | whatsapp_click | call_click | form_submit */
    kind: varchar('kind', { length: 24 }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.siteId, table.day, table.path, table.kind] }),
    index('site_daily_stats_org_day_idx').on(table.organizationId, table.day),
  ],
);

export type SiteRow = typeof sites.$inferSelect;
export type SitePageRow = typeof sitePages.$inferSelect;

/**
 * G9.1: a blog post on the business's Leadhood site (/blog/<slug>). Leadhood's own blog is the
 * posts of Leadhood's organization (PLATFORM_BLOG_ORG_ID). A post is live when it is
 * 'published' and its publish time has come, so scheduling needs no job.
 */
/** A social post made from a blog post (no kind: G9.3), or a draft sent to the business's own site. */
export type SitePostShare =
  | { kind?: 'social'; socialPostId: string; at: string }
  | {
      kind: WebsitePlatform;
      externalId: string;
      editUrl: string | null;
      at: string;
      /** G10.6: published on that site (last time Leadhood looked), and its address there. */
      published?: boolean;
      link?: string | null;
      checkedAt?: string;
      /** G10.6: SEO fields that went over last time. */
      seoSent?: string[];
      /** G10.6: photos in that site's media library (not uploaded again). */
      media?: Record<string, { id: number; url: string }>;
      /**
       * G11.5: the post came from that site (brought in, not written in Leadhood), and a hash of
       * its text as brought in: while the text is unchanged, updates leave the site's text alone.
       */
      imported?: boolean;
      importedText?: string;
    };

export interface SitePostAi {
  source: string;
  idea: string;
  target: string;
  language: string;
  outline: string[];
  /** CRM facts the draft cites (label shown to the owner). */
  facts: { id: string; label: string }[];
  fillIns: string[];
  stockPhrases: string[];
  createdAt: string;
}

/** G10.3: a writer of the business's blog: name, role, short bio and photo (E-E-A-T). */
export const siteAuthors = pgTable(
  'site_authors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    jobTitle: varchar('job_title', { length: 120 }),
    bio: varchar('bio', { length: 600 }),
    /** A marketing-library photo. */
    photoMaterialId: uuid('photo_material_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('site_authors_org_idx').on(table.organizationId)],
);

export const sitePosts = pgTable(
  'site_posts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: varchar('slug', { length: 120 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    excerpt: varchar('excerpt', { length: 400 }),
    /** Cleaned (sanitised) HTML, as served. */
    bodyHtml: text('body_html').notNull().default(''),
    /** The editor's own document, to edit it again. */
    bodyJson: jsonb('body_json').$type<Record<string, unknown>>(),
    /** A marketing-library photo. */
    coverMaterialId: uuid('cover_material_id'),
    /** G10.1: the cover's alt text (else the photo's name). */
    coverAlt: varchar('cover_alt', { length: 300 }),
    /** G10.5: a shared preview link (random key) and until when it works. */
    previewKey: varchar('preview_key', { length: 40 }),
    previewUntil: timestamp('preview_until', { withTimezone: true }),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    authorName: varchar('author_name', { length: 120 }),
    /** G10.3: the author's profile (photo, bio), shown with the post. */
    authorId: uuid('author_id').references(() => siteAuthors.id, {
      onDelete: 'set null',
    }),
    /** G10.3: the post's primary category (tags stay as well). */
    category: varchar('category', { length: 60 }),
    /** G10.3: show a table of contents made from the headings. */
    showToc: boolean('show_toc').notNull().default(false),
    status: varchar('status', { length: 16 })
      .$type<'draft' | 'published'>()
      .notNull()
      .default('draft'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    seo: jsonb('seo').$type<PostSeo>().notNull().default({}),
    /** Its tracked WhatsApp link (G1), made when first published. */
    linkId: uuid('link_id').references(() => marketingLinks.id, {
      onDelete: 'set null',
    }),
    words: integer('words').notNull().default(0),
    /** G9.2: how an AI draft was made (null = written by hand). */
    ai: jsonb('ai').$type<SitePostAi>(),
    /** G9.3: the day a draft is planned to go out (content calendar). */
    plannedFor: date('planned_for', { mode: 'string' }),
    /** Where the post was shared: social post drafts (G9.3), drafts on the business's own site (G9.7). */
    shared: jsonb('shared').$type<SitePostShare[]>().notNull().default([]),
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
    uniqueIndex('site_posts_org_slug_uq').on(table.organizationId, table.slug),
    index('site_posts_org_published_idx').on(
      table.organizationId,
      table.status,
      table.publishedAt,
    ),
  ],
);

/** G10.3: an earlier version of a post (saved on each save, at most one per 10 minutes). */
export const sitePostRevisions = pgTable(
  'site_post_revisions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    postId: uuid('post_id')
      .notNull()
      .references(() => sitePosts.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 200 }).notNull(),
    excerpt: varchar('excerpt', { length: 400 }),
    bodyHtml: text('body_html').notNull().default(''),
    bodyJson: jsonb('body_json').$type<Record<string, unknown>>(),
    words: integer('words').notNull().default(0),
    /** autosave | save | publish | restore */
    reason: varchar('reason', { length: 16 }).notNull().default('save'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** When this version started; saves within 10 minutes update it (updatedAt). */
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('site_post_revisions_post_idx').on(table.postId, table.createdAt),
  ],
);

/** G9.4: an old address of the site that sends visitors on to a new one (301). */
export const siteRedirects = pgTable(
  'site_redirects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fromPath: varchar('from_path', { length: 300 }).notNull(),
    toPath: varchar('to_path', { length: 300 }).notNull(),
    source: varchar('source', { length: 16 })
      .$type<'manual' | 'import'>()
      .notNull()
      .default('manual'),
    hits: integer('hits').notNull().default(0),
    lastHitAt: timestamp('last_hit_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('site_redirects_site_from_uq').on(table.siteId, table.fromPath),
    index('site_redirects_org_idx').on(table.organizationId),
  ],
);

/** G9.4: addresses visitors asked for that don't exist (counted, capped per site). */
export const siteNotFound = pgTable(
  'site_not_found',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    path: varchar('path', { length: 300 }).notNull(),
    hits: integer('hits').notNull().default(1),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('site_not_found_site_path_uq').on(table.siteId, table.path),
  ],
);

/**
 * G9.5: a local page ("Statuario marble in Jaipur", or the business in a city) for a city the
 * business serves. Shows real CRM numbers and the owner's own words; a person publishes it, and
 * it stays out of Google until it has enough content of its own.
 */
export const siteLocalPages = pgTable(
  'site_local_pages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    city: varchar('city', { length: 80 }).notNull(),
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    slug: varchar('slug', { length: 160 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    /** The owner's own words about this city (what they do there, how it works). */
    intro: text('intro').notNull().default(''),
    /** Jobs, sites or customers in this city, in the owner's words. */
    localWork: text('local_work').notNull().default(''),
    deliveryNote: text('delivery_note').notNull().default(''),
    faqs: jsonb('faqs')
      .$type<{ q: string; a: string }[]>()
      .notNull()
      .default([]),
    status: varchar('status', { length: 16 })
      .$type<'draft' | 'published'>()
      .notNull()
      .default('draft'),
    linkId: uuid('link_id').references(() => marketingLinks.id, {
      onDelete: 'set null',
    }),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('site_local_pages_site_slug_uq').on(table.siteId, table.slug),
    index('site_local_pages_org_idx').on(table.organizationId, table.status),
  ],
);

/** G12.4: where a question the business tracks in AI answers came from. */
export type AiQuestionSource = 'owner' | 'inbox' | 'search' | 'suggested';

/** A web page an AI answer cited (its title is usually the site's domain). */
export interface AiAnswerSource {
  title: string;
  url: string;
  /** The cited site's domain (from the title, or the link). */
  domain: string;
}

/**
 * G12.4: a question a customer might ask an AI assistant, which the business wants to be the
 * answer to ("best marble supplier in Jaipur"). Up to 20 active per business; asked every week.
 */
export const aiVisibilityQuestions = pgTable(
  'ai_visibility_questions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    question: varchar('question', { length: 300 }).notNull(),
    source: varchar('source', { length: 16 })
      .$type<AiQuestionSource>()
      .notNull()
      .default('owner'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('ai_visibility_questions_org_q_uq').on(
      table.organizationId,
      table.question,
    ),
  ],
);

/**
 * G12.4: one asking of a question to an AI engine with live web search (Gemini with Google
 * Search for now): whether the business was named, where among the businesses named, whether
 * its website was cited, the other businesses named, and the sites cited.
 */
export const aiVisibilityChecks = pgTable(
  'ai_visibility_checks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => aiVisibilityQuestions.id, { onDelete: 'cascade' }),
    /** The question as it was asked (kept if the question is removed later). */
    question: varchar('question', { length: 300 }).notNull(),
    engine: varchar('engine', { length: 16 }).notNull().default('gemini'),
    checkedAt: timestamp('checked_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    mentioned: boolean('mentioned').notNull().default(false),
    /** 1 = named first among the businesses in the answer; null = not named. */
    rank: integer('rank'),
    cited: boolean('cited').notNull().default(false),
    competitors: jsonb('competitors').$type<string[]>().notNull().default([]),
    sources: jsonb('sources').$type<AiAnswerSource[]>().notNull().default([]),
    /** The answer, shortened (to show what the AI said). */
    answer: text('answer'),
    /** Why the question could not be asked (no answer, budget used up). */
    error: varchar('error', { length: 300 }),
  },
  (table) => [
    index('ai_visibility_checks_org_idx').on(
      table.organizationId,
      table.checkedAt,
    ),
    index('ai_visibility_checks_q_idx').on(table.questionId, table.checkedAt),
  ],
);

/** G12.6: what checking a listing found (the business's name, phone and city on the page). */
export interface ListingCheck {
  checkedAt: string;
  /** The page could be read (many directories turn automated visitors away). */
  reachable: boolean;
  httpStatus: number;
  /** null = not checked (the business has no such detail to compare). */
  name: boolean | null;
  phone: boolean | null;
  city: boolean | null;
}

/**
 * G12.6: the business on a site AI answers read: Google Business Profile, JustDial, IndiaMART,
 * a site AI cited for its questions… The owner adds the profile link and marks it listed (or
 * not needed); Leadhood checks the name, phone and city on it match.
 */
export const aiPresenceListings = pgTable(
  'ai_presence_listings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** A known listing site ('google', 'justdial'…) or a cited site's domain. */
    site: varchar('site', { length: 120 }).notNull(),
    url: varchar('url', { length: 500 }),
    status: varchar('status', { length: 16 })
      .$type<'todo' | 'listed' | 'skip'>()
      .notNull()
      .default('todo'),
    check: jsonb('check').$type<ListingCheck | null>(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('ai_presence_listings_org_site_uq').on(
      table.organizationId,
      table.site,
    ),
  ],
);
