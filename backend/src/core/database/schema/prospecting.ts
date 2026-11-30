import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
  integer,
  boolean,
  primaryKey,
  real,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import { encryptedToken } from './encrypted-token-column.js';

/**
 * Prospecting (docs/prospecting-pipeline-plan.md, phase 1): find people with a licensed B2B data
 * provider, find their work email, check it. Nothing is sent from here; a list can go to the
 * LinkedIn queue (a person presses Send there) or be downloaded.
 */

export type ProspectListStatus =
  | 'draft'
  | 'building'
  | 'ready'
  | 'paused'
  | 'failed';
export type ProspectStage =
  | 'found'
  | 'enriched'
  | 'verified'
  | 'no_email'
  | 'invalid'
  | 'linkedin'
  | 'skipped';
export type EmailCheckStatus = 'valid' | 'risky' | 'invalid' | 'unknown';

/** Filters for a provider people search. Only the fields set are sent. */
export interface ProspectFilters {
  titles?: string[];
  seniorities?: string[];
  locations?: string[];
  companyLocations?: string[];
  industries?: string[];
  employeeRanges?: string[];
  keywords?: string;
  companyDomains?: string[];
}

/**
 * AI research lists (docs/ai-prospect-research-plan.md): what the seller wants and the target
 * profile the AI drafted (and the owner edited).
 */
export interface ResearchBrief {
  /** The owner's words: what they sell, to whom, where. */
  goal: string;
  /** Country the buyers are in (e.g. India). */
  country: string;
  industries: string[];
  companyTypes: string[];
  /** e.g. "50-500 staff", "listed companies". */
  companySize: string;
  cities: string[];
  /** Job titles of the people who decide or buy: Head of Procurement, VP Operations… */
  buyerTitles: string[];
  keywords: string[];
  exclude: string[];
}

/** A Leadhood hunt (prospect_lists.source = 'hunt'). */
export interface HuntConfig {
  query: string;
  /** Two-letter Google country code. */
  country: string;
  maxCompanies: number;
  /** Scrapingdog credits one run may spend. */
  creditBudget: number;
  /** The agent's closing summary of the last run. */
  summary?: string | null;
  /** Credits the last run spent (live calls only). */
  lastCredits?: number;
  lastCalls?: number;
  /** Set when the hunt is one of the cached demo hunts. */
  demo?: boolean;
}

/** Per-org keys and choices. Keys are the org's own (Apollo, ZeroBounce): the org pays the provider. */
export const prospectingSettings = pgTable('prospecting_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' })
    .unique(),
  /** Encrypted at rest; never returned to the browser (only "set" + the last 4 characters). */
  apolloApiKey: encryptedToken('apollo_api_key'),
  /** zerobounce | none (none = trust the data provider's own email status). */
  verifier: varchar('verifier', { length: 20 }).notNull().default('none'),
  verifierApiKey: encryptedToken('verifier_api_key'),
  /** Keep catch-all ("risky") addresses as usable. Off by default. */
  allowRisky: boolean('allow_risky').notNull().default(false),
  /** Leadhood: the org's Scrapingdog key (encrypted). Empty = the SCRAPINGDOG_API_KEY env var. */
  scrapingdogApiKey: encryptedToken('scrapingdog_api_key'),
  /** Leadhood openers: watch (no openers) | approve (default: each one waits for a person) | auto (approved up to the daily cap). */
  outreachMode: varchar('outreach_mode', { length: 10 }).notNull().default('approve'),
  autoDailyCap: integer('auto_daily_cap').notNull().default(20),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const prospectLists = pgTable(
  'prospect_lists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    /** apollo (search) | linkedin (filled from LinkedIn search pages with the extension; nothing to buy) | research (AI web research) */
    source: varchar('source', { length: 20 }).notNull().default('apollo'),
    filters: jsonb('filters').$type<ProspectFilters>().notNull().default({}),
    /** research lists: the goal and the target profile. */
    brief: jsonb('brief').$type<ResearchBrief | null>(),
    /** Leadhood hunts: the plain-English hunt, Google country, limits, and the last run's result. */
    hunt: jsonb('hunt').$type<HuntConfig | null>(),
    /** Most people this list may take: the spending cap (one enrichment each). */
    maxPeople: integer('max_people').notNull().default(100),
    status: varchar('status', { length: 12 })
      .$type<ProspectListStatus>()
      .notNull()
      .default('draft'),
    /** What the last preview said matched, for the screen. */
    matchedTotal: integer('matched_total'),
    /** research lists: discover (search for companies) | people (find decision makers at approved ones). */
    phase: varchar('phase', { length: 12 }).notNull().default('discover'),
    /** Next provider search page to read. */
    nextPage: integer('next_page').notNull().default(1),
    /** Set on every start / resume; a queued step with another run id stops (one chain per list). */
    runId: uuid('run_id'),
    /** Provider calls made for this list (search pages are free; enrichments and checks are not). */
    enrichCalls: integer('enrich_calls').notNull().default(0),
    verifyCalls: integer('verify_calls').notNull().default(0),
    lastError: text('last_error'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('prospect_lists_org_idx').on(table.organizationId, table.createdAt)],
);

export const prospects = pgTable(
  'prospects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => prospectLists.id, { onDelete: 'cascade' }),
    /** The provider's id for the person, so a page read twice adds nobody twice. */
    providerRef: varchar('provider_ref', { length: 64 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    title: varchar('title', { length: 300 }),
    company: varchar('company', { length: 300 }),
    companyDomain: varchar('company_domain', { length: 200 }),
    city: varchar('city', { length: 120 }),
    country: varchar('country', { length: 80 }),
    profileUrl: text('profile_url'),
    email: varchar('email', { length: 320 }),
    /** valid | risky | invalid | unknown */
    emailStatus: varchar('email_status', { length: 10 }).$type<EmailCheckStatus>(),
    emailCheckedAt: timestamp('email_checked_at', { withTimezone: true }),
    /** provider (Apollo) | website (published on the company site) | guess (name pattern, domain takes mail) | linkedin (the person's own Contact info, shared with connections) */
    emailSource: varchar('email_source', { length: 12 }),
    /** The company's general address from its website (info@, sales@), kept apart from the person's. */
    companyEmail: varchar('company_email', { length: 320 }),
    /** When the free email finder last tried this person (it does not try again on its own). */
    emailTriedAt: timestamp('email_tried_at', { withTimezone: true }),
    stage: varchar('stage', { length: 12 }).$type<ProspectStage>().notNull().default('found'),
    sentToLinkedinAt: timestamp('sent_to_linkedin_at', { withTimezone: true }),
    /** apollo (search + enrichment) | linkedin (saved from a LinkedIn search page by a person, with the extension). */
    source: varchar('source', { length: 12 }).notNull().default('apollo'),
    /** research lists: the company this person works at, and how well their title matches the buyer titles (0–100). */
    companyId: uuid('company_id').references(() => prospectCompanies.id, { onDelete: 'cascade' }),
    roleMatch: integer('role_match'),
    /** The page this person was found on (their company's site, or a web page found by search). */
    sourceUrl: text('source_url'),
    /** research lists (R4): the AI's personal first line for a cold email, from what research found ({{opener}}); '' = tried, none. */
    opener: text('opener'),
    /** Leadhood: the signal the opener cites, and the approval state (draft | approved | rejected | sent). */
    openerSignalId: uuid('opener_signal_id'),
    outreachStatus: varchar('outreach_status', { length: 10 }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** When they replied to a cold email, and the lead the reply became. */
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** Who saved it (LinkedIn saves count against that person's daily limit). */
    addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prospects_list_ref_uidx').on(table.listId, table.providerRef),
    index('prospects_list_stage_idx').on(table.listId, table.stage),
    index('prospects_org_email_idx')
      .on(table.organizationId, sql`lower(${table.email})`)
      .where(sql`email IS NOT NULL`),
  ],
);

export type ResearchCompanyStatus = 'found' | 'approved' | 'rejected' | 'researched';

/** A company the AI found for a research list, with why it fits and the pages it is based on. */
export const prospectCompanies = pgTable(
  'prospect_companies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => prospectLists.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 300 }).notNull(),
    /** Lower-case name without legal words: one row per company in a list. */
    nameKey: varchar('name_key', { length: 300 }).notNull(),
    domain: varchar('domain', { length: 200 }),
    city: varchar('city', { length: 120 }),
    country: varchar('country', { length: 80 }),
    industry: varchar('industry', { length: 200 }),
    /** 0–100: how well it matches the target profile, by the AI. */
    fitScore: integer('fit_score').notNull().default(0),
    fitReason: text('fit_reason'),
    /** The web pages the company was found on. */
    evidence: jsonb('evidence').$type<Array<{ title: string; url: string }>>().notNull().default([]),
    status: varchar('status', { length: 12 }).$type<ResearchCompanyStatus>().notNull().default('found'),
    /** The company's buying contact (purchase@, procurement@) and general address, when found. */
    purchaseEmail: varchar('purchase_email', { length: 320 }),
    generalEmail: varchar('general_email', { length: 320 }),
    /** The phone number the company's website gives (R3). */
    phone: varchar('phone', { length: 40 }),
    /** Leadhood: 0–100 from the stored signals (prospect_signals). */
    intentScore: integer('intent_score').notNull().default(0),
    website: text('website'),
    rating: real('rating'),
    reviewCount: integer('review_count'),
    address: text('address'),
    /** Google Maps data_id (for reviews) and LinkedIn company id (for the profile). */
    mapsDataId: varchar('maps_data_id', { length: 120 }),
    linkedinId: varchar('linkedin_id', { length: 200 }),
    companySize: varchar('company_size', { length: 80 }),
    /** Website audit facts. */
    audit: jsonb('audit').$type<Record<string, unknown> | null>(),
    /** Run that first found it (a monitor run alerts only on companies new in that run). */
    firstRunId: uuid('first_run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prospect_companies_list_name_uidx').on(table.listId, table.nameKey),
    index('prospect_companies_list_status_idx').on(table.listId, table.status, table.fitScore),
  ],
);

/** Email check results per org, so the same email is never paid for twice within 90 days. */
export const emailVerifications = pgTable(
  'email_verifications',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Lower case. */
    email: varchar('email', { length: 320 }).notNull(),
    status: varchar('status', { length: 10 }).$type<EmailCheckStatus>().notNull(),
    provider: varchar('provider', { length: 20 }).notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.email] })],
);
