CREATE TYPE "public"."messenger_instance_status" AS ENUM('PENDING', 'CONNECTED', 'DISCONNECTED', 'ERROR');--> statement-breakpoint
CREATE TABLE "messenger_instances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"app_id" varchar(255),
	"app_secret" varchar(255),
	"page_id" varchar(255) NOT NULL,
	"page_access_token" varchar(65535),
	"verify_token" varchar(255),
	"status" "messenger_instance_status" DEFAULT 'PENDING' NOT NULL,
	"ai_mode" varchar(50) DEFAULT 'active' NOT NULL,
	"agent_id" uuid,
	"last_connected_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messenger_webhook_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" varchar(255) NOT NULL,
	"event_type" varchar(100) NOT NULL,
	"payload" jsonb NOT NULL,
	"processing_status" varchar(50) DEFAULT 'pending' NOT NULL,
	"error" varchar(65535),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD CONSTRAINT "messenger_instances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD CONSTRAINT "messenger_instances_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messenger_instances_org_idx" ON "messenger_instances" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "messenger_webhooks_page_id_idx" ON "messenger_webhook_logs" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "messenger_webhooks_status_idx" ON "messenger_webhook_logs" USING btree ("processing_status");