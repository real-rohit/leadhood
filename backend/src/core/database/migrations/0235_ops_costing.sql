-- Operations costing B1+B2 (docs/ops-costing-plan.md). Additive only; flag OPS_COSTING /
-- enabledModules.opsCosting (off by default). Tables in FK order; no reference to 0176.
-- Down: 0202_ops_costing_down.sql (run by hand).
CREATE TABLE IF NOT EXISTS "ops_cost_heads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" varchar(120) NOT NULL,
	"unit" varchar(32) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cost_heads_org_name" ON "ops_cost_heads" ("organization_id", lower("name")) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_cost_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"head_id" uuid NOT NULL REFERENCES "ops_cost_heads"("id") ON DELETE CASCADE,
	"rate" numeric(14, 4) NOT NULL,
	"effective_from" date NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cost_rates_head_from" ON "ops_cost_rates" ("head_id", "effective_from");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_cost_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"form_id" uuid NOT NULL REFERENCES "ops_forms"("id") ON DELETE CASCADE,
	"head_id" uuid NOT NULL REFERENCES "ops_cost_heads"("id") ON DELETE CASCADE,
	"quantity_mode" varchar(16) DEFAULT 'field' NOT NULL,
	"field_key" varchar(120) NOT NULL,
	"end_field_key" varchar(120),
	"condition_field_key" varchar(120),
	"condition_equals" varchar(240),
	"max_duration_hours" numeric(10, 2),
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cost_mappings_unique" ON "ops_cost_mappings" ("form_id", "field_key", "head_id", coalesce("condition_field_key", ''), lower(coalesce("condition_equals", '')));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_mappings_org_idx" ON "ops_cost_mappings" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_cost_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"head_id" uuid REFERENCES "ops_cost_heads"("id") ON DELETE SET NULL,
	"mapping_id" uuid REFERENCES "ops_cost_mappings"("id") ON DELETE SET NULL,
	"source" varchar(16) DEFAULT 'form' NOT NULL,
	"form_id" uuid REFERENCES "ops_forms"("id") ON DELETE CASCADE,
	"submission_id" uuid REFERENCES "ops_form_submissions"("id") ON DELETE CASCADE,
	"slot" integer,
	"share_count" integer,
	"item_key" varchar(160),
	"item_label" varchar(160),
	"quantity" numeric(14, 4) NOT NULL,
	"unit" varchar(32) NOT NULL,
	"rate" numeric(14, 4),
	"amount" numeric(14, 2),
	"rate_effective_from" date,
	"booked_on" date NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"superseded_at" timestamp with time zone,
	"repriced_at" timestamp with time zone,
	"note" varchar(240),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_lines_item_idx" ON "ops_cost_lines" ("organization_id", "item_key") WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_lines_submission_idx" ON "ops_cost_lines" ("submission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_lines_booked_idx" ON "ops_cost_lines" ("organization_id", "booked_on");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_cost_slip_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL REFERENCES "ops_form_submissions"("id") ON DELETE CASCADE,
	"slot" integer DEFAULT 0 NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"form_id" uuid NOT NULL REFERENCES "ops_forms"("id") ON DELETE CASCADE,
	"item_key" varchar(160),
	"item_label" varchar(160),
	"item_submission_id" uuid REFERENCES "ops_form_submissions"("id") ON DELETE SET NULL,
	"resolved_via" varchar(16) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cost_slip_items_slip_slot" ON "ops_cost_slip_items" ("submission_id", "slot");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_slip_items_item_idx" ON "ops_cost_slip_items" ("organization_id", "item_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_cost_bookings" (
	"submission_id" uuid PRIMARY KEY REFERENCES "ops_form_submissions"("id") ON DELETE CASCADE,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"form_id" uuid NOT NULL REFERENCES "ops_forms"("id") ON DELETE CASCADE,
	"status" varchar(16) NOT NULL,
	"gaps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" varchar(500),
	"attempts" integer DEFAULT 1 NOT NULL,
	"booked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_bookings_status_idx" ON "ops_cost_bookings" ("organization_id", "status");
