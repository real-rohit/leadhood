-- Bot review v2 (fix package F3, modules/support-desk). Additive only.
-- bot_review_verdicts: one row per action a team member took on a bot review card in the WhatsApp
-- review group: correct, wrong (with the right answer) or give to a person. Feeds the daily summary
-- (Correct / Wrong counts, top reasons) and links a "wrong" to the learning candidate it became.
-- The reply message, the brain v3 turn and the customer message are kept by id; the staff text is
-- kept here because it is the evidence the owner approves.
-- Row-level security is the second wall behind the org filter in every query.
CREATE TABLE IF NOT EXISTS "bot_review_verdicts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" uuid,
  "conversation_id" uuid,
  "message_id" uuid,
  "customer_message_id" uuid,
  "turn_row_id" uuid,
  "engine" varchar(8) NOT NULL,
  "verdict" varchar(16) NOT NULL,
  "right_answer" text,
  "reason" text,
  "actor_user_id" uuid,
  "actor_phone" varchar(20),
  "actor_role" varchar(32),
  "via" varchar(16) DEFAULT 'text' NOT NULL,
  "candidate_id" uuid,
  "outcome" varchar(32) DEFAULT 'saved' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bot_review_verdicts_verdict_chk" CHECK ("verdict" IN ('correct', 'wrong', 'person')),
  CONSTRAINT "bot_review_verdicts_engine_chk" CHECK ("engine" IN ('v3', 'old'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_review_verdicts_org_created_idx" ON "bot_review_verdicts" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_review_verdicts_turn_idx" ON "bot_review_verdicts" ("organization_id", "turn_row_id");
--> statement-breakpoint
ALTER TABLE "bot_review_verdicts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bot_review_verdicts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "bot_review_verdicts_org" ON "bot_review_verdicts"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
