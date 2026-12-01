-- Pipeline: each stage column lists its newest leads and counts them.
CREATE INDEX IF NOT EXISTS leads_live_org_stage_created_idx
ON leads (organization_id, stage_id, created_at DESC) INCLUDE (value)
WHERE deleted_at IS NULL;
--> statement-breakpoint
-- physicalCallSql dedup: the matching call-log row by agent + phone last 10 digits.
CREATE INDEX IF NOT EXISTS agent_phone_call_events_calllog_tail_idx
ON agent_phone_call_events (organization_id, user_id, (right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10)))
WHERE source = 'call_log';
--> statement-breakpoint
-- Log retention deletes by age.
CREATE INDEX IF NOT EXISTS whatsapp_webhook_logs_created_at_idx
ON whatsapp_webhook_logs (created_at);
