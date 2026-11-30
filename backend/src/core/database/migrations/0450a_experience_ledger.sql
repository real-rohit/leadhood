-- Chat brain v3, package P1: the experience ledger (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.1).
-- conversation_events becomes the neutral memory: who did what, on which channel, pointing at the canonical
-- record (source_ref), never edited. Additive only: old rows stay valid (every new column is nullable).

ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "actor_kind" varchar(16);
--> statement-breakpoint
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "actor_id" uuid;
--> statement-breakpoint
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "channel" varchar(32);
--> statement-breakpoint
-- "<table>:<id>" of the canonical row (messages:…, leads:…, proforma_invoices:…, ai_mistakes:…).
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "source_ref" text;
--> statement-breakpoint
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "agent_version_id" uuid;
--> statement-breakpoint
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "turn_id" text;
--> statement-breakpoint
-- sha256 of the row's content (see ledger-hash.util.ts); a changed row no longer matches its hash.
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "hash" text;
--> statement-breakpoint
-- One event per moment: a second append with the same key (per org) writes nothing.
ALTER TABLE "conversation_events" ADD COLUMN IF NOT EXISTS "dedupe_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversation_events_dedupe_uq" ON "conversation_events" ("organization_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversation_events_org_type_created_idx" ON "conversation_events" ("organization_id", "event_type", "created_at");
--> statement-breakpoint
-- (organization_id, lead_id, created_at) already exists as conversation_events_org_lead_idx (0100).
CREATE INDEX IF NOT EXISTS "conversation_events_turn_idx" ON "conversation_events" ("turn_id") WHERE "turn_id" IS NOT NULL;
--> statement-breakpoint

-- Outbox: LedgerService.append writes here first (inside the caller's transaction when it has one), then
-- moves the row into conversation_events. A crash between the two leaves the row here; the drain job
-- (every 15 s) delivers it. Delivered rows are deleted, so this table only holds pending events.
CREATE TABLE IF NOT EXISTS "ledger_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "dedupe_key" text NOT NULL,
  "event" jsonb NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ledger_outbox_dedupe_uq" ON "ledger_outbox" ("organization_id", "dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_outbox_created_idx" ON "ledger_outbox" ("created_at");
--> statement-breakpoint

-- Append-only. UPDATE / DELETE / TRUNCATE fail, except:
--  * SET LOCAL app.ledger_maint = 'on' (the archive job only);
--  * the foreign-key actions Postgres runs itself: an org delete cascades its rows away, and a hard-deleted
--    lead or conversation sets lead_id / conversation_id to NULL (nothing else may change). The lead's
--    delete leaves a 'tombstone' event (trigger below), so evidence never disappears silently.
CREATE OR REPLACE FUNCTION "conversation_events_guard"() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.ledger_maint', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = OLD."organization_id") THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1
     AND (NEW."lead_id" IS NULL OR NEW."lead_id" IS NOT DISTINCT FROM OLD."lead_id")
     AND (NEW."conversation_id" IS NULL OR NEW."conversation_id" IS NOT DISTINCT FROM OLD."conversation_id")
     AND ROW(NEW."id", NEW."organization_id", NEW."event_type", NEW."payload", NEW."created_at", NEW."actor_kind",
             NEW."actor_id", NEW."channel", NEW."source_ref", NEW."agent_version_id", NEW."turn_id", NEW."hash", NEW."dedupe_key")
         IS NOT DISTINCT FROM
         ROW(OLD."id", OLD."organization_id", OLD."event_type", OLD."payload", OLD."created_at", OLD."actor_kind",
             OLD."actor_id", OLD."channel", OLD."source_ref", OLD."agent_version_id", OLD."turn_id", OLD."hash", OLD."dedupe_key") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'conversation_events is append-only (% blocked); write a tombstone event instead', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "conversation_events_no_change" ON "conversation_events";
--> statement-breakpoint
CREATE TRIGGER "conversation_events_no_change" BEFORE UPDATE OR DELETE ON "conversation_events"
  FOR EACH ROW EXECUTE FUNCTION "conversation_events_guard"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "conversation_events_no_truncate" ON "conversation_events";
--> statement-breakpoint
CREATE TRIGGER "conversation_events_no_truncate" BEFORE TRUNCATE ON "conversation_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "conversation_events_guard"();
--> statement-breakpoint

-- Tombstone: a hard-deleted lead leaves one event (its id in the payload; lead_id itself is gone).
-- Skipped when the whole org is being deleted (its ledger goes with it).
CREATE OR REPLACE FUNCTION "leads_ledger_tombstone"() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = OLD."organization_id") THEN
    INSERT INTO "conversation_events" ("organization_id", "event_type", "payload", "actor_kind", "source_ref", "dedupe_key", "hash")
    VALUES (
      OLD."organization_id",
      'tombstone',
      jsonb_build_object('table', 'leads', 'id', OLD."id"),
      'system',
      'leads:' || OLD."id",
      'tombstone:leads:' || OLD."id",
      encode(sha256(convert_to('tombstone|leads:' || OLD."id", 'UTF8')), 'hex')
    )
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "leads_ledger_tombstone" ON "leads";
--> statement-breakpoint
CREATE TRIGGER "leads_ledger_tombstone" AFTER DELETE ON "leads"
  FOR EACH ROW EXECUTE FUNCTION "leads_ledger_tombstone"();
