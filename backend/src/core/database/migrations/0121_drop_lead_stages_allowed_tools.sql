-- §10az: lead_stages.allowed_tools was stored but never enforced by the reply engine (the
-- scopeToolsForStage helper was never called) and unused on prod (0 of 95 stages set). Removed so
-- nobody configures something that does nothing.
ALTER TABLE "lead_stages" DROP COLUMN IF EXISTS "allowed_tools";
