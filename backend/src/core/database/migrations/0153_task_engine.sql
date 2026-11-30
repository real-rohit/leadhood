-- Task Engine (docs/task-engine-plan.md): FMS chains, steps, per-block instances, task event log, and FMS links on tasks. Additive only.
ALTER TYPE "task_status" ADD VALUE IF NOT EXISTS 'skipped';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "process_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"name" varchar(255) NOT NULL,
	"kind" varchar(16) DEFAULT 'fms' NOT NULL,
	"subject_type" varchar(16) DEFAULT 'block' NOT NULL,
	"start_form_id" uuid REFERENCES "ops_forms"("id") ON DELETE set null,
	"subject_key_field" varchar(128),
	"info_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_templates_org_idx" ON "process_templates" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "process_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"template_id" uuid NOT NULL REFERENCES "process_templates"("id") ON DELETE cascade,
	"key" varchar(64) NOT NULL,
	"name" varchar(255) NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"form_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"assignee_mode" varchar(16) DEFAULT 'anyone' NOT NULL,
	"assignee_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sla_hours" integer,
	"sla_from" varchar(16) DEFAULT 'prev_done' NOT NULL,
	"sla_anchor_step_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"proof" varchar(16) DEFAULT 'form' NOT NULL,
	"kitting_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_steps_template_idx" ON "process_steps" ("template_id","seq");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "process_steps_template_key" ON "process_steps" ("template_id","key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "process_instances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"template_id" uuid NOT NULL REFERENCES "process_templates"("id") ON DELETE cascade,
	"subject_key" varchar(255),
	"subject_submission_id" uuid REFERENCES "ops_form_submissions"("id") ON DELETE set null,
	"parent_instance_id" uuid,
	"current_step_id" uuid REFERENCES "process_steps"("id") ON DELETE set null,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "process_instances_subject_unique" ON "process_instances" ("organization_id","template_id","subject_submission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_instances_org_status_idx" ON "process_instances" ("organization_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_instances_subject_key_idx" ON "process_instances" ("organization_id","subject_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_instances_parent_idx" ON "process_instances" ("parent_instance_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "task_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"task_id" uuid,
	"instance_id" uuid,
	"submission_id" uuid,
	"actor_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"event" varchar(32) NOT NULL,
	"note" varchar(1000),
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_events_task_idx" ON "task_events" ("task_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_events_instance_idx" ON "task_events" ("instance_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_events_submission_idx" ON "task_events" ("submission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_events_org_idx" ON "task_events" ("organization_id","created_at");
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "process_instance_id" uuid;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "process_step_id" uuid;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "form_submission_id" uuid;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "escalation_level" smallint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "candidate_user_ids" jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_process_instance_idx" ON "tasks" ("process_instance_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_candidate_users_idx" ON "tasks" USING gin ("candidate_user_ids");
