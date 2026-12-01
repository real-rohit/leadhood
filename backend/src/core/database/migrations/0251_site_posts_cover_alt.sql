-- G10.1: the cover photo's own alt text (what the photo shows, for Google and screen readers).
-- Additive only.
ALTER TABLE "site_posts" ADD COLUMN IF NOT EXISTS "cover_alt" varchar(300);
