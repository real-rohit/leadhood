-- AI Agent impact view: the agent's own MCP audit rows, found without scanning every audit row.
CREATE INDEX IF NOT EXISTS "mcp_audit_logs_assistant_idx" ON "mcp_audit_logs" ("organization_id", "created_at") WHERE ("arguments" ->> '_via') = 'assistant';
