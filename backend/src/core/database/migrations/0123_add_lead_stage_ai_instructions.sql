-- §10bc: per-stage AI instructions (replaces the retired process engine's closing mode). Additive.
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "ai_instructions" text;
