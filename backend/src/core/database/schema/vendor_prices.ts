import { pgTable, uuid, varchar, text, timestamp, jsonb, index, uniqueIndex, numeric, integer } from 'drizzle-orm/pg-core';

/**
 * Live vendor prices (migration 0386, System Console → AI platform → Vendor prices). One row per
 * model we use (from ai_usage_logs) or per vendor without a price feed (kind = manual). Written by
 * the daily price sync; cost functions read it through an in-memory cache (vendor-price-overlay).
 */
export const vendorLivePrices = pgTable(
  'vendor_live_prices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** "claude:claude-haiku-5-5", "gemini:veo-3.1-fast-generate-preview", "manual:elevenlabs" */
    key: varchar('key', { length: 200 }).notNull(),
    vendor: varchar('vendor', { length: 32 }).notNull(),
    model: varchar('model', { length: 160 }).notNull(),
    /** tokens | embedding | media | manual */
    kind: varchar('kind', { length: 16 }).notNull(),
    /** same | raised | lowered | pending_lower | rejected | not_in_feed | manual */
    status: varchar('status', { length: 20 }).notNull(),
    /** Feed price in our units (USD per 1M tokens, or usdPerSecond / usdPerCall). */
    live: jsonb('live').$type<Record<string, number> | null>(),
    /** Our price when the row was written (System Console override, else the hardcoded default). */
    base: jsonb('base').$type<Record<string, number>>().notNull().default({}),
    /** What is billed now under the safety rules. */
    effective: jsonb('effective').$type<Record<string, number>>().notNull().default({}),
    /** litellm | openrouter | manual */
    source: varchar('source', { length: 32 }),
    sourceModel: varchar('source_model', { length: 200 }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    /** Live rates a super admin approved: lets a cut bigger than the tolerance through. */
    approved: jsonb('approved').$type<Record<string, number> | null>(),
    approvedBy: uuid('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** Prices without a feed: last time a super admin checked the vendor's price page. */
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by'),
    note: text('note'),
    /** priceAlertFingerprint of the last alert sent for this row (no repeat for the same change). */
    alertedFingerprint: varchar('alerted_fingerprint', { length: 400 }),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('vendor_live_prices_key_uq').on(t.key), index('vendor_live_prices_status_idx').on(t.status)],
);

export type VendorLivePrice = typeof vendorLivePrices.$inferSelect;

/**
 * Daily vendor account snapshots (migration 0387, Vendor prices → Balance checks). One row per vendor
 * per UTC day: the vendor's balance / usage read with our platform key, what our ai_usage_logs say we
 * spent there in the same window, and the drift. Written by the daily price sync.
 */
export const vendorAccountSnapshots = pgTable(
  'vendor_account_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendor: varchar('vendor', { length: 32 }).notNull(),
    /** UTC day of the reading (YYYY-MM-DD). */
    day: varchar('day', { length: 10 }).notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    windowFrom: timestamp('window_from', { withTimezone: true }),
    windowTo: timestamp('window_to', { withTimezone: true }),
    balance: numeric('balance', { precision: 20, scale: 6 }),
    /** usd | credits | characters | units */
    balanceUnit: varchar('balance_unit', { length: 16 }),
    vendorUnits: numeric('vendor_units', { precision: 20, scale: 6 }),
    vendorUnit: varchar('vendor_unit', { length: 16 }),
    vendorUsd: numeric('vendor_usd', { precision: 14, scale: 6 }),
    expectedUnits: numeric('expected_units', { precision: 20, scale: 6 }),
    loggedUsd: numeric('logged_usd', { precision: 14, scale: 6 }).notNull().default('0'),
    loggedCalls: integer('logged_calls').notNull().default(0),
    /** ok | higher | lower | untracked | baseline | topup | no_usage | error */
    status: varchar('status', { length: 16 }).notNull(),
    driftPct: numeric('drift_pct', { precision: 12, scale: 2 }),
    factor: numeric('factor', { precision: 12, scale: 4 }),
    unitsPerUsd: numeric('units_per_usd', { precision: 20, scale: 6 }),
    implied: jsonb('implied').$type<Record<string, number> | null>(),
    detail: jsonb('detail').$type<Record<string, unknown> | null>(),
    error: text('error'),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('vendor_account_snapshots_vendor_day_uq').on(t.vendor, t.day),
    index('vendor_account_snapshots_taken_idx').on(t.vendor, t.takenAt),
  ],
);

export type VendorAccountSnapshot = typeof vendorAccountSnapshots.$inferSelect;
