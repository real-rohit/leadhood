-- Behavior rules scoped to customer types (segment slugs; [] = every type). Additive only.
ALTER TABLE "ai_behavior_rules" ADD COLUMN IF NOT EXISTS "customer_types" jsonb NOT NULL DEFAULT '[]'::jsonb;
