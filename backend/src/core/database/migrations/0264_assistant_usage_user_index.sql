-- AI Agent spend / health reads over ai_usage_logs per member (spec §3.15, 0227/0228 precedent).
-- Prod: built by hand first with CREATE INDEX CONCURRENTLY IF NOT EXISTS (after the owner's go-ahead),
-- so this statement is a no-op there; locally it builds inside the boot transaction (small table).
-- Nothing on a request path depends on it (spend counters live in Redis).
CREATE INDEX IF NOT EXISTS "ai_usage_logs_assistant_user_idx"
  ON "ai_usage_logs" ("organization_id", "user_id", "created_at")
  WHERE "operation_type" LIKE 'staff_assistant%';
