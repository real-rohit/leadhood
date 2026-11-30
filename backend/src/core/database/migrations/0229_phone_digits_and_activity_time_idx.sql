-- Phone search (calling app looks up every number): LIKE '%digits%' on the digits of the phone,
-- served by trigram indexes instead of scanning every chat/lead (146ms -> 23ms, ~900ms under load).
CREATE INDEX IF NOT EXISTS conversations_phone_digits_trgm_idx
ON conversations USING gin ((regexp_replace(COALESCE(customer_phone, ''), '[^0-9]', '', 'g')) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS leads_phone_digits_trgm_idx
ON leads USING gin ((regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')) gin_trgm_ops);
--> statement-breakpoint
-- "Activities in the last N days" (inbox newAssigned facet, reports) had no org + time index.
CREATE INDEX IF NOT EXISTS lead_activities_org_created_idx
ON lead_activities (organization_id, created_at DESC);
