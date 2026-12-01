-- 0221: Plan playground — teams (people) and plan cards (form / task / checklist / route on a day). Additive.
CREATE TABLE IF NOT EXISTS "work_teams" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "name" varchar(80) NOT NULL,
  "color" varchar(16),
  "lead_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "member_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "note" varchar(300),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_teams_org_idx" ON "work_teams" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plan_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "kind" varchar(16) NOT NULL,
  "title" varchar(255) NOT NULL,
  "note" text,
  "date" date NOT NULL,
  "end_date" date,
  "team_id" uuid,
  "user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "repeat" jsonb,
  "status" varchar(16) DEFAULT 'planned' NOT NULL,
  "made_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "plan_entries_org_date_idx" ON "plan_entries" ("organization_id", "date");
