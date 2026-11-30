-- Company Name in business_profiles is the sole business-name storage.
-- Preserve populated profiles (e.g. Stone eXpert) over stale organization names.
INSERT INTO "business_profiles" ("organization_id", "company_name")
SELECT org."id", coalesce(
  nullif(trim(profile."company_name"), ''),
  nullif(trim(org."settings" #>> '{businessProfile,companyName}'), ''),
  nullif(trim(org."name"), ''),
  org."slug"
)
FROM "organizations" org
LEFT JOIN "business_profiles" profile ON profile."organization_id" = org."id"
ON CONFLICT ("organization_id") DO UPDATE
SET "company_name" = EXCLUDED."company_name", "updated_at" = now()
WHERE nullif(trim("business_profiles"."company_name"), '') IS NULL;
--> statement-breakpoint
-- Keep logo, address, and all unrelated settings; remove only the duplicate name.
UPDATE "organizations"
SET "settings" = "settings" #- '{businessProfile,companyName}'
WHERE "settings" #> '{businessProfile,companyName}' IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "name";
