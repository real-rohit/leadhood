-- Social AI content engine (Phase S2): per-org brand voice / strategy / budget, and
-- format + a compact caption embedding on posts for repetition checks. Additive only.
CREATE TABLE IF NOT EXISTS "social_content_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL UNIQUE REFERENCES "organizations"("id") ON DELETE cascade,
	"strategy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"banned_phrases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"voice_examples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"monthly_budget_usd" numeric(10, 2) DEFAULT '5' NOT NULL,
	"auto_plan" boolean DEFAULT false NOT NULL,
	"last_run" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS "format" varchar(32);
--> statement-breakpoint
-- First 256 dims of the caption embedding, re-normalised (OpenAI text-embedding-3 and Gemini
-- embeddings are Matryoshka-trained, so the prefix is a valid smaller embedding). Small enough
-- for an HNSW index, so repetition checks stay fast as posts from every org accumulate.
ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS "embedding" vector(256);
--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS "embedding_model" varchar(128);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_source_created_idx" ON "social_posts" ("source","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_posts_embedding_hnsw_idx" ON "social_posts" USING hnsw ("embedding" vector_cosine_ops) WHERE "embedding" IS NOT NULL;
