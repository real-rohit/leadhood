-- 0294: Colony workspaces (week 1) — flats, contacts with roles, bill heads, complaint handlers. Additive.
CREATE TABLE IF NOT EXISTS "colony_units" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(60) NOT NULL,
  "tower" varchar(60),
  "flat_no" varchar(30) NOT NULL,
  "unit_type" varchar(40),
  "area_sqft" numeric(10, 2),
  "opening_due" numeric(12, 2) DEFAULT '0' NOT NULL,
  "notes" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "colony_units_org_code_uidx" ON "colony_units" ("organization_id", "code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "colony_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "customer_id" uuid REFERENCES "customers"("id") ON DELETE SET NULL,
  "unit_id" uuid REFERENCES "colony_units"("id") ON DELETE SET NULL,
  "name" varchar(255) NOT NULL,
  "phone" varchar(30) NOT NULL,
  "roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "trade" varchar(60),
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "colony_contacts_org_phone_unit_uidx" ON "colony_contacts" ("organization_id", "phone", COALESCE("unit_id", '00000000-0000-0000-0000-000000000000'::uuid));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "colony_contacts_org_unit_idx" ON "colony_contacts" ("organization_id", "unit_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "colony_bill_heads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "rule" varchar(20) DEFAULT 'fixed' NOT NULL,
  "amount" numeric(12, 2) DEFAULT '0' NOT NULL,
  "type_amounts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "colony_bill_heads_org_idx" ON "colony_bill_heads" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "colony_complaint_handlers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "category" varchar(60) NOT NULL,
  "primary_contact_id" uuid REFERENCES "colony_contacts"("id") ON DELETE SET NULL,
  "backup_contact_id" uuid REFERENCES "colony_contacts"("id") ON DELETE SET NULL,
  "response_minutes" integer DEFAULT 120 NOT NULL,
  "urgent_response_minutes" integer DEFAULT 30 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "colony_complaint_handlers_org_cat_uidx" ON "colony_complaint_handlers" ("organization_id", "category");
