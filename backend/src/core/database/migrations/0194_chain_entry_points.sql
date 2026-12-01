-- 0194: owner-set entry points on a chain: forms that become buttons on the Tasks page, and whose entries who may fix. Additive.
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "entry_points" jsonb DEFAULT '[]'::jsonb NOT NULL;
