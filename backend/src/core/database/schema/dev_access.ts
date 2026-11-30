import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/**
 * Passkeys (WebAuthn) a person saved for signing in to Leadhood and for confirming the developer
 * setup. One row per credential. `rpId` is the domain it was made on (ventaiq.ai, ventaiq.si…):
 * a passkey only works on the domain it was made on.
 */
export const userPasskeys = pgTable(
  'user_passkeys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** base64url credential id */
    credentialId: text('credential_id').notNull(),
    /** base64url COSE public key */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: jsonb('transports').$type<string[]>().notNull().default([]),
    rpId: varchar('rp_id', { length: 255 }).notNull(),
    name: varchar('name', { length: 120 }).notNull().default('Passkey'),
    deviceType: varchar('device_type', { length: 32 }),
    backedUp: boolean('backed_up').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('user_passkeys_credential_uq').on(t.credentialId),
    index('user_passkeys_user_idx').on(t.userId),
  ],
);

/**
 * Developers of Leadhood: members of the Leadhood workspace that a super admin marked as developers.
 * Only they can approve the dev setup script and get prod SSH. `removedAt` set = access removed.
 */
export const developers = pgTable('developers', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  markedBy: uuid('marked_by'),
  markedAt: timestamp('marked_at', { withTimezone: true }).defaultNow().notNull(),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  removedBy: uuid('removed_by'),
  /** none | requested | invited | active | remove_pending | removed (Coolify has no invite API: a checklist). */
  coolifyStatus: varchar('coolify_status', { length: 24 }).notNull().default('none'),
  coolifyUpdatedAt: timestamp('coolify_updated_at', { withTimezone: true }),
});

/** Public SSH keys developers uploaded; the prod host syncs the live ones into authorized_keys. */
export const devSshKeys = pgTable(
  'dev_ssh_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** "ssh-ed25519 AAAA…" (type + key only; the comment is kept apart) */
    publicKey: text('public_key').notNull(),
    /** SHA256:… like `ssh-keygen -lf` */
    fingerprint: varchar('fingerprint', { length: 80 }).notNull(),
    comment: varchar('comment', { length: 200 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    /** Last time the prod host sync fetched this key. */
    lastSeenByHostAt: timestamp('last_seen_by_host_at', { withTimezone: true }),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: uuid('removed_by'),
  },
  (t) => [index('dev_ssh_keys_user_idx').on(t.userId), index('dev_ssh_keys_fp_idx').on(t.fingerprint)],
);

/** Device-code sign-in for `scripts/dev/dev-setup.sh` (like `gh auth login`). */
export const devDeviceCodes = pgTable(
  'dev_device_codes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** sha256 of the secret the script polls with */
    deviceCodeHash: varchar('device_code_hash', { length: 64 }).notNull(),
    /** What the developer sees and types: ABCD-EFGH */
    userCode: varchar('user_code', { length: 16 }).notNull(),
    /** pending | approved | denied | used | revoked | no_passkey */
    status: varchar('status', { length: 16 }).notNull().default('pending'),
    userId: uuid('user_id'),
    clientInfo: jsonb('client_info').$type<Record<string, string>>().notNull().default({}),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('dev_device_codes_hash_uq').on(t.deviceCodeHash),
    uniqueIndex('dev_device_codes_user_code_uq').on(t.userCode),
  ],
);

/** Short-lived tokens the setup script gets after the passkey approval (stored hashed). */
export const devTokens = pgTable(
  'dev_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    deviceCodeId: uuid('device_code_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('dev_tokens_hash_uq').on(t.tokenHash), index('dev_tokens_user_idx').on(t.userId)],
);

export type UserPasskey = typeof userPasskeys.$inferSelect;
export type DevSshKey = typeof devSshKeys.$inferSelect;
