-- Leadhood no longer takes website screenshots: drop the column and the cached images.
ALTER TABLE "prospect_companies" DROP COLUMN IF EXISTS "screenshot_key";
--> statement-breakpoint
DELETE FROM "scrapingdog_cache" WHERE "endpoint" = 'screenshot';
