ALTER TABLE "objection_playbooks" ADD COLUMN IF NOT EXISTS "segment_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "objection_playbooks" ADD CONSTRAINT "objection_playbooks_segment_id_nurture_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."nurture_segments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "objection_playbooks_segment_idx" ON "objection_playbooks" USING btree ("segment_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "segment_playbooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"required_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tone_guidance" text,
	"handoff_contact_name" varchar(255),
	"handoff_contact_phone" varchar(50),
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "segment_playbooks" ADD CONSTRAINT "segment_playbooks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "segment_playbooks" ADD CONSTRAINT "segment_playbooks_segment_id_nurture_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."nurture_segments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "segment_playbooks" ADD CONSTRAINT "segment_playbooks_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "segment_playbooks_org_idx" ON "segment_playbooks" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "segment_playbooks_org_segment_uidx" ON "segment_playbooks" USING btree ("organization_id","segment_id");
