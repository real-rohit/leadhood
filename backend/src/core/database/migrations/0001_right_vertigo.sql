CREATE TYPE "public"."whatsapp_instance_status" AS ENUM('QR_REQUIRED', 'CONNECTING', 'CONNECTED', 'DISCONNECTED', 'ERROR');--> statement-breakpoint
CREATE TABLE "whatsapp_instances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"phone_number" varchar(50),
	"provider" varchar(50) DEFAULT 'evolution' NOT NULL,
	"provider_instance_id" varchar(255) NOT NULL,
	"status" "whatsapp_instance_status" DEFAULT 'QR_REQUIRED' NOT NULL,
	"qr_code" varchar(65535),
	"last_connected_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_instances_provider_instance_id_unique" UNIQUE("provider_instance_id")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_webhook_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_instance_id" varchar(255) NOT NULL,
	"event_type" varchar(100) NOT NULL,
	"payload" jsonb NOT NULL,
	"processing_status" varchar(50) DEFAULT 'pending' NOT NULL,
	"error" varchar(65535),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD CONSTRAINT "whatsapp_instances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_instances_org_idx" ON "whatsapp_instances" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "whatsapp_instances_provider_id_idx" ON "whatsapp_instances" USING btree ("provider_instance_id");--> statement-breakpoint
CREATE INDEX "whatsapp_webhooks_provider_id_idx" ON "whatsapp_webhook_logs" USING btree ("provider_instance_id");--> statement-breakpoint
CREATE INDEX "whatsapp_webhooks_status_idx" ON "whatsapp_webhook_logs" USING btree ("processing_status");