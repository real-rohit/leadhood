CREATE TABLE IF NOT EXISTS "ops_flow_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "name" varchar(255) NOT NULL,
  "description" text,
  "logical_template_id" uuid NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "status" "definition_status" DEFAULT 'draft' NOT NULL,
  "stages" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "published_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "ops_flow_templates_org_idx" ON "ops_flow_templates" ("organization_id");
CREATE INDEX IF NOT EXISTS "ops_flow_templates_logical_idx" ON "ops_flow_templates" ("logical_template_id");

CREATE TABLE IF NOT EXISTS "ops_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "template_id" uuid NOT NULL REFERENCES "ops_flow_templates"("id"),
  "template_version" integer DEFAULT 1 NOT NULL,
  "logical_template_id" uuid NOT NULL,
  "external_id" varchar(64) NOT NULL,
  "label" varchar(255) NOT NULL,
  "current_stage_id" varchar(64),
  "status" varchar(32) DEFAULT 'active' NOT NULL,
  "lead_id" uuid REFERENCES "leads"("id"),
  "conversation_id" uuid REFERENCES "conversations"("id"),
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "ops_records_org_idx" ON "ops_records" ("organization_id");
CREATE INDEX IF NOT EXISTS "ops_records_template_idx" ON "ops_records" ("template_id");
CREATE INDEX IF NOT EXISTS "ops_records_status_idx" ON "ops_records" ("organization_id", "status");
CREATE INDEX IF NOT EXISTS "ops_records_external_idx" ON "ops_records" ("organization_id", "external_id");

CREATE TABLE IF NOT EXISTS "ops_stage_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "record_id" uuid NOT NULL REFERENCES "ops_records"("id"),
  "stage_id" varchar(64) NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "submitted_by" uuid REFERENCES "users"("id"),
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "correction_of" uuid
);

CREATE INDEX IF NOT EXISTS "ops_stage_submissions_record_idx" ON "ops_stage_submissions" ("record_id");

CREATE TABLE IF NOT EXISTS "ops_record_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "record_id" uuid NOT NULL REFERENCES "ops_records"("id"),
  "event_type" varchar(64) NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "actor_id" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "ops_record_events_record_idx" ON "ops_record_events" ("record_id");
