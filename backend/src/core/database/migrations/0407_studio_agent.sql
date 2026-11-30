-- Studio agent chat: one thread per Video Studio project; assistant turns keep an undo snapshot.
CREATE TABLE IF NOT EXISTS "studio_agent_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "project_id" uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE cascade,
  "user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "role" varchar(12) NOT NULL,
  "text" text DEFAULT '' NOT NULL,
  "steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "plan" jsonb,
  "refresh" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "snapshot" jsonb,
  "summary" text,
  "meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "undone" boolean DEFAULT false NOT NULL,
  "version_number" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_agent_messages_project_idx" ON "studio_agent_messages" ("project_id", "created_at");
