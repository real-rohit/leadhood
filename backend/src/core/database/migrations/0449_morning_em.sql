CREATE TABLE IF NOT EXISTS "morning_em_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "day" varchar(10) NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "prep_status" varchar(16) DEFAULT 'pending' NOT NULL,
  "prep" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "score" integer,
  "flagged" boolean DEFAULT false NOT NULL,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "morning_em_sessions_member_day_uq" ON "morning_em_sessions" ("organization_id","user_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "morning_em_sessions_org_day_idx" ON "morning_em_sessions" ("organization_id","day");
