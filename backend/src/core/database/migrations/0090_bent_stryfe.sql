ALTER TABLE "mcp_api_keys" ADD COLUMN IF NOT EXISTS "secret_encrypted" text;--> statement-breakpoint
ALTER TABLE "mcp_oauth_clients" ADD COLUMN IF NOT EXISTS "client_secret_encrypted" text;