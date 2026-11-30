import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  jsonb,
  boolean,
  index,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

/**
 * Super Admin gate (plan 9.3): an allowed owner/admin of the Leadhood org unlocks a short
 * Super Admin session with a PIN and/or a WhatsApp OTP. Settings and the PIN hash live in
 * platform_settings (key `superAdminGate`); these tables hold the sessions, codes, lockouts
 * and the audit log.
 */

/** One unlocked Super Admin session. The browser tab holds the token; only its hash is stored. */
export const superAdminElevations = pgTable(
  'super_admin_elevations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The org the gate was opened from. */
    organizationId: uuid('organization_id'),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    /** pin | otp | pin_otp */
    method: varchar('method', { length: 16 }).notNull(),
    /**
     * web = this browser tab (token in the tab); mcp = the person's own MCP (AI) connections, for
     * the same time. An MCP session is bound to the person, not to the org its key was made in.
     */
    channel: varchar('channel', { length: 8 }).notNull().default('web'),
    /** Hash of the browser's user agent: the token works only in the browser that unlocked it. */
    userAgentHash: varchar('user_agent_hash', { length: 128 }),
    ip: varchar('ip', { length: 64 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('super_admin_elevations_token_idx').on(table.tokenHash),
    index('super_admin_elevations_user_idx').on(table.userId, table.expiresAt),
  ],
);

/** Every unlock attempt, OTP request, exit and every action taken while unlocked. */
export const superAdminGateAudit = pgTable(
  'super_admin_gate_audit',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id'),
    organizationId: uuid('organization_id'),
    elevationId: uuid('elevation_id'),
    /**
     * unlock_ok | unlock_failed | locked_out | otp_sent | otp_failed | exit | expired_use |
     * action | pin_set | pin_cleared | settings_changed
     */
    event: varchar('event', { length: 32 }).notNull(),
    httpMethod: varchar('http_method', { length: 8 }),
    path: varchar('path', { length: 512 }),
    ok: boolean('ok').notNull().default(true),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('super_admin_gate_audit_created_idx').on(table.createdAt),
    index('super_admin_gate_audit_user_idx').on(table.userId, table.createdAt),
  ],
);

/** Wrong tries per user: 5 wrong tries lock the gate; each new lock lasts longer. */
export const superAdminGateAttempts = pgTable('super_admin_gate_attempts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  failedCount: integer('failed_count').notNull().default(0),
  lockCount: integer('lock_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** WhatsApp OTP codes for the gate (6 digits, 5 minutes, single use). */
export const superAdminGateOtps = pgTable(
  'super_admin_gate_otps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: varchar('code_hash', { length: 128 }).notNull(),
    /** Last 4 digits only, for the audit log and the dialog. */
    sentToHint: varchar('sent_to_hint', { length: 16 }),
    whatsappInstanceId: uuid('whatsapp_instance_id'),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('super_admin_gate_otps_user_idx').on(table.userId, table.createdAt)],
);
