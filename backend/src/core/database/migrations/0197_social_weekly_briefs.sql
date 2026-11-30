-- G1.3 weekly marketing brief (docs/future-plans/marketing-growth-roadmap.md). Additive only.
CREATE TABLE IF NOT EXISTS "social_weekly_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"week_start" date NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"metrics" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"source" varchar(16) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_weekly_briefs_org_week_uq" ON "social_weekly_briefs" ("organization_id", "week_start");
