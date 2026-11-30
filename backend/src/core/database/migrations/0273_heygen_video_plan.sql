-- HeyGen auto video plan: one plan per org (days, time, topics, owner's instructions, approval)
-- and the drafts it writes (pending → approved/rejected → made/failed). Additive only.
CREATE TABLE IF NOT EXISTS "heygen_video_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "enabled" boolean DEFAULT false NOT NULL,
  "days" jsonb DEFAULT '[1,3,5]'::jsonb NOT NULL,
  "time" varchar(5) DEFAULT '10:00' NOT NULL,
  "timezone" varchar(64),
  "videos_per_run" integer DEFAULT 1 NOT NULL,
  "topic_source" varchar(16) DEFAULT 'new_products' NOT NULL,
  "tag" varchar(80),
  "topics" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "topic_cursor" integer DEFAULT 0 NOT NULL,
  "look_id" varchar(200),
  "voice_id" varchar(200),
  "language" varchar(16) DEFAULT 'hinglish' NOT NULL,
  "seconds" integer DEFAULT 30 NOT NULL,
  "aspect" varchar(8) DEFAULT '9:16' NOT NULL,
  "title_prefix" varchar(40),
  "instructions" text,
  "approval_mode" varchar(8) DEFAULT 'approve' NOT NULL,
  "monthly_max_videos" integer DEFAULT 8 NOT NULL,
  "last_run_at" timestamp with time zone,
  "last_run_error" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "heygen_video_plans_org_uq" ON "heygen_video_plans" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "heygen_video_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "plan_id" uuid REFERENCES "heygen_video_plans"("id") ON DELETE SET NULL,
  "topic_source" varchar(16) NOT NULL,
  "product_id" uuid REFERENCES "products"("id") ON DELETE SET NULL,
  "offer_id" uuid REFERENCES "marketing_offers"("id") ON DELETE SET NULL,
  "topic" text NOT NULL,
  "title" varchar(120) NOT NULL,
  "script" text NOT NULL,
  "estimated_seconds" integer DEFAULT 0 NOT NULL,
  "unverified_numbers" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'pending' NOT NULL,
  "marketing_video_id" uuid REFERENCES "marketing_videos"("id") ON DELETE SET NULL,
  "error" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "heygen_video_drafts_org_status_idx" ON "heygen_video_drafts" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "heygen_video_drafts_org_product_idx" ON "heygen_video_drafts" ("organization_id", "product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "heygen_video_drafts_org_offer_idx" ON "heygen_video_drafts" ("organization_id", "offer_id");
