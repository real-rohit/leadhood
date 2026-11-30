-- OAuth refresh tokens for short-lived MCP access tokens (Leadhood Capture extension: 24 h access, refresh rotates both). Additive.
ALTER TABLE "mcp_api_keys" ADD COLUMN IF NOT EXISTS "refresh_token_hash" varchar(64);
--> statement-breakpoint
ALTER TABLE "mcp_api_keys" ADD COLUMN IF NOT EXISTS "refresh_expires_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_api_keys_refresh_hash_uidx" ON "mcp_api_keys" ("refresh_token_hash") WHERE "refresh_token_hash" IS NOT NULL;
