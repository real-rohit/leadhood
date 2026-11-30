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
);
--> statement-breakpoint
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "slug" varchar(255);--> statement-breakpoint
-- Backfill slug from name (collision-safe with id suffix)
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
-- Backfill kind for terminal-ish names still marked open
UPDATE "lead_stages" SET "kind" = 'won'
WHERE "kind" = 'open' AND (lower(name) ~ '\ywon\y' OR lower(name) LIKE '%closed won%');--> statement-breakpoint
UPDATE "lead_stages" SET "kind" = 'lost'
WHERE "kind" = 'open' AND (lower(name) ~ '\ylost\y' OR lower(name) LIKE '%closed lost%');--> statement-breakpoint
UPDATE "lead_stages" SET "kind" = 'future'
WHERE "kind" = 'open' AND (lower(name) LIKE '%future%' OR lower(name) LIKE '%nurture later%');--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stage_progression_rules" ADD CONSTRAINT "stage_progression_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stage_progression_rules_org_idx" ON "stage_progression_rules" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stage_progression_rules_org_trigger_idx" ON "stage_progression_rules" USING btree ("organization_id","trigger");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_stages_org_slug_uidx" ON "lead_stages" USING btree ("organization_id","slug");
