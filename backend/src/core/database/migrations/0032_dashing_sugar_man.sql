CREATE TYPE "public"."lead_review_status" AS ENUM('none', 'pending_review', 'resolved');--> statement-breakpoint
ALTER TYPE "public"."ai_provider" ADD VALUE 'groq';--> statement-breakpoint
ALTER TABLE "process_compilation_sessions" DROP CONSTRAINT "process_compilation_sessions_organization_id_organizations_id_fk";
--> statement-breakpoint
ALTER TABLE "process_compilation_sessions" DROP CONSTRAINT "process_compilation_sessions_process_definition_id_process_definitions_id_fk";
--> statement-breakpoint
ALTER TABLE "lead_states" ADD COLUMN "goal_retries" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "review_status" "lead_review_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "process_compilation_sessions" ADD CONSTRAINT "process_compilation_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_compilation_sessions" ADD CONSTRAINT "process_compilation_sessions_process_definition_id_process_definitions_id_fk" FOREIGN KEY ("process_definition_id") REFERENCES "public"."process_definitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_review_status_idx" ON "leads" USING btree ("review_status");--> statement-breakpoint
ALTER TABLE "goal_definitions" DROP COLUMN "success_conditions";--> statement-breakpoint
ALTER TABLE "goal_definitions" DROP COLUMN "failure_conditions";