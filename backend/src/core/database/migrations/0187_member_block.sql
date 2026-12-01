-- 0187: block a member's access to one organization (data stays put). Additive.
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "blocked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "blocked_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "block_reason" text;
