-- Status planner: post the newest HeyGen avatar video first (switch per plan, on by default). Additive.
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "prioritize_heygen" boolean DEFAULT true NOT NULL;
