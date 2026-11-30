-- Connected Apps: the CRM's own OAuth connections to outside MCP services (HeyGen first) and a
-- log of every call it makes to them. Additive only.
CREATE TABLE IF NOT EXISTS "mcp_app_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "provider" varchar(32) NOT NULL,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "account_name" varchar(255),
  "account_email" varchar(255),
  "client_id" text NOT NULL,
  "client_secret_enc" text,
  "token_endpoint" text NOT NULL,
  "revocation_endpoint" text,
  "access_token_enc" text,
  "refresh_token_enc" text,
  "token_expires_at" timestamp with time zone,
  "scopes" text,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "tools_fetched_at" timestamp with time zone,
  "last_used_at" timestamp with time zone,
  "last_error" text,
  "connected_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_app_connections_org_provider_uq" ON "mcp_app_connections" ("organization_id", "provider");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_app_calls" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "provider" varchar(32) NOT NULL,
  "tool_name" varchar(128) NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "success" boolean NOT NULL,
  "error_message" text,
  "duration_ms" integer,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_app_calls_org_provider_created_idx" ON "mcp_app_calls" ("organization_id", "provider", "created_at");
