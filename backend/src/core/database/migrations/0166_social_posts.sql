-- Social media publishing (Phase S1): posts and their per-channel targets. Additive only.
CREATE TABLE IF NOT EXISTS "social_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"status" varchar(32) DEFAULT 'draft' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"media" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scheduled_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"source" varchar(16) DEFAULT 'user' NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"approved_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"approved_at" timestamp with time zone,
	"rejection_reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_org_status_idx" ON "social_posts" ("organization_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_org_scheduled_idx" ON "social_posts" ("organization_id","scheduled_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_due_idx" ON "social_posts" ("status","scheduled_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_post_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"post_id" uuid NOT NULL REFERENCES "social_posts"("id") ON DELETE cascade,
	"channel" varchar(16) NOT NULL,
	"instance_id" uuid NOT NULL,
	"caption_override" text,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"external_id" varchar(128),
	"permalink" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_post_targets_post_idx" ON "social_post_targets" ("post_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_post_targets_post_channel_instance_uq" ON "social_post_targets" ("post_id","channel","instance_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_post_targets_instance_published_idx" ON "social_post_targets" ("instance_id","published_at");
