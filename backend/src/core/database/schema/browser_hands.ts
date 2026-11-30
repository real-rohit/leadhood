import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { captureDatasets } from './capture_runs.js';

/**
 * WS8 "Browser hands" (docs/extension/ws8-browser-hands-plan.md §3). Migration 0315, additive.
 * Status / kind / reason columns are plain varchar; their value sets live in
 * `modules/ai-employees/device/device.constants.ts` (the schema never imports from a module).
 */

const tz = (name: string) => timestamp(name, { withTimezone: true });
const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });

/** One Chrome profile a member paired (a non-extractable P-256 key lives in its IndexedDB). */
export const browserDevices = pgTable(
  'browser_devices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    apiKeyId: uuid('api_key_id'),
    name: varchar('name', { length: 80 }).notNull(),
    /** P-256 public JWK {kty, crv, x, y}. */
    publicKey: jsonb('public_key').$type<Record<string, string>>().notNull(),
    /** RFC 7638 thumbprint, base64url. */
    keyThumbprint: varchar('key_thumbprint', { length: 64 }).notNull(),
    extVersion: varchar('ext_version', { length: 20 }).notNull(),
    /** {debugger: bool, sidePanel: bool} */
    capabilities: jsonb('capabilities')
      .$type<Record<string, boolean>>()
      .default({})
      .notNull(),
    /** Reported by the extension; informational only. */
    grantedOrigins: jsonb('granted_origins')
      .$type<string[]>()
      .default([])
      .notNull(),
    lastSeenAt: tz('last_seen_at'),
    lastPullAt: tz('last_pull_at'),
    revokedAt: tz('revoked_at'),
    revokedBy: uuid('revoked_by'),
    /** web_disconnect | extension_disconnect | replaced | member_removed | member_blocked | stop_all */
    revokeReason: varchar('revoke_reason', { length: 40 }),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('browser_devices_thumbprint_uq').on(t.keyThumbprint),
    index('browser_devices_user_idx')
      .on(t.organizationId, t.userId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

/** An attended session: started by a local click in the side panel, 30 minutes per click. */
export const browserSessions = pgTable(
  'browser_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => browserDevices.id, { onDelete: 'cascade' }),
    startOrigin: text('start_origin'),
    startedAt: tz('started_at').defaultNow().notNull(),
    lastClickAt: tz('last_click_at').defaultNow().notNull(),
    panelSeenAt: tz('panel_seen_at'),
    endedAt: tz('ended_at'),
    /** closed | timeout | stopped | stop_all | revoked | offline | signed_out */
    endReason: varchar('end_reason', { length: 20 }),
  },
  (t) => [
    index('browser_sessions_live_idx')
      .on(t.deviceId)
      .where(sql`${t.endedAt} IS NULL`),
  ],
);

/** A panel task; its id is the v2 run's trigger_id (one run per task). */
export const browserTasks = pgTable(
  'browser_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    /** Whose browser. */
    userId: uuid('user_id').notNull(),
    sessionId: uuid('session_id').references(() => browserSessions.id, {
      onDelete: 'set null',
    }),
    requestedByUserId: uuid('requested_by_user_id'),
    /** extension | assistant | mcp_key | webmcp | ai_employee | human */
    requestedByKind: varchar('requested_by_kind', { length: 16 }).notNull(),
    goal: text('goal').notNull(),
    startUrl: text('start_url'),
    /** awaiting_start | running | done | failed | stopped | declined | expired */
    status: varchar('status', { length: 16 })
      .default('awaiting_start')
      .notNull(),
    runId: uuid('run_id'),
    resultText: text('result_text'),
    /** awaiting_start expires after 1 h. */
    expiresAt: tz('expires_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    finishedAt: tz('finished_at'),
  },
  (t) => [
    index('browser_tasks_user_idx').on(t.organizationId, t.userId, t.createdAt),
    uniqueIndex('browser_tasks_run_uq')
      .on(t.runId)
      .where(sql`${t.runId} IS NOT NULL`),
  ],
);

/** One command for one device; pulled over HTTP, answered once (idem_key). */
export const browserCommands = pgTable(
  'browser_commands',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => browserDevices.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id'),
    runId: uuid('run_id'),
    stepNo: integer('step_no'),
    callIdx: integer('call_idx'),
    /** stepIdemKey(runId,stepNo,callIdx) | 'probe:'+stepKey | 'ctl:'+uuid */
    idemKey: text('idem_key').notNull(),
    /** tool | probe | control | lookup | schedule (scheduled capture read, idem key 'sched:'+runId+':'+i) */
    kind: varchar('kind', { length: 8 }).notNull(),
    tool: varchar('tool', { length: 40 }),
    /** Redacted: typed text over 200 chars truncated, secrets stripped. */
    args: jsonb('args').$type<Record<string, unknown>>().default({}).notNull(),
    /** {tabId, origin} */
    target: jsonb('target')
      .$type<{ tabId?: number; origin?: string }>()
      .default({})
      .notNull(),
    holdId: uuid('hold_id'),
    expectedFp: varchar('expected_fp', { length: 64 }),
    expectedSnap: varchar('expected_snap', { length: 64 }),
    /** queued | leased | done | failed | cancelled | expired | lost */
    status: varchar('status', { length: 12 }).default('queued').notNull(),
    attempts: smallint('attempts').default(0).notNull(),
    leaseUntil: tz('lease_until'),
    /** Trimmed to 64 KB, secrets stripped. */
    result: jsonb('result').$type<unknown>(),
    resultHash: varchar('result_hash', { length: 64 }),
    /** offline | timeout | blocked_origin | stopped | failed | stale | unattended | guide_only | needs_approval | origin_mismatch | lost */
    error: varchar('error', { length: 24 }),
    message: text('message'),
    screenshotId: uuid('screenshot_id'),
    createdAt: tz('created_at').defaultNow().notNull(),
    leasedAt: tz('leased_at'),
    finishedAt: tz('finished_at'),
    expiresAt: tz('expires_at').notNull(),
  },
  (t) => [
    uniqueIndex('browser_commands_idem_uq').on(t.idemKey),
    index('browser_commands_queue_idx')
      .on(t.deviceId, t.createdAt)
      .where(sql`${t.status} = 'queued'`),
    index('browser_commands_lease_idx')
      .on(t.leaseUntil)
      .where(sql`${t.status} = 'leased'`),
    index('browser_commands_run_idx')
      .on(t.runId, t.stepNo)
      .where(sql`${t.runId} IS NOT NULL`),
  ],
);

/** A blurred JPEG of a step, in R2 for 30 days; the journal keeps only its key and hash. */
export const browserScreenshots = pgTable(
  'browser_screenshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id'),
    commandIdemKey: text('command_idem_key'),
    r2Key: text('r2_key').notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    bytes: integer('bytes').notNull(),
    width: smallint('width'),
    height: smallint('height'),
    blurredFields: smallint('blurred_fields').default(0).notNull(),
    origin: text('origin'),
    createdAt: tz('created_at').defaultNow().notNull(),
    /** created_at + 30 days */
    expiresAt: tz('expires_at').notNull(),
    deletedAt: tz('deleted_at'),
  },
  (t) => [
    index('browser_screenshots_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.deletedAt} IS NULL`),
    index('browser_screenshots_user_idx').on(t.organizationId, t.userId),
  ],
);

/** Phone lookup over a data set, run by the person's browser (no model, read-only, fixed sources). */
export const browserLookupJobs = pgTable(
  'browser_lookup_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    /** Whose browser runs it. */
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id').references(() => browserDevices.id, {
      onDelete: 'set null',
    }),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => captureDatasets.id, { onDelete: 'cascade' }),
    nameColumn: varchar('name_column', { length: 40 }).notNull(),
    cityColumn: varchar('city_column', { length: 40 }),
    extraColumns: jsonb('extra_columns').$type<string[]>().default([]).notNull(),
    sources: jsonb('sources')
      .$type<string[]>()
      .default(['google', 'justdial', 'indiamart'])
      .notNull(),
    /** awaiting_start | running | paused | done | stopped | failed */
    status: varchar('status', { length: 12 })
      .default('awaiting_start')
      .notNull(),
    /** challenge | daily_cap | quiet_hours | device_offline | person */
    pauseReason: varchar('pause_reason', { length: 24 }),
    perDay: smallint('per_day').default(150).notNull(),
    minGapSec: smallint('min_gap_sec').default(75).notNull(),
    limitRows: integer('limit_rows'),
    doneCount: integer('done_count').default(0).notNull(),
    foundCount: integer('found_count').default(0).notNull(),
    failedCount: integer('failed_count').default(0).notNull(),
    leasedRowId: uuid('leased_row_id'),
    leaseUntil: tz('lease_until'),
    nextAt: tz('next_at'),
    /** The IST day `dayDone` counts (daily cap). */
    dayDate: date('day_date', { mode: 'string' }),
    dayDone: smallint('day_done').default(0).notNull(),
    startedBy: uuid('started_by'),
    requestedByKind: varchar('requested_by_kind', { length: 16 }),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
    finishedAt: tz('finished_at'),
  },
  (t) => [
    index('browser_lookup_jobs_live_idx')
      .on(t.deviceId, t.status)
      .where(sql`${t.status} IN ('running','paused')`),
  ],
);

export type BrowserDevice = typeof browserDevices.$inferSelect;
export type BrowserSession = typeof browserSessions.$inferSelect;
export type BrowserTask = typeof browserTasks.$inferSelect;
export type BrowserCommand = typeof browserCommands.$inferSelect;
export type BrowserScreenshot = typeof browserScreenshots.$inferSelect;
export type BrowserLookupJob = typeof browserLookupJobs.$inferSelect;
