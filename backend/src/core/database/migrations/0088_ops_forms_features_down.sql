-- Manual rollback for 0088_ops_forms_features.sql (not applied by db:migrate).
-- Run only after env flags OPS_FORMS_LOOKUP / HEALTH / WIDGETS are false.

DROP TABLE IF EXISTS "ops_form_dashboard_widgets";
DROP TABLE IF EXISTS "ops_form_fill_sessions";
ALTER TABLE "ops_form_submissions" DROP COLUMN IF EXISTS "linked_submission_ids";
