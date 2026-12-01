-- Classification replay runs: accuracy of the decisions model on staff-confirmed customer types. Additive only.
CREATE TABLE IF NOT EXISTS "nurture_segment_replays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "status" varchar(20) NOT NULL DEFAULT 'queued',
  "provider" varchar(20),
  "model" varchar(120),
  "max_cases" integer NOT NULL DEFAULT 30,
  "total" integer NOT NULL DEFAULT 0,
  "correct" integer NOT NULL DEFAULT 0,
  "provisional" integer NOT NULL DEFAULT 0,
  "wrong" integer NOT NULL DEFAULT 0,
  "none" integer NOT NULL DEFAULT 0,
  "would_auto_apply_wrong" integer NOT NULL DEFAULT 0,
  "cases" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "cost_usd" numeric(12,6) NOT NULL DEFAULT 0,
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "nurture_segment_replays_org_created_idx" ON "nurture_segment_replays" ("organization_id", "created_at");
