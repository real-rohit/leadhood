-- Customer type: what happens when a contact of this type writes while the AI is off on the chat.
-- auto (default) = as before; off = never a task; low / normal = a task even if the chat has an AI stop label.
-- Additive only.
ALTER TABLE "segment_playbooks" ADD COLUMN IF NOT EXISTS "reply_task" varchar(16) DEFAULT 'auto' NOT NULL;
