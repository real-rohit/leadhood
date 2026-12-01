-- 0377: Video Studio translations (docs/video-studio/translate.md). One row per target language:
-- a finished video translated (HeyGen with lip sync, or a voice-only dub) into a new studio project.
-- Additive only.
CREATE TABLE IF NOT EXISTS "studio_translations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "source_project_id" uuid REFERENCES "studio_projects"("id") ON DELETE SET NULL,
  "source_kind" varchar(10) NOT NULL DEFAULT 'final',
  "source_key" varchar(500) NOT NULL,
  "source_seconds" numeric(10, 3) NOT NULL DEFAULT 0,
  "source_language" varchar(10),
  "target_language" varchar(60) NOT NULL,
  "target_code" varchar(10) NOT NULL,
  "provider" varchar(20) NOT NULL,
  "lip_sync" boolean NOT NULL DEFAULT true,
  "keep_captions" boolean NOT NULL DEFAULT true,
  "status" varchar(20) NOT NULL DEFAULT 'queued',
  "provider_job_id" varchar(300),
  "result_key" varchar(500),
  "result_project_id" uuid REFERENCES "studio_projects"("id") ON DELETE SET NULL,
  "estimated_usd" numeric(10, 4) NOT NULL DEFAULT 0,
  "cost_usd" numeric(10, 4) NOT NULL DEFAULT 0,
  "dry_run" boolean NOT NULL DEFAULT false,
  "polls" integer NOT NULL DEFAULT 0,
  "meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "error" text,
  "submitted_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_translations_org_idx" ON "studio_translations" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_translations_source_idx" ON "studio_translations" ("source_project_id");
