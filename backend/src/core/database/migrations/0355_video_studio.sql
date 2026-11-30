-- 0355: AI + Human Video Studio (docs/video-studio/plan.md §4). Additive only. The feature is off
-- by default for every org (Super Admin module videoStudio).
CREATE TABLE IF NOT EXISTS "studio_projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "title" varchar(200) NOT NULL,
  "status" varchar(30) DEFAULT 'draft' NOT NULL,      -- StudioProjectStatus
  "mode" varchar(20) DEFAULT 'on_camera' NOT NULL,   -- StudioProjectMode: on_camera | faceless | avatar
  "voice" jsonb,                                      -- StudioProjectVoice (faceless: tts provider + voice + narration key)
  "aspect" varchar(10) DEFAULT '9:16' NOT NULL,       -- 9:16 | 1:1 | 16:9
  "language" varchar(10) DEFAULT 'en' NOT NULL,
  "source" jsonb DEFAULT '{}'::jsonb NOT NULL,        -- StudioScriptSource
  "script" jsonb,                                     -- StudioScript
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,      -- StudioProjectSettings (overrides of org defaults)
  "timeline" jsonb,                                   -- Timeline v1 (StudioTimeline)
  "timeline_meta" jsonb DEFAULT '{}'::jsonb NOT NULL, -- StudioTimelineMeta (broll id -> asset/slot)
  "best_take_plan" jsonb,                             -- StudioTakePlan
  "step" varchar(30),                                 -- current pipeline step while processing
  "progress" integer DEFAULT 0 NOT NULL,
  "error" text,
  "cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
  "video_id" uuid REFERENCES "marketing_videos"("id") ON DELETE SET NULL,
  "material_id" uuid REFERENCES "marketing_materials"("id") ON DELETE SET NULL,
  "social_post_id" uuid,
  "scheduled_for" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_projects_org_idx" ON "studio_projects" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_takes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "project_id" uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE CASCADE,
  "take_number" integer NOT NULL,
  "status" varchar(30) DEFAULT 'uploading' NOT NULL, -- StudioTakeStatus
  "storage_key" varchar(500),
  "proxy_key" varchar(500),                           -- 720p H.264 copy for the editor
  "mime_type" varchar(80),
  "size_bytes" bigint,
  "duration_sec" numeric(10, 3),
  "width" integer,
  "height" integer,
  "device" varchar(20),                               -- web | android | ios
  "checks" jsonb DEFAULT '{}'::jsonb NOT NULL,        -- StudioRecordingChecks (light, noise, framing)
  "transcript" jsonb,                                 -- StudioTranscript (words with timestamps)
  "score" jsonb,                                      -- StudioTakeScore
  "error" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "studio_takes_project_take_uq" ON "studio_takes" ("project_id", "take_number");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_uploads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "take_id" uuid NOT NULL REFERENCES "studio_takes"("id") ON DELETE CASCADE,
  "storage_key" varchar(500) NOT NULL,
  "s3_upload_id" varchar(500) NOT NULL,
  "parts" jsonb DEFAULT '[]'::jsonb NOT NULL,         -- [{partNumber, etag, size}]
  "total_bytes" bigint,
  "received_bytes" bigint DEFAULT 0 NOT NULL,
  "status" varchar(20) DEFAULT 'open' NOT NULL,       -- open | completed | aborted
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_uploads_take_idx" ON "studio_uploads" ("take_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "project_id" uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE CASCADE,
  "slot_id" varchar(60),                              -- StudioBrollSlot.id it fills
  "kind" varchar(30) NOT NULL,                        -- StudioAssetKind
  "status" varchar(20) DEFAULT 'planned' NOT NULL,    -- StudioAssetStatus
  "product_id" uuid,
  "source_url" text,                                  -- org product photo/video URL or key
  "storage_key" varchar(500),                         -- generated / rendered file
  "prompt" text,
  "provider" varchar(30),                             -- StudioVideoProviderId (ai_video / ai_image)
  "model" varchar(120),
  "provider_operation" varchar(300),                  -- provider long-running job id / operation name
  "duration_sec" numeric(10, 3),
  "estimated_cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
  "cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_assets_project_idx" ON "studio_assets" ("project_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_voices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" varchar(30) DEFAULT 'elevenlabs' NOT NULL, -- StudioTtsProviderId
  "provider_voice_id" varchar(200),                   -- ElevenLabs voice_id (null until cloned)
  "name" varchar(120) NOT NULL,
  "status" varchar(20) DEFAULT 'sample_uploaded' NOT NULL, -- sample_uploaded | cloning | ready | failed | deleted
  "sample_key" varchar(500),                          -- private studio/ key of the voice sample
  "sample_seconds" numeric(10, 3),
  "checks" jsonb DEFAULT '{}'::jsonb NOT NULL,        -- mic/noise checks
  "consent_at" timestamp with time zone NOT NULL,     -- person ticked the consent box
  "consent_text" text NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_voices_org_user_idx" ON "studio_voices" ("organization_id", "user_id");
