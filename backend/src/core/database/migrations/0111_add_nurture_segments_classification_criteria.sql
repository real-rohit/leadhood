ALTER TABLE "nurture_segments" ADD COLUMN IF NOT EXISTS "classification_criteria" jsonb DEFAULT '{}'::jsonb;
