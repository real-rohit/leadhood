-- 0195: missed task → DoubleTick fallback log (one row per missed lead task: sent or why skipped). Additive.
CREATE TABLE IF NOT EXISTS "followup_fallbacks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
  "task_id" uuid REFERENCES "tasks"("id") ON DELETE set null,
  "agent_user_id" uuid,
  "source_conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
  "doubletick_instance_id" uuid,
  "customer_phone" varchar(50),
  "template_id" uuid REFERENCES "whatsapp_templates"("id") ON DELETE set null,
  "template_name" varchar(512),
  "message_id" uuid,
  "sent_at" timestamp with time zone,
  "delivery_status" varchar(20),
  "customer_replied_at" timestamp with time zone,
  "skipped_reason" varchar(32),
  "detail" varchar(500),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_fallbacks_org_created_idx" ON "followup_fallbacks" ("organization_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_fallbacks_lead_idx" ON "followup_fallbacks" ("lead_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "followup_fallbacks_task_uidx" ON "followup_fallbacks" ("task_id") WHERE "task_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_fallbacks_phone_idx" ON "followup_fallbacks" ("organization_id","customer_phone");
