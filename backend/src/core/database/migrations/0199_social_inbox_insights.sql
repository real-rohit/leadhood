-- G2.2 post ideas from customer questions (docs/future-plans/marketing-growth-roadmap.md). Additive only.
CREATE TABLE IF NOT EXISTS "social_inbox_insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"topics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"questions_found" integer DEFAULT 0 NOT NULL,
	"period_days" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_inbox_insights_org_uq" ON "social_inbox_insights" ("organization_id");
