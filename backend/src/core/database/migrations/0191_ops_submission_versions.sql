-- 0191: every edit of a form entry keeps the answers it replaced (who saved them, who changed them). Additive.
CREATE TABLE IF NOT EXISTS "ops_form_submission_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "form_id" uuid NOT NULL REFERENCES "ops_forms"("id") ON DELETE CASCADE,
  "submission_id" uuid NOT NULL REFERENCES "ops_form_submissions"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "saved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "saved_at" timestamp with time zone NOT NULL,
  "replaced_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "replaced_at" timestamp with time zone DEFAULT now() NOT NULL,
  "fields_changed" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_form_submission_versions_sub_version_idx" ON "ops_form_submission_versions" ("submission_id", "version");
