-- 0360: Agent memory v2 (docs/agent-memory/PLAN.md). One fact per row, scoped to org / member /
-- employee / lead / vendor, with validity dates (a changed fact closes the old row, never deletes it).
-- tsv uses the 'simple' config so Hinglish / Hindi words are kept as they are. No vector index yet:
-- every query is scoped by org + scope (a few hundred rows), so an exact scan is fast. Additive only.
CREATE TABLE IF NOT EXISTS "memory_facts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "scope_kind" text NOT NULL,
  "scope_id" uuid NOT NULL,
  "mem_type" text DEFAULT 'semantic' NOT NULL,
  "slot_key" text,
  "text" text NOT NULL,
  "embedding" vector(3072),
  "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("text", ''))) STORED,
  "importance" real DEFAULT 0.5 NOT NULL,
  "confidence" real DEFAULT 0.7 NOT NULL,
  "provenance" text DEFAULT 'self' NOT NULL,
  "trusted" boolean DEFAULT false NOT NULL,
  "pinned" boolean DEFAULT false NOT NULL,
  "valid_from" timestamp with time zone DEFAULT now() NOT NULL,
  "valid_to" timestamp with time zone,
  "superseded_by" uuid,
  "source_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "used_count" integer DEFAULT 0 NOT NULL,
  "last_used_at" timestamp with time zone,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "archived_at" timestamp with time zone,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_facts_scope_live_idx" ON "memory_facts" ("organization_id", "scope_kind", "scope_id") WHERE "valid_to" IS NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_facts_slot_live_uidx" ON "memory_facts" ("organization_id", "scope_kind", "scope_id", "slot_key") WHERE "slot_key" IS NOT NULL AND "valid_to" IS NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_facts_scope_all_idx" ON "memory_facts" ("organization_id", "scope_kind", "scope_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_facts_tsv_idx" ON "memory_facts" USING gin ("tsv");
