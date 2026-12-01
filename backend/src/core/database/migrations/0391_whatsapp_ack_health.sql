-- Deaf-number watchdog: a WhatsApp Web (Evolution) number that looks "open" but gets no acks
-- from WhatsApp. ack_health = ok | deaf | needs_relink (null = never checked).
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "ack_health" varchar(24);
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "deaf_since" timestamp with time zone;
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "last_auto_restart_at" timestamp with time zone;
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "ack_checked_at" timestamp with time zone;
