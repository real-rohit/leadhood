-- Template videos (Phase V1): render jobs; finished MP4s are marketing_materials rows. Additive only.
CREATE TABLE IF NOT EXISTS "marketing_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"template" varchar(32) NOT NULL,
	"aspect" varchar(8) NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"error" text,
	"material_id" uuid REFERENCES "marketing_materials"("id") ON DELETE set null,
	"duration_seconds" numeric(6, 2),
	"scene_count" integer,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_videos_org_created_idx" ON "marketing_videos" ("organization_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_videos_status_idx" ON "marketing_videos" ("status","updated_at");
