CREATE TABLE "escalation_arbiter_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"lead_id" uuid,
	"trigger_type" varchar(64) NOT NULL,
	"proposed_pause_reason" text,
	"outcome" varchar(32) NOT NULL,
	"decision" varchar(32),
	"confidence" real,
	"root_cause" varchar(64),
	"evidence" jsonb DEFAULT '[]'::jsonb,
	"fixes_applied" jsonb,
	"handoff" jsonb,
	"pre_flags" jsonb DEFAULT '[]'::jsonb,
	"reasoning" text,
	"state_hash" varchar(64),
	"input_packet" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "escalation_arbiter_logs" ADD CONSTRAINT "escalation_arbiter_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escalation_arbiter_logs" ADD CONSTRAINT "escalation_arbiter_logs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escalation_arbiter_logs" ADD CONSTRAINT "escalation_arbiter_logs_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "escalation_arbiter_logs_org_idx" ON "escalation_arbiter_logs" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "escalation_arbiter_logs_lead_idx" ON "escalation_arbiter_logs" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "escalation_arbiter_logs_conv_idx" ON "escalation_arbiter_logs" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "escalation_arbiter_logs_created_at_idx" ON "escalation_arbiter_logs" USING btree ("created_at");