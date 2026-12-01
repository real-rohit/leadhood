-- Ensure schema from 0060 exists (0060 journal `when` was briefly < 0059 and got skipped on prod).
DO $$ BEGIN
  CREATE TYPE "public"."stage_progression_trigger" AS ENUM(
    'first_customer_reply',
    'memory_qualified',
    'sales_intent',
    'nurture_intent',
    'keyword_any',
    'artifact_sent',
    'artifact_accepted',
    'artifact_rejected',
    'outcome'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stage_progression_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"to_stage_slug" varchar(255) NOT NULL,
	"from_stage_slug" varchar(255),
	"trigger" "stage_progression_trigger" NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"min_confidence" numeric(3, 2) DEFAULT '0.75' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"forward_only" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "slug" varchar(255);--> statement-breakpoint
-- Backfill slug from name when still null
UPDATE "lead_stages" SET "slug" = trim(both '_' from regexp_replace(regexp_replace(lower(regexp_replace(name, '[/|]+', ' ', 'g')), '[^a-z0-9]+', '_', 'g'), '_+', '_', 'g'))
WHERE "slug" IS NULL AND name IS NOT NULL;--> statement-breakpoint
UPDATE "lead_stages" ls
SET "slug" = left(ls.slug || '_' || replace(ls.id::text, '-', ''), 255)
WHERE ls.slug IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "lead_stages" other
    WHERE other.organization_id = ls.organization_id
      AND other.slug = ls.slug
      AND other.id < ls.id
  );--> statement-breakpoint
UPDATE "lead_stages" SET "kind" = 'won'
WHERE "kind" = 'open' AND (lower(name) ~ '\ywon\y' OR lower(name) LIKE '%closed won%');--> statement-breakpoint
UPDATE "lead_stages" SET "kind" = 'lost'
WHERE "kind" = 'open' AND (lower(name) ~ '\ylost\y' OR lower(name) LIKE '%closed lost%');--> statement-breakpoint
UPDATE "lead_stages" SET "kind" = 'future'
WHERE "kind" = 'open' AND (lower(name) LIKE '%future%' OR lower(name) LIKE '%nurture later%');--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stage_progression_rules" ADD CONSTRAINT "stage_progression_rules_organization_id_organizations_id_fk"
    FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stage_progression_rules_org_idx" ON "stage_progression_rules" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stage_progression_rules_org_trigger_idx" ON "stage_progression_rules" USING btree ("organization_id","trigger");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_stages_org_slug_uidx" ON "lead_stages" USING btree ("organization_id","slug");--> statement-breakpoint

-- Prod readiness: normalize Future stage slugs + seed auto-move rules for existing orgs.

-- 1) Prefer canonical slug "future" for kind=future rows (no collision)
UPDATE lead_stages ls
SET slug = 'future',
    updated_at = now()
WHERE kind = 'future'
  AND (slug IS NULL OR slug LIKE '%future%' OR slug LIKE '%nurture_later%')
  AND NOT EXISTS (
    SELECT 1 FROM lead_stages other
    WHERE other.organization_id = ls.organization_id
      AND other.slug = 'future'
      AND other.id <> ls.id
  );--> statement-breakpoint

-- 2) Any remaining null future kind → collision-safe slug
UPDATE lead_stages
SET slug = left('future_' || replace(id::text, '-', ''), 255),
    updated_at = now()
WHERE kind = 'future' AND slug IS NULL;--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'first_customer_reply', '{}'::jsonb,
       0.75, 10, true, true
FROM lead_stages s
WHERE s.slug = 'contacted'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'first_customer_reply'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'memory_qualified', '{}'::jsonb,
       0.75, 20, true, true
FROM lead_stages s
WHERE s.slug = 'qualified'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'memory_qualified'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'sales_intent',
       '{"intent":"PROPOSAL_REQUEST"}'::jsonb,
       0.75, 40, true, true
FROM lead_stages s
WHERE s.slug = 'proposal'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'sales_intent'
      AND r.to_stage_slug = s.slug
      AND r.config = '{"intent":"PROPOSAL_REQUEST"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'artifact_sent', '{}'::jsonb,
       0.75, 45, true, true
FROM lead_stages s
WHERE s.slug = 'proposal'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'artifact_sent'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'sales_intent',
       '{"intent":"CONTRACT_DISCUSSION"}'::jsonb,
       0.75, 50, true, true
FROM lead_stages s
WHERE s.slug = 'negotiation'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'sales_intent'
      AND r.to_stage_slug = s.slug
      AND r.config = '{"intent":"CONTRACT_DISCUSSION"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'sales_intent',
       '{"intent":"CUSTOM_PRICING_REQUEST"}'::jsonb,
       0.75, 50, true, true
FROM lead_stages s
WHERE s.slug = 'negotiation'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'sales_intent'
      AND r.to_stage_slug = s.slug
      AND r.config = '{"intent":"CUSTOM_PRICING_REQUEST"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'artifact_rejected', '{}'::jsonb,
       0.75, 55, true, true
FROM lead_stages s
WHERE s.slug = 'negotiation'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'artifact_rejected'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'sales_intent',
       '{"intent":"PAYMENT_CONFIRMATION"}'::jsonb,
       0.75, 90, true, true
FROM lead_stages s
WHERE s.slug = 'won'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'sales_intent'
      AND r.to_stage_slug = s.slug
      AND r.config = '{"intent":"PAYMENT_CONFIRMATION"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'artifact_accepted', '{}'::jsonb,
       0.75, 90, true, true
FROM lead_stages s
WHERE s.slug = 'won'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'artifact_accepted'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'sales_intent',
       '{"intent":"CANCEL_REQUEST"}'::jsonb,
       0.75, 95, true, true
FROM lead_stages s
WHERE s.slug = 'lost'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'sales_intent'
      AND r.to_stage_slug = s.slug
      AND r.config = '{"intent":"CANCEL_REQUEST"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT DISTINCT ON (s.organization_id)
  s.organization_id, s.slug, NULL, 'outcome',
  '{"outcome":"future"}'::jsonb,
  0.75, 100, true, true
FROM lead_stages s
WHERE (
    s.kind = 'future'
    OR s.slug = 'future'
    OR s.slug LIKE '%future%'
    OR s.slug LIKE '%nurture_later%'
  )
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'outcome'
      AND r.config = '{"outcome":"future"}'::jsonb
  )
ORDER BY s.organization_id, (s.slug = 'future') DESC, s.order;--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'outcome',
       '{"outcome":"won"}'::jsonb,
       0.75, 100, true, true
FROM lead_stages s
WHERE s.slug = 'won'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'outcome'
      AND r.config = '{"outcome":"won"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'outcome',
       '{"outcome":"lost"}'::jsonb,
       0.75, 100, true, true
FROM lead_stages s
WHERE s.slug = 'lost'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'outcome'
      AND r.config = '{"outcome":"lost"}'::jsonb
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'nurture_intent',
       '{"nurtureIntentSlug":"purchase_intent"}'::jsonb,
       0.75, 35, true, true
FROM lead_stages s
WHERE s.slug = 'ready_to_buy_on_call'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'nurture_intent'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'keyword_any',
       '{"keywords":["ready to buy","call me","phone call","on call","call pe","call par","phone pe baat","call karo","decide on call"]}'::jsonb,
       0.75, 34, true, true
FROM lead_stages s
WHERE s.slug = 'ready_to_buy_on_call'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'keyword_any'
      AND r.to_stage_slug = s.slug
  );--> statement-breakpoint

INSERT INTO stage_progression_rules (
  organization_id, to_stage_slug, from_stage_slug, trigger, config,
  min_confidence, priority, enabled, forward_only
)
SELECT s.organization_id, s.slug, NULL, 'keyword_any',
       '{"keywords":["factory visit","visit factory","factory aana","factory aao","site visit","visit the factory","factory dekhna","factory dekhunga","come to factory","factory pe aana"]}'::jsonb,
       0.75, 36, true, true
FROM lead_stages s
WHERE s.slug = 'ready_to_visit_factory'
  AND NOT EXISTS (
    SELECT 1 FROM stage_progression_rules r
    WHERE r.organization_id = s.organization_id
      AND r.trigger = 'keyword_any'
      AND r.to_stage_slug = s.slug
  );
