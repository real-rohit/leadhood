-- Running numbers for autonumber questions (ORD-0001). Additive only.
CREATE TABLE IF NOT EXISTS "ops_form_counters" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "form_id" uuid NOT NULL REFERENCES "ops_forms"("id"),
  "field_key" varchar(128) NOT NULL,
  "last_value" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_form_counters_field_uidx" ON "ops_form_counters" ("form_id", "field_key");
