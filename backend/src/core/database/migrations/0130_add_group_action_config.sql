-- Group actions: per-group setting for what the AI does with messages in a WhatsApp group
-- (create product on EasyStone / fill an operations form), mode, and the members it listens to. Additive.
ALTER TABLE "whatsapp_groups" ADD COLUMN IF NOT EXISTS "action_config" jsonb DEFAULT '{}'::jsonb NOT NULL;
