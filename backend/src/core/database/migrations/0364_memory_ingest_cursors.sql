-- 0364: Agent memory v2 — where the background ingest stopped per scope + source, and whether new
-- rows wait (dirty_at, pending_count) for the debounced run. Additive only.
CREATE TABLE IF NOT EXISTS "memory_ingest_cursors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "scope_kind" text NOT NULL,
  "scope_id" uuid NOT NULL,
  "source" text NOT NULL,
  "last_at" timestamp with time zone,
  "last_id" text,
  "pending_count" integer DEFAULT 0 NOT NULL,
  "dirty_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_ingest_cursors_uidx" ON "memory_ingest_cursors" ("organization_id", "scope_kind", "scope_id", "source");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_ingest_cursors_dirty_idx" ON "memory_ingest_cursors" ("dirty_at") WHERE "dirty_at" IS NOT NULL;
