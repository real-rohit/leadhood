-- Forwarding-based email for customer orgs: they forward their own mailbox (Gmail / Workspace /
-- Hostinger / Zoho) to a <slug>-<8 hex>@ventaiq.si address; optional "send as" their own domain.
-- Undo:
--   ALTER TABLE "email_addresses" DROP COLUMN IF EXISTS "kind", DROP COLUMN IF EXISTS "source_address",
--     DROP COLUMN IF EXISTS "verification", DROP COLUMN IF EXISTS "last_received_at";
--   ALTER TABLE "email_domains" DROP COLUMN IF EXISTS "send_only", DROP COLUMN IF EXISTS "verified_at",
--     DROP COLUMN IF EXISTS "last_check";
ALTER TABLE "email_addresses" ADD COLUMN IF NOT EXISTS "kind" varchar(20) DEFAULT 'mailbox' NOT NULL;
ALTER TABLE "email_addresses" ADD COLUMN IF NOT EXISTS "source_address" varchar(254);
ALTER TABLE "email_addresses" ADD COLUMN IF NOT EXISTS "verification" jsonb;
ALTER TABLE "email_addresses" ADD COLUMN IF NOT EXISTS "last_received_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "email_domains" ADD COLUMN IF NOT EXISTS "send_only" boolean DEFAULT false NOT NULL;
ALTER TABLE "email_domains" ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone;
ALTER TABLE "email_domains" ADD COLUMN IF NOT EXISTS "last_check" jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_addresses_source_idx" ON "email_addresses" (lower("source_address")) WHERE "source_address" IS NOT NULL;
