-- Pick-up step: its people take a waiting item from other steps (Dressing from Gantry). Additive only.
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "pick_up" jsonb;
