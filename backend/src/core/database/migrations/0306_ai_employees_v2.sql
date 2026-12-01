-- 0306: AI Employees v2 contract (docs/ai-agent/ai-employees-v2-plan.md §4). Additive only: new tables,
-- new nullable / defaulted columns, one append-only trigger. Nothing reads these until `aiEmployeesV2` is on.
ALTER TABLE "ai_employees" ADD COLUMN IF NOT EXISTS "preset" text;
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN IF NOT EXISTS "phase" text DEFAULT 'v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN IF NOT EXISTS "shadow_until" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN IF NOT EXISTS "sponsor_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN IF NOT EXISTS "stopped_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employees_sponsor_idx" ON "ai_employees" ("organization_id", "sponsor_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_grants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "tier" smallint NOT NULL,
  "tool" text,
  "mode" text DEFAULT 'off' NOT NULL,
  "limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "source" text DEFAULT 'preset' NOT NULL,
  "source_hold_id" uuid,
  "granted_by" uuid,
  "expires_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_grants_employee_idx" ON "ai_employee_grants" ("organization_id", "employee_id", "tier", "tool");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_grants_expiry_idx" ON "ai_employee_grants" ("expires_at") WHERE "expires_at" IS NOT NULL AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "domain_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "entity" text NOT NULL,
  "entity_id" text,
  "lead_id" uuid,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "caused_by_kind" text,
  "caused_by_user_id" uuid,
  "caused_by_employee_id" uuid,
  "caused_by_run_id" uuid,
  "depth" integer DEFAULT 0 NOT NULL,
  "dispatched_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "domain_events_undispatched_idx" ON "domain_events" ("created_at") WHERE "dispatched_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "domain_events_org_type_idx" ON "domain_events" ("organization_id", "type", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "domain_events_lead_idx" ON "domain_events" ("lead_id") WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "domain_events_created_idx" ON "domain_events" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "event_type" text NOT NULL,
  "filter" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "instruction" text DEFAULT '' NOT NULL,
  "debounce_sec" integer DEFAULT 90 NOT NULL,
  "max_wait_sec" integer DEFAULT 300 NOT NULL,
  "daily_cap" integer DEFAULT 30 NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "replay_report" jsonb,
  "replayed_at" timestamp with time zone,
  "paused_reason" text,
  "paused_at" timestamp with time zone,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_subscriptions_match_idx" ON "ai_employee_subscriptions" ("organization_id", "event_type", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_subscriptions_employee_idx" ON "ai_employee_subscriptions" ("employee_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_triggers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "subscription_id" uuid NOT NULL REFERENCES "ai_employee_subscriptions"("id") ON DELETE CASCADE,
  "entity_key" text NOT NULL,
  "lead_id" uuid,
  "event_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "depth" integer DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "drop_reason" text,
  "first_at" timestamp with time zone DEFAULT now() NOT NULL,
  "fire_at" timestamp with time zone NOT NULL,
  "fired_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_employee_triggers_pending_uq" ON "ai_employee_triggers" ("subscription_id", "entity_key") WHERE "status" = 'pending';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_triggers_due_idx" ON "ai_employee_triggers" ("status", "fire_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_triggers_employee_idx" ON "ai_employee_triggers" ("organization_id", "employee_id", "created_at");
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "trigger_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "wakeup_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "parent_run_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "depth" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "profile" text DEFAULT 'trusted' NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "tainted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "checkpoint" jsonb;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "heartbeat_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "resume_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "steps_used" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_employee_runs" ADD COLUMN IF NOT EXISTS "tokens_used" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_employee_runs_trigger_uq" ON "ai_employee_runs" ("trigger_id") WHERE "trigger_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_runs_status_idx" ON "ai_employee_runs" ("status", "heartbeat_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_run_steps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "ai_employee_runs"("id") ON DELETE CASCADE,
  "step_no" integer NOT NULL,
  "call_idx" integer DEFAULT 0 NOT NULL,
  "idem_key" text NOT NULL,
  "parent_step_id" uuid,
  "tool" text NOT NULL,
  "tier" smallint NOT NULL,
  "args" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "args_hash" text NOT NULL,
  "status" text DEFAULT 'claimed' NOT NULL,
  "result" jsonb,
  "error" text,
  "hold_id" uuid,
  "claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_employee_run_steps_idem_uq" ON "ai_employee_run_steps" ("idem_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_run_steps_run_idx" ON "ai_employee_run_steps" ("run_id", "step_no", "call_idx");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_run_steps_status_idx" ON "ai_employee_run_steps" ("organization_id", "status", "claimed_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_holds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "run_id" uuid,
  "step_id" uuid,
  "lead_id" uuid,
  "tool" text NOT NULL,
  "tier" smallint NOT NULL,
  "args" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "args_hash" text NOT NULL,
  "preview" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "reason" jsonb,
  "approver_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "excluded_approver_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "edited_args" jsonb,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "grant_id" uuid,
  "expires_at" timestamp with time zone NOT NULL,
  "reminded_at" timestamp with time zone,
  "escalated_at" timestamp with time zone,
  "executed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_holds_org_status_idx" ON "ai_employee_holds" ("organization_id", "status", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_holds_employee_idx" ON "ai_employee_holds" ("employee_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_holds_run_idx" ON "ai_employee_holds" ("run_id") WHERE "run_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_holds_lead_idx" ON "ai_employee_holds" ("lead_id") WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_memory" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "layer" text NOT NULL,
  "subject_id" uuid,
  "text" text DEFAULT '' NOT NULL,
  "provenance" text DEFAULT 'self' NOT NULL,
  "trusted" boolean DEFAULT false NOT NULL,
  "trusted_by" uuid,
  "version" integer DEFAULT 1 NOT NULL,
  "source_run_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_memory_employee_idx" ON "ai_employee_memory" ("organization_id", "employee_id", "layer", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_memory_subject_idx" ON "ai_employee_memory" ("subject_id") WHERE "subject_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_memory_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "memory_id" uuid NOT NULL REFERENCES "ai_employee_memory"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "text" text DEFAULT '' NOT NULL,
  "provenance" text NOT NULL,
  "trusted" boolean DEFAULT false NOT NULL,
  "changed_by_kind" text NOT NULL,
  "changed_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_employee_memory_versions_uq" ON "ai_employee_memory_versions" ("memory_id", "version");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_memory_versions_org_idx" ON "ai_employee_memory_versions" ("organization_id", "employee_id", "created_at");
--> statement-breakpoint
-- The journal has plain ids and NO foreign keys on purpose: deleting a lead, an employee or an org never
-- cascades into it. Rows are hash-chained per employee (prev_hash -> hash) in "seq" order.
CREATE TABLE IF NOT EXISTS "ai_employee_journal" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "seq" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "organization_id" uuid NOT NULL,
  "employee_id" uuid NOT NULL,
  "run_id" uuid,
  "step_no" integer,
  "actor_kind" text NOT NULL,
  "actor_user_id" uuid,
  "kind" text NOT NULL,
  "tool" text,
  "tier" smallint,
  "grant_id" uuid,
  "hold_id" uuid,
  "lead_id" uuid,
  "args_hash" text,
  "before" jsonb,
  "after" jsonb,
  "result" jsonb,
  "undo" jsonb,
  "row_digest" text NOT NULL,
  "prev_hash" text,
  "hash" text NOT NULL,
  "erased_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_employee_journal_seq_uq" ON "ai_employee_journal" ("seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_journal_chain_idx" ON "ai_employee_journal" ("organization_id", "employee_id", "seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_journal_org_time_idx" ON "ai_employee_journal" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_journal_count_idx" ON "ai_employee_journal" ("employee_id", "tool", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_journal_lead_idx" ON "ai_employee_journal" ("lead_id") WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_journal_hold_idx" ON "ai_employee_journal" ("hold_id") WHERE "hold_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_journal_run_idx" ON "ai_employee_journal" ("run_id") WHERE "run_id" IS NOT NULL;
--> statement-breakpoint
-- Append-only: UPDATE / DELETE / TRUNCATE fail unless the session ran SET LOCAL app.journal_maint = 'on'
-- (retention, DPDP erasure and org deletion only).
CREATE OR REPLACE FUNCTION "ai_employee_journal_guard"() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.journal_maint', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ai_employee_journal is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "ai_employee_journal_no_change" ON "ai_employee_journal";
--> statement-breakpoint
CREATE TRIGGER "ai_employee_journal_no_change" BEFORE UPDATE OR DELETE ON "ai_employee_journal"
  FOR EACH ROW EXECUTE FUNCTION "ai_employee_journal_guard"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "ai_employee_journal_no_truncate" ON "ai_employee_journal";
--> statement-breakpoint
CREATE TRIGGER "ai_employee_journal_no_truncate" BEFORE TRUNCATE ON "ai_employee_journal"
  FOR EACH STATEMENT EXECUTE FUNCTION "ai_employee_journal_guard"();
--> statement-breakpoint
-- Reads are logged apart from the chain (kept 1 year). No foreign keys, same reason as the journal.
CREATE TABLE IF NOT EXISTS "ai_employee_read_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "employee_id" uuid NOT NULL,
  "run_id" uuid,
  "step_no" integer,
  "tool" text NOT NULL,
  "lead_id" uuid,
  "args_hash" text,
  "row_count" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_read_log_employee_idx" ON "ai_employee_read_log" ("organization_id", "employee_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_read_log_lead_idx" ON "ai_employee_read_log" ("lead_id") WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_read_log_created_idx" ON "ai_employee_read_log" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_wakeups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "fire_at" timestamp with time zone NOT NULL,
  "instruction" text DEFAULT '' NOT NULL,
  "lead_id" uuid,
  "status" text DEFAULT 'open' NOT NULL,
  "created_by_run_id" uuid,
  "fired_run_id" uuid,
  "fired_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "cancelled_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_wakeups_due_idx" ON "ai_employee_wakeups" ("status", "fire_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_wakeups_employee_idx" ON "ai_employee_wakeups" ("organization_id", "employee_id", "status", "fire_at");
--> statement-breakpoint
-- Work an employee queued for later, so Stop all can cancel it and the follow-up worker knows the cause.
ALTER TABLE "lead_followups" ADD COLUMN IF NOT EXISTS "created_by_employee_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followups_created_by_employee_idx" ON "lead_followups" ("created_by_employee_id") WHERE "created_by_employee_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_posts" ADD COLUMN IF NOT EXISTS "created_by_employee_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_status_posts_created_by_employee_idx" ON "whatsapp_status_posts" ("created_by_employee_id") WHERE "created_by_employee_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "created_by_employee_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "broadcasts_created_by_employee_idx" ON "broadcasts" ("created_by_employee_id") WHERE "created_by_employee_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "employee_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "run_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_logs_employee_idx" ON "ai_usage_logs" ("employee_id", "created_at") WHERE "employee_id" IS NOT NULL;
