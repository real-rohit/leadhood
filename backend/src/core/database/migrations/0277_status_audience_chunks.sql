-- WhatsApp Status to every contact: sent in parts of 1,000 people (WhatsApp refuses one huge list). Additive.
ALTER TABLE "whatsapp_status_posts" ADD COLUMN IF NOT EXISTS "provider_message_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_posts" ADD COLUMN IF NOT EXISTS "audience_total" integer;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_posts" ADD COLUMN IF NOT EXISTS "audience_sent" integer;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_posts" ADD COLUMN IF NOT EXISTS "audience_cursor" varchar(64);
--> statement-breakpoint
ALTER TABLE "whatsapp_status_posts" ADD COLUMN IF NOT EXISTS "chunk_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_posts_provider_ids_idx" ON "whatsapp_status_posts" USING gin ("provider_message_ids");
