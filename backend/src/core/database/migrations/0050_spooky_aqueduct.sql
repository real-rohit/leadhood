CREATE TABLE "nurture_playbooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nurture_playbooks" ADD CONSTRAINT "nurture_playbooks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nurture_playbooks" ADD CONSTRAINT "nurture_playbooks_segment_id_nurture_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."nurture_segments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "nurture_playbooks_org_segment_uidx" ON "nurture_playbooks" USING btree ("organization_id","segment_id");--> statement-breakpoint
CREATE INDEX "nurture_playbooks_org_active_idx" ON "nurture_playbooks" USING btree ("organization_id","is_active");