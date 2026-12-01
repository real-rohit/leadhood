-- AI Brain (addendum B1): memory items per member (rules / customers / preferences …) and the brain
-- event trail. Backfills today's assistant_memories.facts as 'other' items (scrub runs on new writes;
-- scripts/dev/scrub-memory-items.mjs is the one-off for old rows, owner's call). Additive only.
CREATE TABLE IF NOT EXISTS "assistant_memory_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "text" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'other',
  "source" text NOT NULL DEFAULT 'copilot_inferred',
  "source_ref" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "confidence" real NOT NULL DEFAULT 0.7,
  "pinned" boolean NOT NULL DEFAULT false,
  "used_count" integer NOT NULL DEFAULT 0,
  "last_used_at" timestamptz,
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz,
  "deleted_by" uuid
);
CREATE INDEX IF NOT EXISTS "assistant_memory_items_user_idx" ON "assistant_memory_items" ("organization_id", "user_id", "deleted_at", "pinned", "updated_at");
CREATE INDEX IF NOT EXISTS "assistant_memory_items_lead_idx" ON "assistant_memory_items" ("organization_id", "user_id", "kind", ("source_ref"->>'leadId')) WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_memory_items_text_uq" ON "assistant_memory_items" ("organization_id", "user_id", md5(lower("text"))) WHERE "deleted_at" IS NULL;
INSERT INTO "assistant_memory_items" ("organization_id", "user_id", "text", "kind", "source", "confidence")
SELECT m."organization_id", m."user_id", left(f.value, 240), 'other', 'copilot_inferred', 0.6
FROM "assistant_memories" m, jsonb_array_elements_text(m."facts") f
WHERE length(f.value) > 0
ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS "assistant_brain_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid,
  "kind" text NOT NULL,
  "by_user_id" uuid,
  "ref" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "before" jsonb,
  "after" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "assistant_brain_events_user_idx" ON "assistant_brain_events" ("organization_id", "user_id", "created_at");
