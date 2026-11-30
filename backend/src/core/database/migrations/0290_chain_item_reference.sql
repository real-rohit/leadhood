-- How a chain's items are found in free text (group step updates). Additive only.
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "alt_key_fields" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "reference_pattern" varchar(200);
