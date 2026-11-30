-- 0442: Platform media library. Every AI clip Leadhood makes (text-to-video b-roll) is kept once in a
-- platform-wide library that only Super Admin sees. When a Video Studio project needs a clip that
-- the library already has, the stored clip is reused and the org is charged the credits that clip
-- cost when it was first made. Additive only (new table).
CREATE TABLE IF NOT EXISTS "platform_media_library" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" varchar(20) DEFAULT 'video_clip' NOT NULL,
  "status" varchar(20) DEFAULT 'active' NOT NULL,     -- active | hidden
  "source_org_id" uuid REFERENCES "organizations"("id") ON DELETE SET NULL,
  "source_project_id" uuid,
  "source" varchar(40) DEFAULT 'studio_broll' NOT NULL,
  "provider" varchar(40) NOT NULL,
  "model" varchar(120) NOT NULL,
  "prompt" text NOT NULL,
  "prompt_key" varchar(64) NOT NULL,                  -- sha256 of the normalized prompt
  "tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "aspect" varchar(10) NOT NULL,
  "seconds" numeric(8, 2) NOT NULL,
  "file_key" text NOT NULL,                           -- platform copy: platform-library/<id>.mp4
  "mime_type" varchar(60) DEFAULT 'video/mp4' NOT NULL,
  "size_bytes" bigint,
  "embedding" vector(3072),
  "cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,     -- what the vendor billed the first time
  "credits" numeric(14, 4) DEFAULT '0' NOT NULL,      -- what the first org was charged
  "use_count" integer DEFAULT 0 NOT NULL,
  "credits_earned" numeric(14, 4) DEFAULT '0' NOT NULL,
  "last_used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_media_library_find_idx" ON "platform_media_library" ("status", "kind", "aspect");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_media_library_key_idx" ON "platform_media_library" ("prompt_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_media_library_created_idx" ON "platform_media_library" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_media_library_uses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "item_id" uuid NOT NULL REFERENCES "platform_media_library"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "project_id" uuid,
  "prompt" text,
  "similarity" numeric(6, 4),
  "credits" numeric(14, 4) DEFAULT '0' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_media_library_uses_item_idx" ON "platform_media_library_uses" ("item_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_media_library_uses_org_idx" ON "platform_media_library_uses" ("organization_id", "created_at");
