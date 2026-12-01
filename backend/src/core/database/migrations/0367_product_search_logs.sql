-- 0367: Product Discovery — one row per AI product search (what was asked, how it was read, what
-- was found), for the Recent searches list. Additive only.
CREATE TABLE IF NOT EXISTS "product_search_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "conversation_id" uuid,
  "source" varchar(32) DEFAULT 'ai_chat' NOT NULL,
  "query" text DEFAULT '' NOT NULL,
  "args" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "intent" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "outcome" varchar(32) NOT NULL,
  "match_mode" varchar(16) NOT NULL,
  "result_count" integer DEFAULT 0 NOT NULL,
  "results" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "had_photo" boolean DEFAULT false NOT NULL,
  "took_ms" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_search_logs_org_created_idx" ON "product_search_logs" ("organization_id", "created_at" DESC);
