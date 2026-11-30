-- Missing-info follow-up: owner on/off + mode per org / group / chain / step / form.
-- Additive only; nothing reads it until the owner turns a rule on.
CREATE TABLE IF NOT EXISTS "missing_info_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"scope" varchar(16) NOT NULL,
	"target_id" uuid,
	"enabled" boolean DEFAULT false NOT NULL,
	"mode" varchar(16) DEFAULT 'manual' NOT NULL,
	"assignee_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"due_hours" integer DEFAULT 24 NOT NULL,
	"updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "missing_info_rules_target_unique" ON "missing_info_rules" ("organization_id","scope",COALESCE("target_id",'00000000-0000-0000-0000-000000000000'::uuid));
