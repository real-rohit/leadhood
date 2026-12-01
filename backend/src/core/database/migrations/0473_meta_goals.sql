-- Aim the ads at buyers (package M1, modules/meta-ads-manager). Additive only.
-- The owner's "one budget change per campaign / ad set per day" cap counts today's set_budget rows
-- of one object in meta_ad_changes; this index keeps that count cheap. Goal proposals reuse
-- meta_ad_recommendations (kind 'switch_goal') and goal copies meta_ad_changes (action 'goal_copy'),
-- so no new table is needed.
CREATE INDEX IF NOT EXISTS "meta_ad_changes_object_action_idx"
  ON "meta_ad_changes" ("organization_id", "object_id", "action", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_recommendations_org_kind_idx"
  ON "meta_ad_recommendations" ("organization_id", "kind", "status");
