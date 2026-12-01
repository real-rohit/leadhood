-- "Status only" WhatsApp numbers: the CRM only posts WhatsApp Status from them; it never reads,
-- stores or answers their messages. Additive.
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "purpose" varchar(16) DEFAULT 'full' NOT NULL;
