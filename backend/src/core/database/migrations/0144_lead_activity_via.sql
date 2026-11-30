-- Who-did-it channel for lead activities: changes made through an MCP client
-- (e.g. Claude) are recorded as via='mcp' so the timeline can say so.
ALTER TABLE "lead_activities" ADD COLUMN IF NOT EXISTS "via" varchar(16);
ALTER TABLE "lead_activities" ADD COLUMN IF NOT EXISTS "via_client" varchar(64);
