CREATE TYPE "public"."artifact_status" AS ENUM('draft', 'generated', 'sent', 'delivered', 'viewed', 'responded', 'accepted', 'rejected', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE "business_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"lead_id" uuid,
	"conversation_id" uuid,
	"workflow_run_id" uuid,
	"type" varchar(100) NOT NULL,
	"status" "artifact_status" DEFAULT 'draft' NOT NULL,
	"template_id" varchar(100),
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rendered_content" text,
	"document_url" text,
	"generated_by" varchar(50) DEFAULT 'system' NOT NULL,
	"source_playbook" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ALTER COLUMN "context" SET DEFAULT '{"triggerPayload":{},"collectedData":{}}'::jsonb;--> statement-breakpoint
ALTER TABLE "business_artifacts" ADD CONSTRAINT "business_artifacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_artifacts" ADD CONSTRAINT "business_artifacts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_artifacts" ADD CONSTRAINT "business_artifacts_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_artifacts" ADD CONSTRAINT "business_artifacts_workflow_run_id_workflow_runs_id_fk" FOREIGN KEY ("workflow_run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifacts_org_idx" ON "business_artifacts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "artifacts_lead_idx" ON "business_artifacts" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "artifacts_conversation_idx" ON "business_artifacts" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "artifacts_status_idx" ON "business_artifacts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "artifacts_type_idx" ON "business_artifacts" USING btree ("type");