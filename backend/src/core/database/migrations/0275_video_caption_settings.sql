-- Animated captions on HeyGen videos: per-org settings (one row; no row = defaults) and a unique
-- guard so a HeyGen video gets at most one automatic caption job. Additive only.
CREATE TABLE IF NOT EXISTS "video_caption_settings" (
  "organization_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "auto_captions" boolean DEFAULT true NOT NULL,
  "style" varchar(16) DEFAULT 'bold_pop' NOT NULL,
  "position" varchar(8) DEFAULT 'bottom' NOT NULL,
  "show_logo" boolean DEFAULT true NOT NULL,
  "logo_corner" varchar(12) DEFAULT 'top_right' NOT NULL,
  "monthly_limit" integer,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "marketing_videos_caption_auto_uq"
  ON "marketing_videos" ((options->'captions'->>'sourceVideoId'))
  WHERE template = 'heygen_captions' AND (options->'captions'->>'auto') = 'true';
