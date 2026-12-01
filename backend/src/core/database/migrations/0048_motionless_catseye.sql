CREATE TABLE "process_template_triggers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"whatsapp_instance_id" uuid NOT NULL,
	"logical_process_id" uuid NOT NULL,
	"template_name" varchar(255) NOT NULL,
	"template_language" varchar(16),
	"match_mode" varchar(32) DEFAULT 'any_reply' NOT NULL,
	"provider" varchar(50) DEFAULT 'doubletick' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "process_template_triggers_org_instance_template_unique" UNIQUE("organization_id","whatsapp_instance_id","template_name")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_outbound_template_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"whatsapp_instance_id" uuid NOT NULL,
	"customer_phone" varchar(50) NOT NULL,
	"provider_message_id" varchar(255) NOT NULL,
	"template_name" varchar(255) NOT NULL,
	"template_language" varchar(16),
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw" jsonb DEFAULT '{}'::jsonb,
	CONSTRAINT "whatsapp_outbound_template_sends_provider_message_id_unique" UNIQUE("provider_message_id")
);
--> statement-breakpoint
ALTER TABLE "process_template_triggers" ADD CONSTRAINT "process_template_triggers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_template_triggers" ADD CONSTRAINT "process_template_triggers_whatsapp_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("whatsapp_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbound_template_sends" ADD CONSTRAINT "whatsapp_outbound_template_sends_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbound_template_sends" ADD CONSTRAINT "whatsapp_outbound_template_sends_whatsapp_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("whatsapp_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "process_template_triggers_logical_process_idx" ON "process_template_triggers" USING btree ("logical_process_id");--> statement-breakpoint
CREATE INDEX "process_template_triggers_org_logical_process_idx" ON "process_template_triggers" USING btree ("organization_id","logical_process_id");--> statement-breakpoint
CREATE INDEX "whatsapp_outbound_template_sends_phone_instance_idx" ON "whatsapp_outbound_template_sends" USING btree ("customer_phone","whatsapp_instance_id");--> statement-breakpoint
CREATE INDEX "whatsapp_outbound_template_sends_msg_id_idx" ON "whatsapp_outbound_template_sends" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "messages_conv_created_sender_idx" ON "messages" USING btree ("conversation_id","created_at","sender_type");--> statement-breakpoint
CREATE INDEX "lead_activities_org_lead_type_created_idx" ON "lead_activities" USING btree ("organization_id","lead_id","type","created_at");--> statement-breakpoint
CREATE INDEX "tasks_org_assigned_reason_completed_idx" ON "tasks" USING btree ("organization_id","assigned_to_id","completed_reason","completed_at");