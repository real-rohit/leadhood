CREATE TABLE "indiamart_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"api_key" varchar(512),
	"webhook_token" varchar(255) NOT NULL,
	"last_pull_at" timestamp with time zone,
	"pull_interval_minutes" integer DEFAULT 10 NOT NULL,
	"accepted_query_types" jsonb DEFAULT '["W","B","P","BIZ","WA"]'::jsonb,
	"default_stage_id" uuid,
	"welcome_enabled" boolean DEFAULT false NOT NULL,
	"welcome_whatsapp_instance_id" uuid,
	"welcome_message_text" text,
	"welcome_template_name" varchar(255),
	"welcome_template_language" varchar(16),
	"welcome_template_body_vars" jsonb DEFAULT '[]'::jsonb,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "indiamart_connections_organization_id_unique" UNIQUE("organization_id"),
	CONSTRAINT "indiamart_connections_webhook_token_unique" UNIQUE("webhook_token")
);
--> statement-breakpoint
CREATE TABLE "indiamart_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"unique_query_id" varchar(64) NOT NULL,
	"query_type" varchar(16),
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lead_id" uuid,
	"welcome_status" varchar(32) DEFAULT 'skipped' NOT NULL,
	"welcome_error" text,
	"source" varchar(32) DEFAULT 'push' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "indiamart_connections" ADD CONSTRAINT "indiamart_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indiamart_connections" ADD CONSTRAINT "indiamart_connections_default_stage_id_lead_stages_id_fk" FOREIGN KEY ("default_stage_id") REFERENCES "public"."lead_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indiamart_connections" ADD CONSTRAINT "indiamart_connections_welcome_whatsapp_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("welcome_whatsapp_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indiamart_leads" ADD CONSTRAINT "indiamart_leads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indiamart_leads" ADD CONSTRAINT "indiamart_leads_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "indiamart_connections_org_idx" ON "indiamart_connections" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "indiamart_connections_webhook_token_idx" ON "indiamart_connections" USING btree ("webhook_token");--> statement-breakpoint
CREATE UNIQUE INDEX "indiamart_leads_org_query_uidx" ON "indiamart_leads" USING btree ("organization_id","unique_query_id");--> statement-breakpoint
CREATE INDEX "indiamart_leads_org_idx" ON "indiamart_leads" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "indiamart_leads_lead_id_idx" ON "indiamart_leads" USING btree ("lead_id");