-- LinkedIn outreach queue: builders' owners / purchase heads to connect with (AI writes the note, a person presses Send). Additive.
CREATE TABLE IF NOT EXISTS "linkedin_targets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "profile_url" text,
  "profile_slug" varchar(200),
  "name" varchar(200) NOT NULL,
  "title" varchar(300),
  "company" varchar(300),
  "city" varchar(120),
  "project" varchar(300),
  "source" varchar(12) NOT NULL,
  "notes" text,
  "drafts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "message_drafts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'new' NOT NULL,
  "claimed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "claimed_at" timestamp with time zone,
  "final_note" text,
  "sent_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "sent_at" timestamp with time zone,
  "accepted_at" timestamp with time zone,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "final_message" text,
  "messaged_at" timestamp with time zone,
  "skip_reason" varchar(40),
  "done_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "added_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "linkedin_targets_org_slug_uidx" ON "linkedin_targets" ("organization_id", "profile_slug") WHERE profile_slug IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "linkedin_targets_org_status_idx" ON "linkedin_targets" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "linkedin_targets_sent_idx" ON "linkedin_targets" ("organization_id", "sent_by", "sent_at");
