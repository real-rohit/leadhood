-- AI Employees v2 WS3 (docs/ai-agent/ai-employees-v2-plan.md §4 "Events"): one event per moment and an
-- idempotent dispatcher. Additive only; everything stays behind the aiEmployeesV2 module switch.
-- dedupe_key: a second emit of the same moment (e.g. task.overdue:<taskId>:<dueAt>) writes nothing.
ALTER TABLE "domain_events" ADD COLUMN IF NOT EXISTS "dedupe_key" text;
--> statement-breakpoint
-- Why the dispatcher wrote no trigger for any employee: depth, no_subscription, flag_off.
ALTER TABLE "domain_events" ADD COLUMN IF NOT EXISTS "drop_reason" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "domain_events_dedupe_uq" ON "domain_events" ("organization_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;
--> statement-breakpoint
-- One row per (event, employee): the dispatcher's idempotency key. A crash between the trigger write and
-- dispatched_at never wakes an employee twice for one event.
CREATE TABLE IF NOT EXISTS "ai_employee_event_deliveries" (
  "event_id" uuid NOT NULL REFERENCES "domain_events"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "subscription_id" uuid REFERENCES "ai_employee_subscriptions"("id") ON DELETE SET NULL,
  "trigger_id" uuid,
  -- queued | merged | self | depth | daily_cap | storm
  "outcome" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("event_id", "employee_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_event_deliveries_sub_idx" ON "ai_employee_event_deliveries" ("subscription_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_triggers_sub_created_idx" ON "ai_employee_triggers" ("subscription_id", "created_at");
