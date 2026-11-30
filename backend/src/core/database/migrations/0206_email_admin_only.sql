-- Official Leadhood mailboxes (support@, billing@…) that only super admins see, open and change.
-- Undo: ALTER TABLE "email_addresses" DROP COLUMN IF EXISTS "admin_only";
ALTER TABLE "email_addresses" ADD COLUMN IF NOT EXISTS "admin_only" boolean DEFAULT false NOT NULL;
