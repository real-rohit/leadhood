DROP TABLE IF EXISTS "workflow_definitions" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "workflow_drafts" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "workflow_logs" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "workflow_runs" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "workflow_templates" CASCADE;--> statement-breakpoint
ALTER TABLE "business_artifacts" DROP CONSTRAINT IF EXISTS "business_artifacts_workflow_run_id_workflow_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "business_artifacts" DROP COLUMN IF EXISTS "workflow_run_id";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."workflow_draft_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."workflow_industry" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."workflow_log_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."workflow_run_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."workflow_trigger_type" CASCADE;