-- Chain start rule: a start-form entry starts an item only when it was filled inside an
-- entry of one of these forms (empty list = every start-form entry starts an item, as before).
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "start_from_form_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
