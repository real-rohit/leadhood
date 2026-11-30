CREATE TABLE IF NOT EXISTS "lead_insight_field_clusters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"field_hash" varchar(128) NOT NULL,
	"canonical_fields" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_insight_field_clusters_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "owned_by_user_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lead_insight_field_clusters" ADD CONSTRAINT "lead_insight_field_clusters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_insight_field_clusters_org_idx" ON "lead_insight_field_clusters" USING btree ("organization_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "whatsapp_instances" ADD CONSTRAINT "whatsapp_instances_owned_by_user_id_users_id_fk" FOREIGN KEY ("owned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
