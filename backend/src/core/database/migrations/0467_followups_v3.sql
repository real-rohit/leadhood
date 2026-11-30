-- Chat brain v3, package P14: follow-ups, hand-overs and win-back that use what the system knows
-- (modules/followups/context-v3, modules/escalations/handover-context).
-- Additive only, every statement IF NOT EXISTS. Row-level security on all four tables: a session sees a row
-- only when app.current_org_id (set per transaction by context-v3/followups-v3-db.util.ts `withOrg`) is its
-- org; FORCE applies it to the table owner too. Every query also filters by org.

-- One lost reason per lead, from the fixed list (other + text). Filled by code / one cheap model call when
-- a lead is marked lost, confirmed or changed by staff. The snapshot is what was true at the loss
-- (prices quoted, what they wanted, city): win-back compares against it.
CREATE TABLE IF NOT EXISTS "lead_lost_reasons" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "reason" varchar(40) NOT NULL,
  "detail" text,
  -- ai | staff | backfill
  "source" varchar(16) NOT NULL,
  -- high | medium | low (ai / backfill only)
  "confidence" varchar(8),
  "snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "lost_at" timestamp with time zone NOT NULL,
  -- "lead_activities:<id>" of the stage change that held the staff note.
  "source_ref" text,
  "model" varchar(64),
  "cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
  "confirmed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "confirmed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_lost_reasons_lead_uq" ON "lead_lost_reasons" ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_lost_reasons_org_reason_idx" ON "lead_lost_reasons" ("organization_id", "reason", "lost_at");
--> statement-breakpoint

-- A change the owner records that the system cannot see itself (freight to a city).
CREATE TABLE IF NOT EXISTS "winback_market_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  -- freight_changed
  "kind" varchar(24) NOT NULL,
  "city" varchar(120) NOT NULL,
  "note" text NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "winback_market_changes_org_idx" ON "winback_market_changes" ("organization_id", "created_at");
--> statement-breakpoint

-- One win-back message per lead with the true changed reason, approved in bulk by the owner or an agent.
-- Approved → a normal follow-up row (every don't-disturb, window, template and rate rule applies there).
CREATE TABLE IF NOT EXISTS "winback_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE SET NULL,
  "lost_reason" varchar(40) NOT NULL,
  -- price_drop | now_in_stock | new_arrival | freight_changed
  "change_kind" varchar(24) NOT NULL,
  -- The one true sentence (English) the message is built on.
  "reason_text" text NOT NULL,
  -- productId, productName, oldPrice, newPrice, freightChangeId
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  -- Draft message (customer's language); the follow-up writer rewrites it at send time inside the window.
  "message" text NOT NULL,
  -- proposed | approved | rejected | queued | sent | skipped | expired
  "status" varchar(16) DEFAULT 'proposed' NOT NULL,
  "skip_reason" text,
  "followup_id" uuid,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamp with time zone,
  "day_key" varchar(10) NOT NULL,
  "cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- ONE open proposal per lead.
CREATE UNIQUE INDEX IF NOT EXISTS "winback_proposals_open_lead_uq" ON "winback_proposals" ("lead_id")
  WHERE "status" IN ('proposed', 'approved', 'queued');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "winback_proposals_org_status_idx" ON "winback_proposals" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "winback_proposals_org_day_idx" ON "winback_proposals" ("organization_id", "day_key");
--> statement-breakpoint

-- What P14 did (drafts, hand-over notes, holding lines, hot alerts, promised times): dedupe + measurement.
CREATE TABLE IF NOT EXISTS "followup_v3_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE CASCADE,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE CASCADE,
  -- draft | template_pick | handover | holding_line | hot_alert | promised_time | lost_reason
  "kind" varchar(24) NOT NULL,
  "dedupe_key" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "followup_v3_events_dedupe_uq" ON "followup_v3_events" ("organization_id", "dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_v3_events_org_kind_idx" ON "followup_v3_events" ("organization_id", "kind", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "followup_v3_events_lead_idx" ON "followup_v3_events" ("lead_id", "created_at");
--> statement-breakpoint

ALTER TABLE "lead_lost_reasons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_lost_reasons" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "winback_market_changes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "winback_market_changes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "winback_proposals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "winback_proposals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "followup_v3_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "followup_v3_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "lead_lost_reasons_org_isolation" ON "lead_lost_reasons"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "winback_market_changes_org_isolation" ON "winback_market_changes"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "winback_proposals_org_isolation" ON "winback_proposals"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "followup_v3_events_org_isolation" ON "followup_v3_events"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
