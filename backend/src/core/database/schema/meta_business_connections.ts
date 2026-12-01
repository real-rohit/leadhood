import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  text,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/** What the owner ticked in the Connect Meta wizard (ids only). */
export interface MetaSelectedAssets {
  wabas: Array<{ id: string; phoneNumberIds: string[] }>;
  pages: string[];
  instagram: string[];
  adAccounts: string[];
  catalogs: string[];
  datasets: string[];
}

/** Names for the selected ids, so screens and MCP can show them without a Graph call. */
export interface MetaAssetNames {
  businessName?: string | null;
  userName?: string | null;
  wabas?: Record<string, string>;
  phoneNumbers?: Record<string, string>;
  pages?: Record<string, string>;
  /** Instagram account id → { name, pageId } (the Page whose token serves it). */
  instagram?: Record<string, { name: string; pageId: string }>;
  adAccounts?: Record<string, string>;
  catalogs?: Record<string, string>;
  datasets?: Record<string, string>;
}

export type MetaBusinessConnectionStatus =
  | 'connected'
  | 'expiring'
  | 'invalid'
  | 'disconnected';

/**
 * One Meta login per organisation (Meta 360, WS1): the long-lived token from "Connect Meta" and
 * the assets the owner chose. Tokens are AES-GCM encrypted (social-crypto.util) and never leave
 * the server. MetaTokenService reads this first; the older per-feature tokens stay as fallback.
 */
export const metaBusinessConnections = pgTable(
  'meta_business_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    metaBusinessId: varchar('meta_business_id', { length: 64 }),
    metaUserId: varchar('meta_user_id', { length: 64 }),
    /** encryptToken(long-lived user / business-integration token). */
    accessTokenEnc: text('access_token_enc'),
    tokenType: varchar('token_type', { length: 32 }).notNull().default('user'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** encryptToken(JSON { pageId: pageToken }) for the selected Pages. */
    pageTokensEnc: text('page_tokens_enc'),
    grantedScopes: text('granted_scopes').array().notNull().default([]),
    status: varchar('status', { length: 24 })
      .$type<MetaBusinessConnectionStatus>()
      .notNull()
      .default('connected'),
    selectedAssets: jsonb('selected_assets')
      .$type<MetaSelectedAssets>()
      .notNull()
      .default({
        wabas: [],
        pages: [],
        instagram: [],
        adAccounts: [],
        catalogs: [],
        datasets: [],
      }),
    assetNames: jsonb('asset_names').$type<MetaAssetNames>().notNull().default({}),
    connectedByUserId: uuid('connected_by_user_id'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** Day (YYYY-MM-DD) the last "reconnect" notification went out, so it is sent once a day at most. */
    lastWarnedOn: varchar('last_warned_on', { length: 10 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('meta_business_connections_org_uq').on(table.organizationId),
    index('meta_business_connections_status_idx').on(table.status),
  ],
);
