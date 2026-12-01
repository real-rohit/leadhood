-- G10.5: a shareable preview link for a blog post (a random key that works until a date).
-- Additive only.
ALTER TABLE "site_posts" ADD COLUMN IF NOT EXISTS "preview_key" varchar(40);
--> statement-breakpoint
ALTER TABLE "site_posts" ADD COLUMN IF NOT EXISTS "preview_until" timestamp with time zone;
