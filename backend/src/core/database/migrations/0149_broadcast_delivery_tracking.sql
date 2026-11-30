-- Track real WhatsApp delivery (not just DoubleTick API acceptance) and a per-broadcast live event log. Additive only.
ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "provider_message_id" varchar(255);
ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "delivered_at" timestamp with time zone;
ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "delivery_status" varchar(16);
CREATE INDEX IF NOT EXISTS "broadcast_recipients_provider_message_id_idx" ON "broadcast_recipients" ("provider_message_id");
CREATE TABLE IF NOT EXISTS "broadcast_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"broadcast_id" uuid NOT NULL REFERENCES "broadcasts"("id") ON DELETE cascade,
	"recipient_id" uuid REFERENCES "broadcast_recipients"("id") ON DELETE set null,
	"event" varchar(16) NOT NULL,
	"detail" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "broadcast_events_broadcast_idx" ON "broadcast_events" ("broadcast_id","created_at");
CREATE INDEX IF NOT EXISTS "broadcast_events_org_idx" ON "broadcast_events" ("organization_id");
