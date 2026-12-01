-- Multi-organization switcher (docs/future-plans/multi-org-switcher-plan.md).
-- last_active_at: the org a fresh login lands on (most recently switched to).
-- settings: per-org preferences that used to live on users / users.profile.
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "last_active_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_membership_user_last_active_idx" ON "organization_memberships" ("user_id", "last_active_at");
--> statement-breakpoint
-- Copy the old per-user values into every membership so each org starts where the user was.
UPDATE "organization_memberships" m
SET "settings" = m."settings" || jsonb_strip_nulls(jsonb_build_object(
  'callSyncEnabled', u."call_sync_enabled",
  'onboarding', CASE WHEN jsonb_typeof(u."profile"->'onboarding') = 'object' THEN u."profile"->'onboarding' END,
  'taskEngineLanguage', u."profile"->'taskEngineLanguage',
  'quickReplies', CASE WHEN jsonb_typeof(u."profile"->'mobileAppSettings'->'quickReplies') = 'array' THEN u."profile"->'mobileAppSettings'->'quickReplies' END,
  'preferredLabels', CASE WHEN jsonb_typeof(u."profile"->'mobileAppSettings'->'preferredLabels') = 'array' THEN u."profile"->'mobileAppSettings'->'preferredLabels' END
))
FROM "users" u
WHERE u."id" = m."user_id";
