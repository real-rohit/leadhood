-- Org phone numbers: one row per chat / lead / task hidden because its phone is the org's own
-- number, so the hide can be traced and undone when the number is removed. New empty table, safe on boot.
CREATE TABLE IF NOT EXISTS "org_phone_hidden_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"entity_type" varchar(16) NOT NULL,
	"entity_id" uuid NOT NULL,
	"phone_key" varchar(20) NOT NULL,
	"was_open" boolean,
	"source" varchar(32),
	"hidden_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"hidden_at" timestamp with time zone NOT NULL,
	"restored_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_phone_hidden_items_open_idx" ON "org_phone_hidden_items" ("organization_id", "phone_key") WHERE "restored_at" IS NULL;
