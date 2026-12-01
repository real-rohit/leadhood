-- Comment Assist: other people's posts a team member comments on (AI drafts, a person posts). Additive.
CREATE TABLE IF NOT EXISTS "social_comment_targets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "platform" varchar(12) NOT NULL,
  "source" varchar(12) NOT NULL,
  "permalink" text NOT NULL,
  "external_id" varchar(128),
  "author_username" varchar(255),
  "caption" text,
  "media_type" varchar(24),
  "likes" integer,
  "comments" integer,
  "posted_at" timestamp with time zone,
  "hashtag" varchar(80),
  "drafts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'new' NOT NULL,
  "claimed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "claimed_at" timestamp with time zone,
  "final_text" text,
  "done_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "done_at" timestamp with time zone,
  "skip_reason" varchar(40),
  "added_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_comment_targets_org_link_uidx" ON "social_comment_targets" ("organization_id", "permalink");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comment_targets_org_status_idx" ON "social_comment_targets" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comment_targets_done_idx" ON "social_comment_targets" ("organization_id", "done_by", "done_at");
