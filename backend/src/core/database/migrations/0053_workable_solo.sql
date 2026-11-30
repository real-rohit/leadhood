CREATE TYPE "public"."lead_stage_kind" AS ENUM('open', 'won', 'lost', 'future');--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"phone" varchar(50) NOT NULL,
	"name" varchar(255) NOT NULL,
	"email" varchar(255),
	"company" varchar(255),
	"first_won_at" timestamp with time zone,
	"last_won_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "customer_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"value" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"currency" varchar(10) DEFAULT 'INR',
	"products" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX IF EXISTS "leads_one_active_per_conversation_uidx";--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "active_lead_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "kind" "lead_stage_kind" DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "previous_lead_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "deal_sequence" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "is_open" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_purchases" ADD CONSTRAINT "customer_purchases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_purchases" ADD CONSTRAINT "customer_purchases_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_purchases" ADD CONSTRAINT "customer_purchases_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customers_org_phone_uidx" ON "customers" USING btree ("organization_id","phone") WHERE "customers"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_org_last_won_idx" ON "customers" USING btree ("organization_id","last_won_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_org_name_idx" ON "customers" USING btree ("organization_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customer_purchases_lead_uidx" ON "customer_purchases" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_purchases_customer_closed_idx" ON "customer_purchases" USING btree ("customer_id","closed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_purchases_org_closed_idx" ON "customer_purchases" USING btree ("organization_id","closed_at");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "conversations" ADD CONSTRAINT "conversations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "conversations" ADD CONSTRAINT "conversations_active_lead_id_leads_id_fk" FOREIGN KEY ("active_lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "leads" ADD CONSTRAINT "leads_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "leads" ADD CONSTRAINT "leads_previous_lead_id_leads_id_fk" FOREIGN KEY ("previous_lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_customer_id_idx" ON "conversations" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_active_lead_idx" ON "conversations" USING btree ("active_lead_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_customer_idx" ON "leads" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leads_one_open_per_conversation_uidx" ON "leads" USING btree ("conversation_id") WHERE "leads"."deleted_at" IS NULL AND "leads"."conversation_id" IS NOT NULL AND "leads"."is_open" = true;--> statement-breakpoint
-- Backfill stage kind from legacy name conventions
UPDATE "lead_stages" SET "kind" = CASE
	WHEN lower("name") LIKE '%won%' THEN 'won'::"lead_stage_kind"
	WHEN lower("name") LIKE '%lost%' THEN 'lost'::"lead_stage_kind"
	WHEN lower("name") LIKE '%future%' THEN 'future'::"lead_stage_kind"
	ELSE 'open'::"lead_stage_kind"
END;--> statement-breakpoint
-- Closed / parked deals are not open for multi-deal spawn
UPDATE "leads" AS l
SET "is_open" = false
FROM "lead_stages" AS s
WHERE l."stage_id" = s."id"
	AND s."kind" IN ('won', 'lost', 'future');--> statement-breakpoint
-- Thin customers from Won leads (one row per org+phone)
INSERT INTO "customers" ("organization_id", "phone", "name", "email", "company", "first_won_at", "last_won_at")
SELECT DISTINCT ON (l."organization_id", l."phone")
	l."organization_id",
	l."phone",
	l."name",
	l."email",
	l."company",
	l."created_at",
	l."updated_at"
FROM "leads" AS l
INNER JOIN "lead_stages" AS s ON s."id" = l."stage_id" AND s."kind" = 'won'
WHERE l."deleted_at" IS NULL
	AND l."phone" IS NOT NULL
	AND l."phone" <> ''
	AND NOT EXISTS (
		SELECT 1 FROM "customers" AS c
		WHERE c."organization_id" = l."organization_id"
			AND c."phone" = l."phone"
			AND c."deleted_at" IS NULL
	)
ORDER BY l."organization_id", l."phone", l."updated_at" DESC;--> statement-breakpoint
-- Link Won leads to customers by org+phone
UPDATE "leads" AS l
SET "customer_id" = c."id"
FROM "customers" AS c, "lead_stages" AS s
WHERE l."stage_id" = s."id"
	AND s."kind" = 'won'
	AND l."organization_id" = c."organization_id"
	AND l."phone" = c."phone"
	AND l."deleted_at" IS NULL
	AND c."deleted_at" IS NULL
	AND l."customer_id" IS NULL;--> statement-breakpoint
-- Refresh won timestamps from linked deals
UPDATE "customers" AS c
SET
	"first_won_at" = sub.first_won,
	"last_won_at" = sub.last_won
FROM (
	SELECT
		l."customer_id" AS customer_id,
		min(l."created_at") AS first_won,
		max(l."updated_at") AS last_won
	FROM "leads" AS l
	WHERE l."customer_id" IS NOT NULL
		AND l."deleted_at" IS NULL
	GROUP BY l."customer_id"
) AS sub
WHERE c."id" = sub.customer_id;--> statement-breakpoint
-- Best-effort purchase snapshots for Won leads
INSERT INTO "customer_purchases" (
	"organization_id",
	"customer_id",
	"lead_id",
	"closed_at",
	"value",
	"products",
	"summary"
)
SELECT
	l."organization_id",
	l."customer_id",
	l."id",
	COALESCE(l."updated_at", l."created_at"),
	l."value",
	COALESCE(
		(
			SELECT jsonb_agg(
				jsonb_build_object(
					'productId', lp."product_id",
					'quantity', lp."quantity"
				)
			)
			FROM "lead_products" AS lp
			WHERE lp."lead_id" = l."id"
		),
		'[]'::jsonb
	),
	NULL
FROM "leads" AS l
INNER JOIN "lead_stages" AS s ON s."id" = l."stage_id" AND s."kind" = 'won'
WHERE l."customer_id" IS NOT NULL
	AND l."deleted_at" IS NULL
ON CONFLICT ("lead_id") DO NOTHING;--> statement-breakpoint
-- Link conversations to customers by phone
UPDATE "conversations" AS conv
SET "customer_id" = c."id"
FROM "customers" AS c
WHERE conv."organization_id" = c."organization_id"
	AND regexp_replace(COALESCE(conv."customer_phone", ''), '[^0-9]', '', 'g')
		= regexp_replace(COALESCE(c."phone", ''), '[^0-9]', '', 'g')
	AND c."deleted_at" IS NULL
	AND conv."customer_id" IS NULL;--> statement-breakpoint
-- Point active_lead_id at the open deal when present
UPDATE "conversations" AS conv
SET "active_lead_id" = l."id"
FROM "leads" AS l
WHERE l."conversation_id" = conv."id"
	AND l."is_open" = true
	AND l."deleted_at" IS NULL
	AND conv."active_lead_id" IS NULL;
