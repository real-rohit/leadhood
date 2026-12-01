-- 0362: Agent memory v2 — links between facts, or from a fact to a lead / product / member. Additive only.
CREATE TABLE IF NOT EXISTS "memory_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "from_fact" uuid NOT NULL REFERENCES "memory_facts"("id") ON DELETE CASCADE,
  "to_fact" uuid REFERENCES "memory_facts"("id") ON DELETE CASCADE,
  "entity_kind" text,
  "entity_id" uuid,
  "relation" text DEFAULT 'related' NOT NULL,
  "weight" real DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_links_from_idx" ON "memory_links" ("organization_id", "from_fact");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_links_to_idx" ON "memory_links" ("organization_id", "to_fact");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_links_entity_idx" ON "memory_links" ("organization_id", "entity_kind", "entity_id");
