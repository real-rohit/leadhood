-- Comment → DM → WhatsApp: the Instagram / Messenger id Meta returned for the private reply,
-- so the DM chat is joined to the comment's lead. Additive only.
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "dm_recipient_id" varchar(128);
