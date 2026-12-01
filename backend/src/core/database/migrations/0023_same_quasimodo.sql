CREATE TABLE "business_action_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"process_id" uuid,
	"goal_id" varchar(255),
	"action_type" varchar(255) NOT NULL,
	"version" varchar(50) NOT NULL,
	"status" varchar(50) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "business_action_logs" ADD CONSTRAINT "business_action_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_action_logs" ADD CONSTRAINT "business_action_logs_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_action_logs" ADD CONSTRAINT "business_action_logs_process_id_process_definitions_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."process_definitions"("id") ON DELETE cascade ON UPDATE no action;