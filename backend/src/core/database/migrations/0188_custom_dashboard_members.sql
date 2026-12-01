-- 0188: custom dashboards for chosen members (one agent, or 2-3 agents) and the mobile app. Additive.
ALTER TABLE "custom_dashboards" ADD COLUMN IF NOT EXISTS "visible_to_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
-- Shown in the mobile app too. Off for every existing dashboard: those stay web only.
ALTER TABLE "custom_dashboards" ADD COLUMN IF NOT EXISTS "show_in_app" boolean DEFAULT false NOT NULL;
