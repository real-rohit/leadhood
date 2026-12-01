ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "allowed_nav_sections" jsonb;--> statement-breakpoint
UPDATE "organization_memberships"
SET "allowed_nav_sections" = '["dashboard","inbox","photo-gallery"]'::jsonb
WHERE "is_inbox_gallery_only" = true
  AND "allowed_nav_sections" IS NULL;