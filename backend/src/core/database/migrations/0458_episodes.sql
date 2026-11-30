-- Chat brain v3, package P7: episodes and background thinking (modules/episodes).
-- Design: docs/ai/continuous-learning-memory-architecture-2026-11.md §2.2,
-- docs/ai/top-seller-agent-deep-dive-2026-11.md §2.4, §2.5, §4.6.
-- Additive only, every statement IF NOT EXISTS. Row-level security on all four tables: a session sees a
-- row only when app.current_org_id (set per transaction by modules/episodes/episodes-db.util.ts) is its
-- org; FORCE applies it to the table owner too. A superuser role bypasses RLS in Postgres, so the wall
-- holds for every non-superuser role that reads these tables. Every query also filters by org.

-- One conversation stretch with one customer, closed by an outcome or by 7 quiet days.
CREATE TABLE IF NOT EXISTS "episodes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE CASCADE,
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  -- Ledger range (conversation_events) the stretch covers; null when the org's ledger was off.
  "first_event_id" uuid,
  "last_event_id" uuid,
  -- Message range (messages); the idempotency key is the first message of the stretch.
  "first_message_id" uuid NOT NULL,
  "last_message_id" uuid NOT NULL,
  "message_count" integer DEFAULT 0 NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "ended_at" timestamp with time zone NOT NULL,
  -- outcome = closed by a won / lost / visit / paid moment; quiet = 7 days without a message.
  "close_reason" varchar(16) NOT NULL,
  -- customerType, productFamily, city, use, budgetBand, jobSizeSqft, source (+ where each came from).
  "situation" jsonb DEFAULT '{}'::jsonb NOT NULL,
  -- city|use|budgetBand|customerType, lower case; "customers like you" and the org + segment index.
  "segment_key" text,
  "objections" jsonb DEFAULT '[]'::jsonb NOT NULL,
  -- What the seller did, in order: [{ "actor": "ai" | "staff", "move": "asked use" }].
  "moves" jsonb DEFAULT '[]'::jsonb NOT NULL,
  -- ai | human | both | none
  "who_handled" varchar(8) NOT NULL,
  -- won | lost | visit | no_response | went_quiet
  "outcome" varchar(24) NOT NULL,
  "outcome_reason" text,
  "outcome_at" timestamp with time zone,
  -- What the buyer chose (won episodes): product names / ids and where that came from (proforma or chat).
  "chose" jsonb DEFAULT '{}'::jsonb NOT NULL,
  -- Graded by the builder: answered, repeated, grounded, score 0-100, note.
  "quality" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "agent_version_id" uuid,
  "summary" text DEFAULT '' NOT NULL,
  "embedding" vector(3072),
  "model" text,
  "prompt_tokens" integer DEFAULT 0 NOT NULL,
  "completion_tokens" integer DEFAULT 0 NOT NULL,
  "cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "episodes_stretch_uidx" ON "episodes" ("organization_id", "conversation_id", "first_message_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "episodes_org_lead_idx" ON "episodes" ("organization_id", "lead_id", "ended_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "episodes_org_segment_idx" ON "episodes" ("organization_id", "segment_key", "outcome");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "episodes_org_conv_idx" ON "episodes" ("organization_id", "conversation_id", "ended_at");
--> statement-breakpoint
-- pgvector HNSW allows 2,000 dims for vector, 4,000 for halfvec: index the halfvec cast (as 0451 does).
CREATE INDEX IF NOT EXISTS "episodes_embedding_hnsw_idx" ON "episodes"
  USING hnsw (("embedding"::halfvec(3072)) halfvec_cosine_ops)
  WHERE "embedding" IS NOT NULL;
--> statement-breakpoint
-- Links from an episode to product family, objection, city, customer type, use, budget band, outcome
-- (A-MEM style; memory_links only links memory_facts, so episodes get their own small table).
CREATE TABLE IF NOT EXISTS "episode_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "episode_id" uuid NOT NULL REFERENCES "episodes"("id") ON DELETE CASCADE,
  "kind" varchar(24) NOT NULL,
  "value" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "episode_links_uidx" ON "episode_links" ("episode_id", "kind", "value");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "episode_links_org_kind_value_idx" ON "episode_links" ("organization_id", "kind", "value");
--> statement-breakpoint
-- Thinking while the customer is away: one row per lead, rewritten when the chat goes quiet. Never sent.
CREATE TABLE IF NOT EXISTS "lead_quiet_preps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE SET NULL,
  -- Newest chat message the job read; a newer message makes the prep stale and the lead due again.
  "source_last_message_at" timestamp with time zone,
  -- [{ "question", "answer" | null, "grounding": [{ "kind", "ref", "text" }], "needsTeam" }]
  "likely_questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  -- { "move", "why" }
  "next_move" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "followup_at" timestamp with time zone,
  "followup_why" text,
  "customers_like_you" jsonb,
  "status" varchar(16) DEFAULT 'ready' NOT NULL,
  "model" text,
  "prompt_tokens" integer DEFAULT 0 NOT NULL,
  "completion_tokens" integer DEFAULT 0 NOT NULL,
  "cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
  "last_error" text,
  "computed_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_quiet_preps_lead_uidx" ON "lead_quiet_preps" ("organization_id", "lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_quiet_preps_followup_idx" ON "lead_quiet_preps" ("organization_id", "followup_at");
--> statement-breakpoint
-- Morning next-best-action list: one row per open lead per day, each with real reasons and their refs.
CREATE TABLE IF NOT EXISTS "morning_actions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE SET NULL,
  "assigned_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "action_date" date NOT NULL,
  -- [{ "kind", "ref", "at", "detail" }]
  "reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "priority" integer DEFAULT 0 NOT NULL,
  -- open | done | dismissed
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "done_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "done_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "morning_actions_day_uidx" ON "morning_actions" ("organization_id", "lead_id", "action_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "morning_actions_org_day_idx" ON "morning_actions" ("organization_id", "action_date", "assigned_user_id");
--> statement-breakpoint
ALTER TABLE "episodes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "episodes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "episode_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "episode_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_quiet_preps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_quiet_preps" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "morning_actions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "morning_actions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "episodes_org_isolation" ON "episodes"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "episode_links_org_isolation" ON "episode_links"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "lead_quiet_preps_org_isolation" ON "lead_quiet_preps"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "morning_actions_org_isolation" ON "morning_actions"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
