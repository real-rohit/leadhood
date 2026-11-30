-- Rule replay test (self-improving rules, Phase B — docs/ai/self-improving-rules-design.md).
-- One row per replay run of a pending rule proposal (ai_learning_reviews): past AI replies are
-- re-drafted with the proposed rule set and judged. fail_* = replies logged as mistakes for the
-- proposal's cluster (fixed = new draft no longer makes the mistake); guard_* = good recent replies
-- that used the touched rules (regressed = new draft breaks a rule). cases = per-case JSON.
-- Nothing is sent to customers and no real conversation is written.
-- Undo: DROP TABLE IF EXISTS "ai_rule_replays";
CREATE TABLE IF NOT EXISTS "ai_rule_replays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "review_id" uuid NOT NULL REFERENCES "ai_learning_reviews"("id") ON DELETE CASCADE,
  "status" varchar(20) DEFAULT 'queued' NOT NULL,
  "max_cases" integer DEFAULT 30 NOT NULL,
  "fail_total" integer DEFAULT 0 NOT NULL,
  "fail_fixed" integer DEFAULT 0 NOT NULL,
  "guard_total" integer DEFAULT 0 NOT NULL,
  "guard_regressed" integer DEFAULT 0 NOT NULL,
  "cost_usd" numeric(12, 6) DEFAULT 0 NOT NULL,
  "cases" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "ai_rule_replays_review_idx" ON "ai_rule_replays" ("review_id", "created_at");
CREATE INDEX IF NOT EXISTS "ai_rule_replays_org_created_idx" ON "ai_rule_replays" ("organization_id", "created_at");
