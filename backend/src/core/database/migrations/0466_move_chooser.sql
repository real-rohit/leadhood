-- Chat brain v3, package P13: the move chooser (modules/learning/bandit). Additive only: new tables;
-- playbook_items and every other learning table are untouched (groups point at items by id).
-- Row-level security as in 0452 / 0460: a session sees a row only when app.current_org_id (set per
-- transaction by modules/learning/learning-db.util.ts withOrg) is its org; FORCE applies it to the
-- table owner too.
CREATE TABLE IF NOT EXISTS "move_alternative_groups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "note" text,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "default_item_id" uuid REFERENCES "playbook_items"("id") ON DELETE SET NULL,
  "created_by" uuid,
  "promoted_item_id" uuid,
  "promoted_by" uuid,
  "promoted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "move_alternative_groups_status_ck" CHECK ("status" IN ('active', 'archived', 'promoted'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "move_alternative_groups_org_status_idx" ON "move_alternative_groups" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "move_alternative_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" uuid NOT NULL REFERENCES "move_alternative_groups"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "playbook_items"("id") ON DELETE CASCADE,
  "label" varchar(8) NOT NULL,
  "added_by" uuid,
  "paused_at" timestamp with time zone,
  "paused_reason" text,
  "resumed_at" timestamp with time zone,
  "resumed_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- An item belongs to at most one group (so one turn never has to settle two groups for one item).
CREATE UNIQUE INDEX IF NOT EXISTS "move_alternative_members_item_uq" ON "move_alternative_members" ("organization_id", "item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "move_alternative_members_group_idx" ON "move_alternative_members" ("organization_id", "group_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "move_choices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" uuid NOT NULL REFERENCES "move_alternative_groups"("id") ON DELETE CASCADE,
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "chosen_item_id" uuid NOT NULL REFERENCES "playbook_items"("id") ON DELETE CASCADE,
  "bucket" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "bucket_key" text NOT NULL,
  "bucket_level" integer NOT NULL,
  "probabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "explored" boolean DEFAULT false NOT NULL,
  "seed" text NOT NULL,
  "agent_version_id" uuid,
  "first_turn_id" text,
  "turn_ids" text[] DEFAULT '{}'::text[] NOT NULL,
  "turns_served" integer DEFAULT 1 NOT NULL,
  "chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_served_at" timestamp with time zone DEFAULT now() NOT NULL,
  "superseded_at" timestamp with time zone,
  "fast_reward" smallint,
  "fast_signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "slow_reward" smallint,
  "slow_kind" varchar(16),
  "slow_value" numeric(16, 2),
  "harm_count" integer DEFAULT 0 NOT NULL,
  "harm_kinds" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "reward_computed_at" timestamp with time zone,
  "effect_fed" varchar(8),
  CONSTRAINT "move_choices_fast_ck" CHECK ("fast_reward" IS NULL OR "fast_reward" IN (0, 1)),
  CONSTRAINT "move_choices_slow_ck" CHECK ("slow_reward" IS NULL OR "slow_reward" IN (0, 1))
);
--> statement-breakpoint
-- Sticky per conversation: one open choice per chat and group.
CREATE UNIQUE INDEX IF NOT EXISTS "move_choices_open_uq" ON "move_choices" ("organization_id", "conversation_id", "group_id") WHERE "superseded_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "move_choices_org_group_idx" ON "move_choices" ("organization_id", "group_id", "chosen_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "move_choices_org_lead_idx" ON "move_choices" ("organization_id", "lead_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "move_arm_stats" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" uuid NOT NULL REFERENCES "move_alternative_groups"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "playbook_items"("id") ON DELETE CASCADE,
  "bucket_key" text NOT NULL,
  "bucket_level" integer NOT NULL,
  "alpha" double precision DEFAULT 1 NOT NULL,
  "beta" double precision DEFAULT 1 NOT NULL,
  "weight" double precision DEFAULT 0 NOT NULL,
  "chats" integer DEFAULT 0 NOT NULL,
  "computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "move_arm_stats_uq" ON "move_arm_stats" ("organization_id", "group_id", "item_id", "bucket_key");
--> statement-breakpoint
ALTER TABLE "move_alternative_groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "move_alternative_groups" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "move_alternative_groups_org_isolation" ON "move_alternative_groups"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "move_alternative_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "move_alternative_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "move_alternative_members_org_isolation" ON "move_alternative_members"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "move_choices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "move_choices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "move_choices_org_isolation" ON "move_choices"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "move_arm_stats" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "move_arm_stats" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "move_arm_stats_org_isolation" ON "move_arm_stats"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
