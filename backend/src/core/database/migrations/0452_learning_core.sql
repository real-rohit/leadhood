-- Chat brain v3, package P9: the learning core (docs/ai/continuous-learning-memory-architecture-2026-11.md
-- §2.4, §3 – §6). Runs after 0453 (evaluations): evaluation_id points at P0's runs. Additive only: new tables; ai_behavior_rules and ai_learning_reviews are not touched.
-- Row-level security is the second wall behind the org filter in every query: a session sees a row only
-- when app.current_org_id (set per transaction by modules/learning/learning-db.util.ts) is its org. FORCE
-- applies the policy to the table owner too; a superuser role bypasses RLS in Postgres.
CREATE TABLE IF NOT EXISTS "playbook_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL,
  "when_customer_type" varchar(80),
  "when_product_family" varchar(80),
  "when_stage" varchar(80),
  "when_objection" varchar(80),
  "when_channel" varchar(32),
  "do_text" text NOT NULL,
  "example_ref" text,
  "scope" varchar(16) DEFAULT 'org' NOT NULL,
  "scope_ref" varchar(120),
  "source" varchar(32) NOT NULL,
  "source_actor_kind" varchar(16),
  "source_actor_id" uuid,
  "authority" integer NOT NULL,
  "risk_tier" integer NOT NULL,
  "status" varchar(20) DEFAULT 'candidate' NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "supersedes_id" uuid,
  "signature" varchar(64) NOT NULL,
  "candidate_id" uuid,
  "expires_at" timestamp with time zone,
  "review_at" timestamp with time zone,
  "helped_count" integer DEFAULT 0 NOT NULL,
  "hurt_count" integer DEFAULT 0 NOT NULL,
  "last_used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "playbook_items_tier_ck" CHECK ("risk_tier" BETWEEN 1 AND 3),
  CONSTRAINT "playbook_items_authority_ck" CHECK ("authority" BETWEEN 1 AND 6)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playbook_items_org_status_idx" ON "playbook_items" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playbook_items_org_trigger_idx" ON "playbook_items" ("organization_id", "kind", "when_customer_type", "when_product_family", "when_stage", "when_objection", "when_channel");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playbook_items_org_signature_idx" ON "playbook_items" ("organization_id", "signature");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learning_candidates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "source" varchar(32) NOT NULL,
  "input_text" text NOT NULL,
  "understood" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "learning_class" varchar(16) NOT NULL,
  "proposal" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "risk_tier" integer NOT NULL,
  "authority" integer NOT NULL,
  "status" varchar(20) DEFAULT 'pending_approval' NOT NULL,
  "signature" varchar(64) NOT NULL,
  "proposer_kind" varchar(16) NOT NULL,
  "proposer_id" uuid,
  "proposer_role" varchar(32),
  "previous_rejected_id" uuid,
  "legacy_review_id" uuid,
  "applied_item_id" uuid,
  "applied_version_id" uuid,
  "note" text,
  "review_at" timestamp with time zone,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "learning_candidates_tier_ck" CHECK ("risk_tier" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "learning_candidates_org_status_idx" ON "learning_candidates" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "learning_candidates_org_signature_idx" ON "learning_candidates" ("organization_id", "signature");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "learning_candidates_legacy_uq" ON "learning_candidates" ("organization_id", "legacy_review_id") WHERE "legacy_review_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "evidence_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "subject_kind" varchar(16) NOT NULL,
  "subject_id" uuid NOT NULL,
  "evidence_kind" varchar(24) NOT NULL,
  "evidence_id" text NOT NULL,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "evidence_links_uq" ON "evidence_links" ("organization_id", "subject_kind", "subject_id", "evidence_kind", "evidence_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evidence_links_evidence_idx" ON "evidence_links" ("organization_id", "evidence_kind", "evidence_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learning_approvals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "candidate_id" uuid NOT NULL,
  "decision" varchar(20) NOT NULL,
  "decider_kind" varchar(16) NOT NULL,
  "decider_id" uuid,
  "decider_role" varchar(32),
  "edit" jsonb,
  "evaluation_id" uuid REFERENCES "evaluations"("id") ON DELETE SET NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "learning_approvals_org_candidate_idx" ON "learning_approvals" ("organization_id", "candidate_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "version_no" integer NOT NULL,
  "status" varchar(12) DEFAULT 'draft' NOT NULL,
  "briefing" text DEFAULT '' NOT NULL,
  "handbook" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "business_facts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "example_item_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "active_item_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "policy_version_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "model" varchar(80) NOT NULL,
  "effort" varchar(16) NOT NULL,
  "parent_version_id" uuid,
  "fallback_version_id" uuid,
  "rollout_percent" integer DEFAULT 100 NOT NULL,
  "change_summary" text,
  "change_candidate_id" uuid,
  "author_kind" varchar(16) NOT NULL,
  "author_id" uuid,
  "approver_id" uuid,
  "evaluation_id" uuid REFERENCES "evaluations"("id") ON DELETE SET NULL,
  "eval_score" numeric(6, 2),
  "went_live_at" timestamp with time zone,
  "retired_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "agent_versions_rollout_ck" CHECK ("rollout_percent" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_versions_org_no_uq" ON "agent_versions" ("organization_id", "version_no");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_versions_one_live_uq" ON "agent_versions" ("organization_id") WHERE "status" = 'live';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_versions_one_shadow_uq" ON "agent_versions" ("organization_id") WHERE "status" = 'shadow';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learning_conflicts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "candidate_id" uuid NOT NULL,
  "active_item_id" uuid NOT NULL,
  "question" text NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "resolved_by" uuid,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "learning_conflicts_org_status_idx" ON "learning_conflicts" ("organization_id", "status");
--> statement-breakpoint
ALTER TABLE "playbook_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "playbook_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "playbook_items_org_isolation" ON "playbook_items"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "learning_candidates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "learning_candidates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "learning_candidates_org_isolation" ON "learning_candidates"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "evidence_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "evidence_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "evidence_links_org_isolation" ON "evidence_links"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "learning_approvals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "learning_approvals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "learning_approvals_org_isolation" ON "learning_approvals"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "agent_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "agent_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "agent_versions_org_isolation" ON "agent_versions"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "learning_conflicts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "learning_conflicts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "learning_conflicts_org_isolation" ON "learning_conflicts"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
