-- Discovery test set (chat brain v3, package D6): the evaluations tables now hold two kinds of runs.
-- chat = golden-set scoring of a reply path (P0); discovery = product search scored on the discovery
-- golden set. Additive only; existing rows are chat runs.
ALTER TABLE "evaluations" ADD COLUMN IF NOT EXISTS "kind" varchar(20) DEFAULT 'chat' NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluations_org_kind_created_idx" ON "evaluations" ("organization_id", "kind", "created_at");
