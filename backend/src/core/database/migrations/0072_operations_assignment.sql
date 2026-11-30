-- Operations assignment & department membership (Phase 1)

ALTER TABLE "ops_records"
  ADD COLUMN IF NOT EXISTS "assignee_id" uuid REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "owner_id" uuid REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "current_department" varchar(64);

CREATE INDEX IF NOT EXISTS "ops_records_assignee_idx"
  ON "ops_records" ("organization_id", "assignee_id");
CREATE INDEX IF NOT EXISTS "ops_records_department_idx"
  ON "ops_records" ("organization_id", "current_department");

CREATE TABLE IF NOT EXISTS "ops_department_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "department_key" varchar(64) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "ops_department_members_unique"
  ON "ops_department_members" ("organization_id", "department_key", "user_id");
CREATE INDEX IF NOT EXISTS "ops_department_members_org_idx"
  ON "ops_department_members" ("organization_id");
CREATE INDEX IF NOT EXISTS "ops_department_members_user_idx"
  ON "ops_department_members" ("organization_id", "user_id");
