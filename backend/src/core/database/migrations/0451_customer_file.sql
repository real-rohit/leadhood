-- Chat brain v3, package P5: customer file, buyer-mind state, deal memory
-- (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.3, top-seller-agent-deep-dive-2026-11.md §2.1-2.9).
-- Additive only. Every statement is IF NOT EXISTS so a local DB that already has it is fine.

-- How sure a fact is: verified (owner / staff / system record), stated (the customer said it),
-- inferred (the model concluded it), statistical (a pattern over many episodes, with sample size).
ALTER TABLE "memory_facts" ADD COLUMN IF NOT EXISTS "fact_class" text;
--> statement-breakpoint
-- When the fact must be checked again (prices, stock, freight change). Null = no date.
ALTER TABLE "memory_facts" ADD COLUMN IF NOT EXISTS "review_at" timestamp with time zone;
--> statement-breakpoint
-- Which part of the customer file a lead fact belongs to: identity, project, taste, shown, objection,
-- promise, relationship, state, other. Null on old rows (read as "other", or from the slot key).
ALTER TABLE "memory_facts" ADD COLUMN IF NOT EXISTS "topic" text;
--> statement-breakpoint
-- Old rows: class from provenance (owner / staff / system → verified, customer / vendor → stated,
-- self → inferred). About 5,300 rows on prod; one pass.
UPDATE "memory_facts" SET "fact_class" = CASE
    WHEN "provenance" IN ('owner', 'staff', 'system') THEN 'verified'
    WHEN "provenance" IN ('customer', 'vendor') THEN 'stated'
    ELSE 'inferred'
  END
WHERE "fact_class" IS NULL;
--> statement-breakpoint
ALTER TABLE "memory_facts" ALTER COLUMN "fact_class" SET DEFAULT 'inferred';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_facts_review_idx" ON "memory_facts" ("organization_id", "review_at")
  WHERE "review_at" IS NOT NULL AND "valid_to" IS NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
-- Meaning search across a whole org (business facts, "customers like you"). The column is vector(3072):
-- pgvector HNSW allows at most 2,000 dimensions for vector, 4,000 for halfvec, so the index is on the
-- halfvec cast (pgvector >= 0.7; local and prod run 0.8). A query uses it only when it orders by the
-- same expression: (embedding::halfvec(3072)) <=> $1::halfvec(3072). In-scope recall keeps its exact
-- scan on the btree scope index (scopes are small).
CREATE INDEX IF NOT EXISTS "memory_facts_embedding_hnsw_idx" ON "memory_facts"
  USING hnsw (("embedding"::halfvec(3072)) halfvec_cosine_ops)
  WHERE "embedding" IS NOT NULL AND "deleted_at" IS NULL AND "valid_to" IS NULL;
--> statement-breakpoint
-- Buyer-mind state: one row per lead, rewritten by the quiet-chat job (one model call per quiet
-- conversation), never inside the customer's turn. Each field keeps its standing
-- (stated / inferred / confirmed); staff corrections are kept in the same JSON.
CREATE TABLE IF NOT EXISTS "lead_buyer_states" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "state" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "version" integer DEFAULT 0 NOT NULL,
  -- Newest chat message the job read; a newer one makes the lead due again.
  "source_last_message_at" timestamp with time zone,
  "computed_at" timestamp with time zone,
  "model" text,
  "prompt_tokens" integer,
  "completion_tokens" integer,
  "last_error" text,
  "updated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_buyer_states_lead_uidx" ON "lead_buyer_states" ("organization_id", "lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_buyer_states_computed_idx" ON "lead_buyer_states" ("organization_id", "computed_at");
