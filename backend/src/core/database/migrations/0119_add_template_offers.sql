-- Template offers (§10ak): new-architecture replacement for template-trigger processes. Additive only.
CREATE TABLE IF NOT EXISTS "template_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"whatsapp_instance_id" uuid REFERENCES "whatsapp_instances"("id") ON DELETE cascade,
	"template_name" varchar(255) NOT NULL,
	"title" varchar(255) NOT NULL,
	"brief" text NOT NULL,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"valid_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "template_offers_org_template_idx" ON "template_offers" ("organization_id","template_name");
CREATE UNIQUE INDEX IF NOT EXISTS "template_offers_org_instance_template_uidx" ON "template_offers" ("organization_id","whatsapp_instance_id","template_name") WHERE "whatsapp_instance_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "template_offers_org_template_all_numbers_uidx" ON "template_offers" ("organization_id","template_name") WHERE "whatsapp_instance_id" IS NULL;
