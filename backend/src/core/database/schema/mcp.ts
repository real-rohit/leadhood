import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const mcpApiKeys = pgTable(
  'mcp_api_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 255 }).notNull(),
    clientType: varchar('client_type', { length: 32 })
      .notNull()
      .default('custom'),
    keyPrefix: varchar('key_prefix', { length: 24 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    secretEncrypted: text('secret_encrypted'),
    scopes: jsonb('scopes').$type<string[]>().notNull().default(['*']),
    /**
     * The connection also works in every other org where its user is owner or
     * admin (tools take an `organization` argument). Off = this org only.
     */
    allOrganizations: boolean('all_organizations').notNull().default(true),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** OAuth refresh token (hash) for a short-lived access token; rotated on every refresh. */
    refreshTokenHash: varchar('refresh_token_hash', { length: 64 }),
    refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('mcp_api_keys_hash_uidx').on(table.keyHash),
    index('mcp_api_keys_org_idx').on(table.organizationId),
  ],
);

export const mcpOauthClients = pgTable(
  'mcp_oauth_clients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    clientId: varchar('client_id', { length: 128 }).notNull(),
    clientSecretHash: varchar('client_secret_hash', { length: 64 }),
    clientSecretEncrypted: text('client_secret_encrypted'),
    name: varchar('name', { length: 255 }).notNull().default('MCP client'),
    redirectUris: jsonb('redirect_uris')
      .$type<string[]>()
      .notNull()
      .default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('mcp_oauth_clients_client_id_uidx').on(table.clientId),
    index('mcp_oauth_clients_org_idx').on(table.organizationId),
  ],
);

export const mcpAuditLogs = pgTable(
  'mcp_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    apiKeyId: uuid('api_key_id').references(() => mcpApiKeys.id, {
      onDelete: 'set null',
    }),
    toolName: varchar('tool_name', { length: 128 }).notNull(),
    arguments: jsonb('arguments').$type<Record<string, unknown>>(),
    success: boolean('success').notNull().default(true),
    errorMessage: text('error_message'),
    durationMs: integer('duration_ms'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('mcp_audit_logs_org_idx').on(table.organizationId),
    index('mcp_audit_logs_created_idx').on(table.createdAt),
  ],
);
