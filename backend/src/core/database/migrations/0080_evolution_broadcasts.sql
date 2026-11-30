CREATE TABLE IF NOT EXISTS "broadcast_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"broadcast_id" uuid NOT NULL,
	"whatsapp_instance_id" uuid NOT NULL,
	"start_time" varchar(5),
	"end_time" varchar(5),
	"gap_min_seconds" integer DEFAULT 20 NOT NULL,
	"gap_max_seconds" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"broadcast_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"conversation_id" uuid,
	"assigned_instance_id" uuid,
	"original_instance_id" uuid,
	"phone_e164" varchar(32),
	"inferred_timezone" varchar(64),
	"timezone_source" varchar(20) DEFAULT 'fallback' NOT NULL,
	"variant_index" integer DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"skip_reason" varchar(64),
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"lead_query" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"filter_spec" jsonb DEFAULT 'null'::jsonb,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message_body" text DEFAULT '' NOT NULL,
	"message_mode" varchar(20) DEFAULT 'same' NOT NULL,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timezone_mode" varchar(20) DEFAULT 'strict' NOT NULL,
	"strict_timezone" varchar(64) DEFAULT 'Asia/Kolkata' NOT NULL,
	"allow_overflow" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "broadcast_channels" ADD CONSTRAINT "broadcast_channels_broadcast_id_broadcasts_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "public"."broadcasts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_channels" ADD CONSTRAINT "broadcast_channels_whatsapp_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("whatsapp_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_broadcast_id_broadcasts_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "public"."broadcasts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_assigned_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("assigned_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_original_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("original_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_channels_broadcast_instance_uidx" ON "broadcast_channels" USING btree ("broadcast_id","whatsapp_instance_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcast_channels_broadcast_idx" ON "broadcast_channels" USING btree ("broadcast_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_lead_uidx" ON "broadcast_recipients" USING btree ("broadcast_id","lead_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_status_idx" ON "broadcast_recipients" USING btree ("broadcast_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcast_recipients_instance_status_idx" ON "broadcast_recipients" USING btree ("broadcast_id","assigned_instance_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcasts_org_idx" ON "broadcasts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcasts_org_status_idx" ON "broadcasts" USING btree ("organization_id","status");