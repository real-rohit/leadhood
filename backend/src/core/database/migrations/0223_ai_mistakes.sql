-- AI mistake log (self-improving rules, Phase A — docs/ai/self-improving-rules-design.md).
-- One row per AI mistake or mistake signal: Validate catching a rule break in a draft, an agent
-- answering by hand right after the AI, playground coach feedback, Claude's Galti Zero audit.
-- kind: rule | knowledge | code | setting (null until classified). Only rule mistakes go to the
-- rule-review queue. Proposals point back with ai_learning_reviews.mistake_cluster_key.
-- Undo: DROP TABLE IF EXISTS "ai_mistakes"; ALTER TABLE "ai_learning_reviews" DROP COLUMN IF EXISTS "mistake_cluster_key";
CREATE TABLE IF NOT EXISTS "ai_mistakes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE SET NULL,
  "message_id" uuid REFERENCES "messages"("id") ON DELETE SET NULL,
  "kind" varchar(20),
  "cluster_key" varchar(120),
  "description" text NOT NULL,
  "evidence" text,
  "source" varchar(30) NOT NULL,
  "status" varchar(20) DEFAULT 'open' NOT NULL,
  "review_id" uuid REFERENCES "ai_learning_reviews"("id") ON DELETE SET NULL,
  "rule_id" uuid REFERENCES "ai_behavior_rules"("id") ON DELETE SET NULL,
  "dedupe_key" varchar(200),
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_mistakes_org_dedupe_uidx" ON "ai_mistakes" ("organization_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "ai_mistakes_org_cluster_idx" ON "ai_mistakes" ("organization_id", "cluster_key", "created_at");
CREATE INDEX IF NOT EXISTS "ai_mistakes_org_status_idx" ON "ai_mistakes" ("organization_id", "status", "created_at");
ALTER TABLE "ai_learning_reviews" ADD COLUMN IF NOT EXISTS "mistake_cluster_key" varchar(120);
