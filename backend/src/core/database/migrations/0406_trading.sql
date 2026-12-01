-- Trading desk: back-to-back sourcing, relay, negotiation and close (schema/trading.ts, modules/trading/CONTRACT.md).
CREATE TABLE IF NOT EXISTS "trade_deals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_no" integer NOT NULL,
  "customer_lead_id" uuid REFERENCES "leads"("id") ON DELETE set null,
  "customer_conversation_id" uuid,
  "enquiry_id" uuid,
  "source" varchar(24) DEFAULT 'chat' NOT NULL,
  "requirement" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "stage" varchar(24) DEFAULT 'NEW' NOT NULL,
  "resume_stage" varchar(24),
  "autonomy" varchar(12) DEFAULT 'shadow' NOT NULL,
  "owner_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "chosen_vendor_lead_id" uuid REFERENCES "leads"("id") ON DELETE set null,
  "chosen_quote_id" uuid,
  "unit" varchar(16) DEFAULT 'sqft' NOT NULL,
  "qty" numeric(14, 3),
  "customer_rate" numeric(14, 2),
  "vendor_rate" numeric(14, 2),
  "freight_rate" numeric(14, 2),
  "other_cost_rate" numeric(14, 2),
  "margin_rate" numeric(14, 2),
  "margin_pct" real,
  "total_value" numeric(16, 2),
  "currency" varchar(8) DEFAULT 'INR' NOT NULL,
  "gst_pct" real,
  "hsn_code" varchar(16),
  "customer_advance_received" numeric(16, 2) DEFAULT '0' NOT NULL,
  "vendor_advance_paid" numeric(16, 2) DEFAULT '0' NOT NULL,
  "message_cost" numeric(12, 2) DEFAULT '0' NOT NULL,
  "proforma_id" uuid,
  "purchase_order_id" uuid,
  "quote_valid_till" timestamp with time zone,
  "lost_reason" text,
  "sla_due_at" timestamp with time zone,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trade_deals_org_no_uq" ON "trade_deals" ("organization_id", "deal_no");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_deals_org_stage_idx" ON "trade_deals" ("organization_id", "stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_deals_org_owner_idx" ON "trade_deals" ("organization_id", "owner_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_deals_customer_lead_idx" ON "trade_deals" ("customer_lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_deals_sla_idx" ON "trade_deals" ("sla_due_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_deal_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "material_guess" varchar(200),
  "spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "qty" numeric(14, 3),
  "unit" varchar(16) DEFAULT 'sqft' NOT NULL,
  "hsn_code" varchar(16),
  "gst_pct" real,
  "catalog_match" varchar(12),
  "chosen_quote_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_deal_items_deal_idx" ON "trade_deal_items" ("deal_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_rfqs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "deal_item_id" uuid NOT NULL REFERENCES "trade_deal_items"("id") ON DELETE cascade,
  "vendor_lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
  "vendor_conversation_id" uuid,
  "wave" integer DEFAULT 1 NOT NULL,
  "rank_score" real,
  "rank_reasons" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "channel" varchar(12) DEFAULT 'warm' NOT NULL,
  "from_instance_id" uuid,
  "status" varchar(12) DEFAULT 'draft' NOT NULL,
  "message_text" text,
  "message_id" varchar(200),
  "sent_at" timestamp with time zone,
  "replied_at" timestamp with time zone,
  "reminder_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_rfqs_deal_idx" ON "trade_rfqs" ("deal_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_rfqs_vendor_idx" ON "trade_rfqs" ("organization_id", "vendor_lead_id", "sent_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_rfqs_status_idx" ON "trade_rfqs" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_vendor_quotes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "deal_item_id" uuid NOT NULL REFERENCES "trade_deal_items"("id") ON DELETE cascade,
  "rfq_id" uuid REFERENCES "trade_rfqs"("id") ON DELETE set null,
  "vendor_lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
  "raw_rate" numeric(14, 2),
  "raw_unit" varchar(24),
  "rate" numeric(14, 2),
  "unit" varchar(16) DEFAULT 'sqft' NOT NULL,
  "stock_qty" numeric(14, 3),
  "size" varchar(80),
  "thickness_mm" real,
  "finish" varchar(80),
  "lot_no" varchar(80),
  "photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "valid_till" timestamp with time zone,
  "freight_rate" numeric(14, 2),
  "landed_rate" numeric(14, 2),
  "photo_match_pct" real,
  "raw_text" text,
  "parse_confidence" real,
  "flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "is_confirmed" boolean DEFAULT false NOT NULL,
  "is_final" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_vendor_quotes_deal_idx" ON "trade_vendor_quotes" ("deal_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_vendor_quotes_vendor_idx" ON "trade_vendor_quotes" ("organization_id", "vendor_lead_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_relay_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "vendor_lead_id" uuid REFERENCES "leads"("id") ON DELETE set null,
  "customer_message_id" varchar(200),
  "vendor_message_id" varchar(200),
  "question" text NOT NULL,
  "vendor_question" text,
  "answer" text,
  "answered_by" varchar(12),
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "reminder_count" integer DEFAULT 0 NOT NULL,
  "asked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "answered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_relay_threads_deal_idx" ON "trade_relay_threads" ("deal_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_negotiation_rounds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "side" varchar(10) NOT NULL,
  "round_no" integer NOT NULL,
  "vendor_lead_id" uuid REFERENCES "leads"("id") ON DELETE set null,
  "their_offer" numeric(14, 2),
  "our_counter" numeric(14, 2),
  "action" varchar(16),
  "reason" text,
  "packages" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_negotiation_rounds_deal_idx" ON "trade_negotiation_rounds" ("deal_id", "side", "round_no");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_approvals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "trigger" varchar(32) NOT NULL,
  "context_line" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'pending' NOT NULL,
  "counter_value" numeric(14, 2),
  "notified_message_id" varchar(200),
  "decided_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "decided_via" varchar(12),
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_approvals_org_status_idx" ON "trade_approvals" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_approvals_deal_idx" ON "trade_approvals" ("deal_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_deal_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "kind" varchar(24) NOT NULL,
  "from_stage" varchar(24),
  "to_stage" varchar(24),
  "actor" varchar(8) DEFAULT 'bot' NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "reason" text,
  "data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_deal_events_deal_idx" ON "trade_deal_events" ("deal_id", "at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_shipments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "status" varchar(16) DEFAULT 'awaiting_qc' NOT NULL,
  "qc_photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "qc_match_pct" real,
  "qc_checklist" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "customer_qc_ok_at" timestamp with time zone,
  "packing_list_id" uuid,
  "transporter_name" varchar(160),
  "transport_rate" numeric(14, 2),
  "lr_no" varchar(80),
  "vehicle_no" varchar(40),
  "driver_phone" varchar(32),
  "eway_bill_no" varchar(40),
  "tracking" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "dispatched_at" timestamp with time zone,
  "delivered_at" timestamp with time zone,
  "delivery_photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "breakage_qty" numeric(14, 3),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_shipments_deal_idx" ON "trade_shipments" ("deal_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_complaints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "description" text NOT NULL,
  "photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "fault" varchar(12) DEFAULT 'unknown' NOT NULL,
  "claim_amount" numeric(14, 2),
  "status" varchar(12) DEFAULT 'open' NOT NULL,
  "task_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_complaints_deal_idx" ON "trade_complaints" ("deal_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "deal_id" uuid NOT NULL REFERENCES "trade_deals"("id") ON DELETE cascade,
  "proforma_id" uuid,
  "kind" varchar(12) DEFAULT 'advance' NOT NULL,
  "provider" varchar(16) DEFAULT 'razorpay' NOT NULL,
  "provider_link_id" varchar(80),
  "short_url" text,
  "amount" numeric(16, 2) NOT NULL,
  "amount_paid" numeric(16, 2) DEFAULT '0' NOT NULL,
  "status" varchar(16) DEFAULT 'created' NOT NULL,
  "last_event_id" varchar(80),
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trade_payments_deal_idx" ON "trade_payments" ("deal_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trade_payments_link_uq" ON "trade_payments" ("provider_link_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trade_payment_events" (
  "event_id" varchar(80) PRIMARY KEY NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "payment_id" uuid REFERENCES "trade_payments"("id") ON DELETE cascade,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "material_knowledge" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "material" varchar(160) NOT NULL,
  "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "category" varchar(80),
  "usage" text,
  "thickness_options" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "finishes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "pros" text,
  "cons" text,
  "care" text,
  "faq" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "approved" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "material_knowledge_org_material_uq" ON "material_knowledge" ("organization_id", "material");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rate_index_points" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "material" varchar(160) NOT NULL,
  "city" varchar(80) DEFAULT '' NOT NULL,
  "day" date NOT NULL,
  "unit" varchar(16) DEFAULT 'sqft' NOT NULL,
  "min_rate" numeric(14, 2),
  "median_rate" numeric(14, 2),
  "max_rate" numeric(14, 2),
  "sample_count" integer DEFAULT 0 NOT NULL,
  "sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rate_index_points_uq" ON "rate_index_points" ("organization_id", "material", "city", "day");
