-- Teach product search (chat brain v3, package D5; modules/products/discovery-v2/feedback). Additive only.
-- What search showed in a chat, the one-tap feedback on it, the request ↔ lot pairs that feed the
-- bounded correction step of engine v2, the corrections queue (proposals a person decides), test
-- cases made from accepted corrections, and an audit trail. Row-level security is the second wall
-- behind the org filter in every query: a session sees a row only when app.current_org_id (set per
-- transaction by DiscoveryFeedbackRepository) is its org. FORCE applies the policy to the table owner.
CREATE TABLE IF NOT EXISTS "discovery_feedback_searches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE CASCADE,
  "query" text DEFAULT '' NOT NULL,
  "asked_for" text DEFAULT '' NOT NULL,
  "request_key" text DEFAULT '' NOT NULL,
  "requirement" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "musts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "answer_type" varchar(32) NOT NULL,
  "shown_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "shown" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "context" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "photo_ref" jsonb,
  "step" jsonb,
  "signals_scanned_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Databases that ran an earlier draft of this migration (local only) get the photo column too.
ALTER TABLE "discovery_feedback_searches" ADD COLUMN IF NOT EXISTS "photo_ref" jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_searches_conv_idx" ON "discovery_feedback_searches" ("organization_id", "conversation_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_searches_scan_idx" ON "discovery_feedback_searches" ("organization_id", "signals_scanned_at", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discovery_feedback" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "search_id" uuid REFERENCES "discovery_feedback_searches"("id") ON DELETE SET NULL,
  "message_id" uuid,
  "conversation_id" uuid,
  "verdict" varchar(24) NOT NULL,
  "correct_product_id" uuid REFERENCES "products"("id") ON DELETE SET NULL,
  "wrong_product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "attribute_fix" jsonb,
  "note" text,
  "given_by" uuid,
  "given_role" varchar(24),
  "via" varchar(16) DEFAULT 'web' NOT NULL,
  "applied" boolean DEFAULT false NOT NULL,
  "undone_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_org_created_idx" ON "discovery_feedback" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_msg_idx" ON "discovery_feedback" ("organization_id", "message_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discovery_feedback_pairs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "request_key" text NOT NULL,
  "request_text" text DEFAULT '' NOT NULL,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "polarity" varchar(12) NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "source" varchar(16) NOT NULL,
  "feedback_id" uuid REFERENCES "discovery_feedback"("id") ON DELETE SET NULL,
  "proposal_id" uuid,
  "created_by" uuid,
  "created_role" varchar(24),
  "approved_by" uuid,
  "approved_role" varchar(24),
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "discovery_feedback_pairs_polarity_ck" CHECK ("polarity" IN ('positive', 'negative')),
  CONSTRAINT "discovery_feedback_pairs_status_ck" CHECK ("status" IN ('pending', 'active', 'rejected', 'undone'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_pairs_active_idx" ON "discovery_feedback_pairs" ("organization_id", "status", "request_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discovery_feedback_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(24) NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "origin" varchar(16) NOT NULL,
  "signal" varchar(32),
  "title" text DEFAULT '' NOT NULL,
  "request_key" text DEFAULT '' NOT NULL,
  "request_text" text DEFAULT '' NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effect" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "dedupe_key" text,
  "feedback_id" uuid REFERENCES "discovery_feedback"("id") ON DELETE SET NULL,
  "search_id" uuid REFERENCES "discovery_feedback_searches"("id") ON DELETE SET NULL,
  "conversation_id" uuid,
  "proposed_by" uuid,
  "proposed_role" varchar(24),
  "decided_by" uuid,
  "decided_role" varchar(24),
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "discovery_feedback_proposals_status_ck" CHECK ("status" IN ('pending', 'approved', 'rejected', 'undone'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_proposals_org_status_idx" ON "discovery_feedback_proposals" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discovery_feedback_proposals_dedupe_uq" ON "discovery_feedback_proposals" ("organization_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discovery_feedback_cases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "case_id" varchar(80) NOT NULL,
  "proposal_id" uuid REFERENCES "discovery_feedback_proposals"("id") ON DELETE SET NULL,
  "feedback_id" uuid REFERENCES "discovery_feedback"("id") ON DELETE SET NULL,
  "case_json" jsonb NOT NULL,
  "exported_version" varchar(24),
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discovery_feedback_cases_case_uq" ON "discovery_feedback_cases" ("organization_id", "case_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discovery_feedback_audit" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "item_kind" varchar(16) NOT NULL,
  "item_id" uuid NOT NULL,
  "action" varchar(24) NOT NULL,
  "actor_id" uuid,
  "actor_role" varchar(24),
  "via" varchar(16) NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_feedback_audit_item_idx" ON "discovery_feedback_audit" ("organization_id", "item_kind", "item_id", "created_at");
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['discovery_feedback_searches', 'discovery_feedback', 'discovery_feedback_pairs', 'discovery_feedback_proposals', 'discovery_feedback_cases', 'discovery_feedback_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_org_isolation') THEN
      EXECUTE format('CREATE POLICY %I ON %I USING ("organization_id"::text = current_setting(''app.current_org_id'', true)) WITH CHECK ("organization_id"::text = current_setting(''app.current_org_id'', true))', t || '_org_isolation', t);
    END IF;
  END LOOP;
END $$;
