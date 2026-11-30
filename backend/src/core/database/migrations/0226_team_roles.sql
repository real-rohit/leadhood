-- 0226: Roles inside teams (worker / supervisor / pc / manager + the owner's own). Additive.
CREATE TABLE IF NOT EXISTS "work_team_roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "key" varchar(40) NOT NULL,
  "name" varchar(60) NOT NULL,
  "gets_work" boolean DEFAULT false NOT NULL,
  "told_when_late" boolean DEFAULT false NOT NULL,
  "can_edit_team" boolean DEFAULT false NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_team_roles_org_idx" ON "work_team_roles" ("organization_id");
--> statement-breakpoint
ALTER TABLE "work_teams" ADD COLUMN IF NOT EXISTS "member_roles" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_teams" ADD COLUMN IF NOT EXISTS "late_told_on" date;
