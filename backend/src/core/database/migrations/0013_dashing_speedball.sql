DO $$ BEGIN
 CREATE TYPE "public"."instagram_instance_status" AS ENUM('PENDING', 'CONNECTED', 'DISCONNECTED', 'ERROR');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "instagram_instances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"app_id" varchar(255),
	"app_secret" varchar(255),
	"page_id" varchar(255),
	"instagram_account_id" varchar(255),
	"page_access_token" varchar(65535),
	"verify_token" varchar(255),
	"status" "instagram_instance_status" DEFAULT 'PENDING' NOT NULL,
	"last_connected_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "instagram_webhook_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" varchar(255) NOT NULL,
	"event_type" varchar(100) NOT NULL,
	"payload" jsonb NOT NULL,
	"processing_status" varchar(50) DEFAULT 'pending' NOT NULL,
	"error" varchar(65535),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'instagram_instances_organization_id_organizations_id_fk') THEN
  ALTER TABLE "instagram_instances" ADD CONSTRAINT "instagram_instances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
 END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_instances_org_idx" ON "instagram_instances" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_webhooks_page_id_idx" ON "instagram_webhook_logs" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instagram_webhooks_status_idx" ON "instagram_webhook_logs" USING btree ("processing_status");