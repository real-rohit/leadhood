-- Behavior rule audience: all (default) | domestic | international. Country gating in the reply
-- prompt and Validate reads only this column. Every existing rule starts as 'all' (no behaviour
-- change); the owner sets international/domestic rules by hand (web rule editor / MCP).
-- Undo: ALTER TABLE "ai_behavior_rules" DROP COLUMN IF EXISTS "audience";
ALTER TABLE "ai_behavior_rules" ADD COLUMN IF NOT EXISTS "audience" varchar(20) DEFAULT 'all' NOT NULL;
