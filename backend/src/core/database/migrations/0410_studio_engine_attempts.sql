-- Video Studio quality tiers: every engine tried for a tier clip (fallback rate, circuit breaker). Additive only.
CREATE TABLE IF NOT EXISTS "studio_engine_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "chain_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "tier" varchar(20) NOT NULL,
  "provider" varchar(40) NOT NULL,
  "model" varchar(160) NOT NULL,
  "attempt" integer DEFAULT 0 NOT NULL,
  "status" varchar(12) NOT NULL,
  "job_id" text,
  "reason" text,
  "request" jsonb,
  "credits_quoted" numeric(14, 4),
  "provider_cost_usd" numeric(14, 6),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_engine_attempts_chain_idx" ON "studio_engine_attempts" ("chain_id", "attempt");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_engine_attempts_provider_idx" ON "studio_engine_attempts" ("provider", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_engine_attempts_org_idx" ON "studio_engine_attempts" ("organization_id", "created_at");
