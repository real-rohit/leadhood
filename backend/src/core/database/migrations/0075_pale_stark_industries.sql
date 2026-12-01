CREATE TABLE IF NOT EXISTS "followup_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"lead_query" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"filter_spec" jsonb DEFAULT 'null'::jsonb,
	"product_source" varchar(20) DEFAULT 'products' NOT NULL,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"category_id" uuid,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_followups" ADD COLUMN IF NOT EXISTS "campaign_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "followup_campaigns" ADD CONSTRAINT "followup_campaigns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "followup_campaigns" ADD CONSTRAINT "followup_campaigns_category_id_product_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "followup_campaigns" ADD CONSTRAINT "followup_campaigns_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_campaigns_org_idx" ON "followup_campaigns" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_campaigns_org_active_idx" ON "followup_campaigns" USING btree ("organization_id","is_active");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lead_followups" ADD CONSTRAINT "lead_followups_campaign_id_followup_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."followup_campaigns"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followups_campaign_idx" ON "lead_followups" USING btree ("campaign_id");
