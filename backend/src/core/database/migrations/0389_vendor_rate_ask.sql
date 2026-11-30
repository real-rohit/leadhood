-- 0389: the AI asks a vendor for the rate of products that have none (private WhatsApp chat).
-- rate_ask_at = when we last asked; rate_ask_count = how many times (stops at 3).
ALTER TABLE vendor_profiles ADD COLUMN IF NOT EXISTS rate_ask_at timestamptz;
ALTER TABLE vendor_profiles ADD COLUMN IF NOT EXISTS rate_ask_count integer DEFAULT 0 NOT NULL;
