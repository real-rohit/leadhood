-- G12.4: questions a business tracks in AI answers, and each weekly check of them.
CREATE TABLE IF NOT EXISTS "ai_visibility_questions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "question" varchar(300) NOT NULL,
  "source" varchar(16) DEFAULT 'owner' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_visibility_questions_org_q_uq" ON "ai_visibility_questions" ("organization_id", "question");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_visibility_checks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "question_id" uuid NOT NULL REFERENCES "ai_visibility_questions"("id") ON DELETE cascade,
  "question" varchar(300) NOT NULL,
  "engine" varchar(16) DEFAULT 'gemini' NOT NULL,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "mentioned" boolean DEFAULT false NOT NULL,
  "rank" integer,
  "cited" boolean DEFAULT false NOT NULL,
  "competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "answer" text,
  "error" varchar(300)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_checks_org_idx" ON "ai_visibility_checks" ("organization_id", "checked_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_checks_q_idx" ON "ai_visibility_checks" ("question_id", "checked_at");
