-- Offline form fill: the app gives each queued entry its own id (uuid) and sends it with
-- the submit. A retry after a lost reply carries the same id, and the server returns the
-- entry it already saved instead of adding a second one. NULL on every web / older entry.
-- Undo: DROP INDEX IF EXISTS "ops_form_submissions_client_id_uidx";
--       ALTER TABLE "ops_form_submissions" DROP COLUMN IF EXISTS "client_submission_id";
ALTER TABLE "ops_form_submissions" ADD COLUMN IF NOT EXISTS "client_submission_id" varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS "ops_form_submissions_client_id_uidx"
  ON "ops_form_submissions" ("organization_id", "form_id", "client_submission_id")
  WHERE "client_submission_id" IS NOT NULL;
