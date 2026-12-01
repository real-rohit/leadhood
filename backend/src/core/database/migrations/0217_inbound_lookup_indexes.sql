-- Inbound replies look up recent template sends by the phone's last 10 digits.
-- Match the runtime expression exactly so each reply avoids a full table scan.
CREATE INDEX IF NOT EXISTS whatsapp_outbound_template_sends_phone_tail_idx
ON whatsapp_outbound_template_sends (organization_id, (right(regexp_replace(coalesce(customer_phone, ''), '[^0-9]', '', 'g'), 10)), sent_at);
--> statement-breakpoint
-- Every inbound message checks for a blocked twin by phone digits; only a few
-- hundred chats are blocked, so a partial index keeps that off the full table.
CREATE INDEX IF NOT EXISTS conversations_blocked_org_idx
ON conversations (organization_id, blocked_at DESC)
WHERE blocked_at IS NOT NULL;
