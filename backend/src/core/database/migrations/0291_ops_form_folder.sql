-- Folder for each form on the forms list (owner's own grouping). Additive only.
ALTER TABLE "ops_forms" ADD COLUMN IF NOT EXISTS "folder" varchar(120);
