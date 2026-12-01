-- product-discovery #8: product names customers asked for that the catalog does not have. One row per
-- name per conversation per day (so repeats in one chat count once). Plus names the owner chose to ignore.
CREATE TABLE IF NOT EXISTS "product_demand_misses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name_key" text NOT NULL,
  "name" text NOT NULL,
  "query" text NOT NULL,
  "conversation_id" uuid,
  "match_mode" varchar(16),
  "asked_on" date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_demand_misses_once_per_day_uidx"
  ON "product_demand_misses" ("organization_id", "name_key", "conversation_id", "asked_on");
CREATE INDEX IF NOT EXISTS "product_demand_misses_org_created_idx"
  ON "product_demand_misses" ("organization_id", "created_at");

CREATE TABLE IF NOT EXISTS "product_demand_ignores" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("organization_id", "name_key")
);
