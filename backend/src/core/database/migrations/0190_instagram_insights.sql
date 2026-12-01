-- 0190: Instagram insights (account per day + per post), synced daily. Additive.
CREATE TABLE IF NOT EXISTS "instagram_account_daily" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "instance_id" uuid NOT NULL REFERENCES "instagram_instances"("id") ON DELETE cascade,
  "day" date NOT NULL,
  "followers_count" integer,
  "follows_count" integer,
  "media_count" integer,
  "follower_gain" integer,
  "reach" integer,
  "views" integer,
  "accounts_engaged" integer,
  "total_interactions" integer,
  "likes" integer,
  "comments" integer,
  "shares" integer,
  "saves" integer,
  "replies" integer,
  "profile_links_taps" integer,
  "raw" jsonb DEFAULT '{}'::jsonb,
  "synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "instagram_account_daily_instance_day_uidx" ON "instagram_account_daily" ("instance_id", "day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_account_daily_org_day_idx" ON "instagram_account_daily" ("organization_id", "day");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "instagram_media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "instance_id" uuid NOT NULL REFERENCES "instagram_instances"("id") ON DELETE cascade,
  "media_id" varchar(64) NOT NULL,
  "media_type" varchar(32),
  "product_type" varchar(32),
  "caption" text,
  "permalink" varchar(1024),
  "thumbnail_url" text,
  "posted_at" timestamp with time zone,
  "likes" integer,
  "comments" integer,
  "views" integer,
  "reach" integer,
  "shares" integer,
  "saves" integer,
  "total_interactions" integer,
  "follows" integer,
  "profile_visits" integer,
  "avg_watch_time_ms" integer,
  "raw" jsonb DEFAULT '{}'::jsonb,
  "synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "instagram_media_instance_media_uidx" ON "instagram_media" ("instance_id", "media_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_media_org_posted_idx" ON "instagram_media" ("organization_id", "posted_at");
