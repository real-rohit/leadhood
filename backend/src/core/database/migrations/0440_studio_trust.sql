-- Video Studio trust (PRD v2.1): FR-28 provenance rows, FR-29 consent records, FR-23 avatar
-- transfer columns, FR-24 HeyGen as a platform media vendor. All additive.
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'heygen';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_consents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "subject_kind" varchar(20) DEFAULT 'avatar' NOT NULL,
  "person_name" varchar(120) NOT NULL,
  "purpose" text NOT NULL,
  "consented_at" timestamp with time zone DEFAULT now() NOT NULL,
  "recorded_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "asset_key" varchar(500),
  "asset_mime" varchar(80),
  "asset_bytes" integer,
  "meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_consents_org_idx" ON "studio_consents" ("organization_id", "created_at");
--> statement-breakpoint
ALTER TABLE "studio_avatars" ADD COLUMN IF NOT EXISTS "consent_id" uuid REFERENCES "studio_consents"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "studio_avatars" ADD COLUMN IF NOT EXISTS "transferred_from" uuid REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "studio_avatars" ADD COLUMN IF NOT EXISTS "transferred_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_generations" (
  "id" uuid PRIMARY KEY NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "project_id" uuid REFERENCES "studio_projects"("id") ON DELETE set null,
  "video_id" uuid REFERENCES "marketing_videos"("id") ON DELETE set null,
  "material_id" uuid REFERENCES "marketing_materials"("id") ON DELETE set null,
  "tool" varchar(80) NOT NULL,
  "ai_parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "labelled" boolean DEFAULT true NOT NULL,
  "sha256" varchar(64) NOT NULL,
  "size_bytes" bigint,
  "storage_key" varchar(500),
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_generations_org_idx" ON "studio_generations" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_generations_sha_idx" ON "studio_generations" ("sha256");
