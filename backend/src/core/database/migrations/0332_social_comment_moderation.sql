-- 0332: Meta 360 WS8 social suite. Comments inbox: hide / delete state, and Instagram mentions
-- (@mentions in captions / comments and photos the business is tagged in) kept in the same table.
-- Additive only.
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "kind" varchar(16) DEFAULT 'comment' NOT NULL; -- comment|mention|tag
--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "hidden_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "permalink" text;
--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "media_url" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comments_org_kind_idx" ON "social_comments" ("organization_id","kind","commented_at");
