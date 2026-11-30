-- Guide videos: platform-wide "How it works" tutorial videos per feature, platform and language.
CREATE TABLE IF NOT EXISTS "guide_videos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "feature_key" varchar(120) NOT NULL,
  "platform" varchar(8) NOT NULL,
  "language" varchar(16) NOT NULL,
  "title" varchar(160) NOT NULL,
  "description" text,
  "chapter" varchar(40) DEFAULT 'overview' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "video_key" varchar(300) NOT NULL,
  "poster_key" varchar(300),
  "duration_seconds" integer,
  "size_bytes" integer,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guide_videos_feature_idx" ON "guide_videos" ("feature_key", "platform", "language");
