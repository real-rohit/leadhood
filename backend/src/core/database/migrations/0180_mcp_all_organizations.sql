-- One MCP connection reaches every org where its user is owner or admin (docs/future-plans/multi-org-switcher-plan.md §10).
-- On for existing keys too: their owners/admins could connect each org anyway; switch off per key in Live Connect.
ALTER TABLE "mcp_api_keys" ADD COLUMN IF NOT EXISTS "all_organizations" boolean DEFAULT true NOT NULL;
