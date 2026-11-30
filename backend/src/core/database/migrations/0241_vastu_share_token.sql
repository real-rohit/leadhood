-- 0241: Vastu Map share link — a public read-only token per project. Additive.
ALTER TABLE "vastu_projects" ADD COLUMN IF NOT EXISTS "share_token" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vastu_projects_share_token_idx" ON "vastu_projects" ("share_token");
