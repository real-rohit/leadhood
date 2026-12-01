ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "reports_to_user_id" uuid;--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "can_see_unassigned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_reports_to_user_id_users_id_fk" FOREIGN KEY ("reports_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_membership_reports_to_idx" ON "organization_memberships" USING btree ("reports_to_user_id");
