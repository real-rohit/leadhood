-- Task Engine Phase 2 · S6 (docs/task-engine-phase2-plan.md §3.2): frozen weekly scores and signed weekly commitments. Additive only; two new empty tables.
CREATE TABLE IF NOT EXISTS "work_week_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"week_start" date NOT NULL,
	"work_kind" varchar(16) NOT NULL,
	"planned" integer DEFAULT 0 NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"done_in_plan" integer DEFAULT 0 NOT NULL,
	"late" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_week_scores_unique" ON "work_week_scores" ("organization_id", "user_id", "week_start", "work_kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_week_scores_org_week_idx" ON "work_week_scores" ("organization_id", "week_start");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_commitments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"week_start" date NOT NULL,
	"not_done_pct" integer,
	"late_pct" integer,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"signed_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_commitments_unique" ON "work_commitments" ("organization_id", "user_id", "week_start");
