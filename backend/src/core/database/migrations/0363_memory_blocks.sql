-- 0363: Agent memory v2 — small core blocks per scope (persona / business / working / summary),
-- always in the prompt, rewritten by the nightly reflect job. Additive only.
CREATE TABLE IF NOT EXISTS "memory_blocks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "scope_kind" text NOT NULL,
  "scope_id" uuid NOT NULL,
  "label" text NOT NULL,
  "text" text DEFAULT '' NOT NULL,
  "char_cap" integer DEFAULT 1200 NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "updated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_blocks_scope_label_uidx" ON "memory_blocks" ("organization_id", "scope_kind", "scope_id", "label");
