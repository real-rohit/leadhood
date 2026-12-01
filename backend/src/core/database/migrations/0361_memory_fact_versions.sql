-- 0361: Agent memory v2 — every text change, supersede, archive and delete of a fact. Additive only.
CREATE TABLE IF NOT EXISTS "memory_fact_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "fact_id" uuid NOT NULL REFERENCES "memory_facts"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "text" text NOT NULL,
  "changed_by" uuid,
  "change" text DEFAULT 'edit' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_fact_versions_fact_idx" ON "memory_fact_versions" ("organization_id", "fact_id", "version");
