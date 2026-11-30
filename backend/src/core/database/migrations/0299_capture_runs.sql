-- Capture run log: what the Leadhood Capture extension read and saved per site, its version, and whether a site reader broke. Additive.
CREATE TABLE IF NOT EXISTS "capture_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "site" varchar(40) NOT NULL,
  "kind" varchar(12) NOT NULL,
  "extension_version" varchar(20),
  "read" integer DEFAULT 0 NOT NULL,
  "saved" integer DEFAULT 0 NOT NULL,
  "skipped" integer DEFAULT 0 NOT NULL,
  "failed" integer DEFAULT 0 NOT NULL,
  "reader_broken" boolean DEFAULT false NOT NULL,
  "url" varchar(500),
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_runs_org_created_idx" ON "capture_runs" ("organization_id", "created_at");
