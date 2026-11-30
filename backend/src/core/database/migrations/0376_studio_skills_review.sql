-- 0376: Video Studio skills, reference videos, review comments and versions
-- (docs/video-studio/skills-references-review.md). Additive only.
CREATE TABLE IF NOT EXISTS "studio_skills" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "name" varchar(120) NOT NULL,
  "slug" varchar(80) NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "source" varchar(20) NOT NULL DEFAULT 'manual',
  "instructions" text NOT NULL DEFAULT '',
  "output_steps" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "prompt_templates" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "brand_rules" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "qa_checklist" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "variety_rules" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "docs" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assets" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "learned_rules" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_skills_org_idx" ON "studio_skills" ("organization_id", "updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_skill_variety" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "skill_key" varchar(100) NOT NULL,
  "project_id" uuid REFERENCES "studio_projects"("id") ON DELETE SET NULL,
  "version_id" uuid,
  "picks" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_skill_variety_org_skill_idx" ON "studio_skill_variety" ("organization_id", "skill_key", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_references" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "title" varchar(200) NOT NULL,
  "source" varchar(10) NOT NULL DEFAULT 'upload',
  "source_url" text,
  "storage_key" varchar(500),
  "mime_type" varchar(80),
  "size_bytes" bigint,
  "duration_sec" numeric(10, 3),
  "status" varchar(20) NOT NULL DEFAULT 'uploaded',
  "stats" jsonb,
  "profile" jsonb,
  "error" text,
  "analyzed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_references_org_idx" ON "studio_references" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "project_id" uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE CASCADE,
  "parent_id" uuid,
  "author_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "version_number" integer,
  "body" text NOT NULL,
  "start_ms" integer NOT NULL DEFAULT 0,
  "end_ms" integer NOT NULL DEFAULT 0,
  "frame_x" numeric(6, 4),
  "frame_y" numeric(6, 4),
  "track" varchar(20),
  "clip_id" varchar(60),
  "status" varchar(12) NOT NULL DEFAULT 'open',
  "resolved_by" uuid,
  "resolved_at" timestamp with time zone,
  "applied_in_version" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_comments_project_idx" ON "studio_comments" ("project_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "project_id" uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE CASCADE,
  "number" integer NOT NULL,
  "status" varchar(12) NOT NULL DEFAULT 'draft',
  "note" text,
  "timeline" jsonb NOT NULL,
  "timeline_meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "script" jsonb,
  "ops" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "comment_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "preview_key" varchar(500),
  "video_id" uuid,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by" uuid,
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "studio_versions_project_number_uq" ON "studio_versions" ("project_id", "number");
