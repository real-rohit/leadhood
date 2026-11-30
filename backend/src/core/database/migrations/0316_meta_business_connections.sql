-- 0316: Meta 360 WS1 — one Meta connection per organisation (meta-360/PLAN.md). Additive only.
-- Tokens are stored AES-GCM encrypted by the app (social-crypto.util), never in plain text.
CREATE TABLE IF NOT EXISTS "meta_business_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "meta_business_id" varchar(64),
  "meta_user_id" varchar(64),
  "access_token_enc" text,
  "token_type" varchar(32) DEFAULT 'user' NOT NULL,          -- user | business_integration
  "expires_at" timestamp with time zone,                     -- null = does not expire
  "page_tokens_enc" text,                                    -- encrypted JSON { pageId: pageToken }
  "granted_scopes" text[] DEFAULT '{}'::text[] NOT NULL,
  "status" varchar(24) DEFAULT 'connected' NOT NULL,         -- connected | expiring | invalid | disconnected
  "selected_assets" jsonb DEFAULT '{"wabas":[],"pages":[],"instagram":[],"adAccounts":[],"catalogs":[],"datasets":[]}'::jsonb NOT NULL,
  "asset_names" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "connected_by_user_id" uuid,
  "last_checked_at" timestamp with time zone,
  "last_error" text,
  "last_warned_on" varchar(10),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_business_connections_org_uq" ON "meta_business_connections" ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_business_connections_status_idx" ON "meta_business_connections" ("status");
