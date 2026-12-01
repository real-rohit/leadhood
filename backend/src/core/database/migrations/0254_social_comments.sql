-- Comment capture: comments on connected Facebook Page / Instagram posts, kept so a buying
-- comment becomes a lead and the team can reply. Additive only.
CREATE TABLE IF NOT EXISTS "social_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "channel" varchar(16) NOT NULL,
  "instance_id" uuid NOT NULL,
  "external_id" varchar(128) NOT NULL,
  "post_external_id" varchar(128),
  "parent_external_id" varchar(128),
  "author_external_id" varchar(128),
  "author_name" varchar(255),
  "author_username" varchar(255),
  "text" text NOT NULL,
  "commented_at" timestamp with time zone DEFAULT now() NOT NULL,
  "intent" varchar(16) DEFAULT 'other' NOT NULL,
  "facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" varchar(16) DEFAULT 'new' NOT NULL,
  "lead_id" uuid,
  "public_reply_text" text,
  "public_replied_at" timestamp with time zone,
  "private_reply_text" text,
  "private_replied_at" timestamp with time zone,
  "replied_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_comments_org_channel_ext_uidx" ON "social_comments" ("organization_id", "channel", "external_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comments_org_status_idx" ON "social_comments" ("organization_id", "status", "commented_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comments_author_idx" ON "social_comments" ("organization_id", "channel", "author_external_id");
