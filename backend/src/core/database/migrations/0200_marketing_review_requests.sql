-- G2.4 customer photo and review requests after a won deal (docs/future-plans/marketing-growth-roadmap.md). Additive only.
CREATE TABLE IF NOT EXISTS "marketing_review_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
	"customer_id" uuid,
	"conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
	"status" varchar(16) DEFAULT 'sending' NOT NULL,
	"sent_via" varchar(16),
	"sent_at" timestamp with time zone,
	"replied_at" timestamp with time zone,
	"reply_text" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"consent" boolean DEFAULT false NOT NULL,
	"testimonial_id" uuid,
	"post_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "marketing_review_requests_lead_uq" ON "marketing_review_requests" ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_review_requests_org_status_idx" ON "marketing_review_requests" ("organization_id","status","sent_at");
