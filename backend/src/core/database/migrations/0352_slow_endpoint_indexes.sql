-- Slow endpoints on prod (Nov 2026): call reports / Calls dashboard, call journal sync and the
-- products list search. Each expression matches its query textually so the planner can use it.
-- All additive. They build inside the boot migration (a few seconds on prod sizes, writes to
-- these tables wait meanwhile). To avoid that wait, run
-- scripts/ops/create_slow_endpoint_indexes_concurrently.sql on prod first; this file is then a no-op.

-- Calls list / summaries / link pass filter a range of COALESCE(called_at, created_at)
-- (phoneCallOccurredAtSql). The called_at indexes cannot serve that, so each load scanned the
-- org's whole call ledger.
CREATE INDEX IF NOT EXISTS agent_phone_call_events_org_source_occurred_idx
ON agent_phone_call_events (organization_id, source, (COALESCE(called_at, created_at)));
--> statement-breakpoint
-- Same range for one agent (agent Calls tab, journal sync link sweep, nearby-duplicate check).
CREATE INDEX IF NOT EXISTS agent_phone_call_events_org_user_occurred_idx
ON agent_phone_call_events (organization_id, user_id, (COALESCE(called_at, created_at)));
--> statement-breakpoint
-- copyRecordingOntoCallLog: the agent's recording that started within 5 s of the call.
CREATE INDEX IF NOT EXISTS agent_phone_call_events_recording_start_idx
ON agent_phone_call_events (organization_id, user_id, started_at)
WHERE source = 'recording' AND has_recording = true;
--> statement-breakpoint
-- CRM match for a call-log number (findCrmMatchForPhone) looks customers up by the phone's last
-- 10 digits; without this each unmatched call scanned the org's customers.
CREATE INDEX IF NOT EXISTS customers_org_phone_tail_idx
ON customers (organization_id, (right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10)));
--> statement-breakpoint
-- Products list search (productSearchTextSql): one trigram index over every searched field.
CREATE INDEX IF NOT EXISTS products_search_text_trgm_idx
ON products USING gin ((coalesce(name, '') || ' ' || coalesce(description, '') || ' ' || coalesce(slug, '') || ' ' || coalesce(metadata->>'product_name', '') || ' ' || coalesce(metadata->>'block_name', '') || ' ' || coalesce(metadata->>'color', '') || ' ' || coalesce(metadata->>'category_name', '')) gin_trgm_ops);
