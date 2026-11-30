-- Meta 360 C6: WhatsApp Cloud API numbers as first-class template numbers. Additive.
-- Number health (quality rating, messaging limit, display-name status) read from Meta and its webhooks.
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "health" jsonb;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "health_checked_at" timestamp with time zone;--> statement-breakpoint
-- Template quality (GREEN / YELLOW / RED) and how body variables are sent (NAMED / POSITIONAL).
ALTER TABLE "whatsapp_templates" ADD COLUMN IF NOT EXISTS "quality_score" varchar(16);--> statement-breakpoint
ALTER TABLE "whatsapp_templates" ADD COLUMN IF NOT EXISTS "parameter_format" varchar(16);
