-- 0366: follow-up rules start running (followup-rules-engine.service.ts).
-- live_since = when the rule was switched on; the engine only acts on events (our last message,
-- a proforma sent, a stage move, a buying signal) that happen after it, so turning a rule on never
-- messages old leads in bulk. Rules saved before the engine existed keep live_since NULL and do
-- nothing until the owner switches them on again. Additive only.
ALTER TABLE "followup_rules" ADD COLUMN IF NOT EXISTS "live_since" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_followups_rule_lead_idx" ON "lead_followups" ("triggered_by_rule_id", "lead_id") WHERE "triggered_by_rule_id" IS NOT NULL;
