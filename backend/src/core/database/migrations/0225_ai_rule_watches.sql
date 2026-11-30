-- Rule watch after approval (self-improving rules, Phase C — docs/ai/self-improving-rules-design.md).
-- One row per approved rule proposal that names a mistake cluster: the cluster's mistake rate
-- (mistakes per 100 AI replies) in the 14 days before approval, then the same rate 7 and 14 days
-- after. verdict: watching | working | not_working | regressed | not_selected | closed.
-- check_7d_at / check_14d_at = when that check ran (null = not yet).
-- Undo: DROP TABLE IF EXISTS "ai_rule_watches";
CREATE TABLE IF NOT EXISTS "ai_rule_watches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "rule_id" uuid NOT NULL REFERENCES "ai_behavior_rules"("id") ON DELETE CASCADE,
  "review_id" uuid REFERENCES "ai_learning_reviews"("id") ON DELETE SET NULL,
  "cluster_key" varchar(120) NOT NULL,
  "approved_at" timestamp with time zone NOT NULL,
  "baseline_rate" numeric(10, 2),
  "baseline_count" integer DEFAULT 0 NOT NULL,
  "baseline_replies" integer DEFAULT 0 NOT NULL,
  "baseline_blocks" integer DEFAULT 0 NOT NULL,
  "check_7d_at" timestamp with time zone,
  "check_14d_at" timestamp with time zone,
  "rate_7d" numeric(10, 2),
  "rate_14d" numeric(10, 2),
  "verdict" varchar(20) DEFAULT 'watching' NOT NULL,
  "verdict_reason" text,
  "followup_review_id" uuid REFERENCES "ai_learning_reviews"("id") ON DELETE SET NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "ai_rule_watches_org_rule_idx" ON "ai_rule_watches" ("organization_id", "rule_id", "created_at");
CREATE INDEX IF NOT EXISTS "ai_rule_watches_due_idx" ON "ai_rule_watches" ("approved_at") WHERE "check_14d_at" IS NULL;
