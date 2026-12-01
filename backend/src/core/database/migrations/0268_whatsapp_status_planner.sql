-- WhatsApp Status planner: per-number daily plan, each posted/planned status, and customer
-- replies to statuses. Additive only.
CREATE TABLE IF NOT EXISTS "whatsapp_status_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "whatsapp_instance_id" uuid NOT NULL REFERENCES "whatsapp_instances"("id") ON DELETE CASCADE,
  "enabled" boolean DEFAULT false NOT NULL,
  "times" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "days" jsonb DEFAULT '[0,1,2,3,4,5,6]'::jsonb NOT NULL,
  "timezone" varchar(64),
  "material_tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "media_types" jsonb DEFAULT '["image","video"]'::jsonb NOT NULL,
  "caption_mode" varchar(16) DEFAULT 'description' NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_status_plans_instance_uq" ON "whatsapp_status_plans" ("whatsapp_instance_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_status_posts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "whatsapp_instance_id" uuid NOT NULL REFERENCES "whatsapp_instances"("id") ON DELETE CASCADE,
  "plan_id" uuid REFERENCES "whatsapp_status_plans"("id") ON DELETE SET NULL,
  "slot_key" varchar(24),
  "source" varchar(8) NOT NULL,
  "material_id" uuid REFERENCES "marketing_materials"("id") ON DELETE SET NULL,
  "type" varchar(8),
  "text" text,
  "background_color" varchar(16),
  "scheduled_at" timestamp with time zone NOT NULL,
  "status" varchar(12) DEFAULT 'scheduled' NOT NULL,
  "provider_message_id" varchar(128),
  "posted_at" timestamp with time zone,
  "error" text,
  "reply_count" integer DEFAULT 0 NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_status_posts_plan_slot_uq" ON "whatsapp_status_posts" ("plan_id", "slot_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_posts_due_idx" ON "whatsapp_status_posts" ("status", "scheduled_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_posts_instance_time_idx" ON "whatsapp_status_posts" ("whatsapp_instance_id", "scheduled_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_posts_provider_msg_idx" ON "whatsapp_status_posts" ("whatsapp_instance_id", "provider_message_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_status_replies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "whatsapp_instance_id" uuid NOT NULL REFERENCES "whatsapp_instances"("id") ON DELETE CASCADE,
  "status_post_id" uuid REFERENCES "whatsapp_status_posts"("id") ON DELETE SET NULL,
  "status_message_id" varchar(128) NOT NULL,
  "conversation_id" uuid,
  "message_id" uuid NOT NULL,
  "lead_id" uuid,
  "customer_phone" varchar(50) NOT NULL,
  "customer_name" varchar(255),
  "content" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_status_replies_message_uq" ON "whatsapp_status_replies" ("message_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_replies_org_created_idx" ON "whatsapp_status_replies" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_replies_post_idx" ON "whatsapp_status_replies" ("status_post_id");
