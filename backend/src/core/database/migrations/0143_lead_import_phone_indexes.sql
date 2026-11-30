-- Bulk import duplicate checks and conversation reuse compare phone suffixes.
-- Match the runtime expressions exactly so large imports avoid repeated scans.
CREATE INDEX IF NOT EXISTS leads_import_phone_tail_idx
ON leads (organization_id, (right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10)))
WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS conversations_import_phone_tail_idx
ON conversations (organization_id, (right(regexp_replace(coalesce(customer_phone, ''), '[^0-9]', '', 'g'), 10)))
WHERE deleted_at IS NULL;
