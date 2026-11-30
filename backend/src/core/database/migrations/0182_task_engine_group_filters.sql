-- Task Engine groups plan G3: forms can sit in the owner's groups (filters, group pages).
ALTER TABLE "ops_forms" ADD COLUMN IF NOT EXISTS "group_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
