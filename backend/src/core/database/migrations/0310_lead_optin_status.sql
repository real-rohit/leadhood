-- WhatsApp opt-in state of a lead (owner decision 2026-11-10, AI send guard). NULL = a normal lead.
-- 'none' = listed / scraped (capture data sets): one soft intro template, then nothing until they
-- write. 'opted_out' = never messaged by the AI again; a send never clears it.
-- "Intro sent" lives in ai_send_guard_intros and "replied" is read from the chat's messages.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS optin_status varchar(16);
