import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export type McpAppConnectionStatus = 'active' | 'needs_reconnect';

/** One tool a connected service offers, as its MCP server listed it. */
export interface McpAppToolInfo {
  name: string;
  title?: string;
  description?: string;
  /** The tool's JSON Schema for its arguments (trimmed), so callers can match argument names. */
  inputSchema?: Record<string, unknown>;
}

/**
 * The CRM's own connection to an outside MCP service (Settings → Connected Apps), e.g. HeyGen.
 * OAuth only — no API keys. One row per org per provider; the provider list lives in code
 * (modules/connected-apps/connected-apps.providers.ts).
 */
export const mcpAppConnections = pgTable(
  'mcp_app_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 32 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<McpAppConnectionStatus>()
      .notNull()
      .default('active'),
    /** Owner switch: off = nothing in the CRM may call this service. */
    enabled: boolean('enabled').notNull().default(true),
    accountName: varchar('account_name', { length: 255 }),
    accountEmail: varchar('account_email', { length: 255 }),
    /** From the service's dynamic client registration; refresh must use the same client. */
    clientId: text('client_id').notNull(),
    clientSecretEnc: text('client_secret_enc'),
    tokenEndpoint: text('token_endpoint').notNull(),
    revocationEndpoint: text('revocation_endpoint'),
    /** AES-256-GCM, see social-crypto.util.ts. */
    accessTokenEnc: text('access_token_enc'),
    refreshTokenEnc: text('refresh_token_enc'),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    scopes: text('scopes'),
    /** Provider settings (fields defined per provider in the registry). */
    settings: jsonb('settings')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    tools: jsonb('tools').$type<McpAppToolInfo[]>().notNull().default([]),
    toolsFetchedAt: timestamp('tools_fetched_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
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
    uniqueIndex('mcp_app_connections_org_provider_uq').on(
      table.organizationId,
      table.provider,
    ),
  ],
);

/** Every call the CRM made to a connected service — the card's activity log. */
export const mcpAppCalls = pgTable(
  'mcp_app_calls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 32 }).notNull(),
    /** MCP method or tool name, e.g. 'tools/list' or a tool. */
    toolName: varchar('tool_name', { length: 128 }).notNull(),
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    success: boolean('success').notNull(),
    errorMessage: text('error_message'),
    durationMs: integer('duration_ms'),
    /** What the call was for and what it cost, when the feature knows (e.g. seconds, credits). */
    details: jsonb('details')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('mcp_app_calls_org_provider_created_idx').on(
      table.organizationId,
      table.provider,
      table.createdAt,
    ),
  ],
);
