-- Product videos: the WhatsApp number on the end card / CTA (digits with country code).
-- Empty = the owner's connected WhatsApp number, then the website's.
ALTER TABLE "video_design_settings" ADD COLUMN IF NOT EXISTS "cta_whatsapp_number" varchar(20);
