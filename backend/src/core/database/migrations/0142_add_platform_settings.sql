-- Platform-wide settings owned by super admins. First key: mobileAppPolicy (working app builds), moved out of per-org settings. Additive.
CREATE TABLE IF NOT EXISTS "platform_settings" (
  "key" varchar(64) PRIMARY KEY NOT NULL,
  "value" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
-- Snapshot every legacy policy, including organizations using env defaults.
-- The backend resolves this once-shared snapshot using the same legacy parser.
-- Do not replace an already saved platform policy on rerun.
INSERT INTO "platform_settings" ("key", "value")
SELECT 'mobileAppPolicy', jsonb_build_object(
  'legacyOrganizationPolicies', COALESCE(jsonb_agg(jsonb_build_object('mobileAppPolicy', "settings"->'mobileAppPolicy') ORDER BY "updated_at" DESC NULLS LAST), '[]'::jsonb)
)
FROM "organizations"
ON CONFLICT ("key") DO NOTHING;
