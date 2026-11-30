-- Task Engine: many chains + owner groups (docs/task-engine-chains-groups-plan.md). Additive only.
CREATE TABLE IF NOT EXISTS "work_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"name" varchar(80) NOT NULL,
	"color" varchar(16),
	"parent_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_groups_org_idx" ON "work_groups" ("organization_id");
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "group_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "group_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
