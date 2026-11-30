-- Status planner: also put each status on Instagram / Facebook Stories, and videos as Reels. Additive.
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "also_instagram_story" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "also_facebook_story" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "also_reels" boolean DEFAULT false NOT NULL;
