CREATE TYPE "public"."lead_enquiry_review_decision" AS ENUM('map_catalog', 'request_sourcing', 'reject');--> statement-breakpoint
CREATE TYPE "public"."lead_enquiry_source" AS ENUM('ai', 'agent', 'form', 'import');--> statement-breakpoint
CREATE TYPE "public"."lead_enquiry_status" AS ENUM('needs_review', 'mapped', 'sourcing', 'sourced', 'rejected');--> statement-breakpoint
CREATE TABLE "lead_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"product_id" uuid,
	"requested_name" varchar(500) NOT NULL,
	"quantity" numeric(14, 2),
	"unit" varchar(64),
	"timeline" varchar(255),
	"needed_by" timestamp with time zone,
	"status" "lead_enquiry_status" DEFAULT 'needs_review' NOT NULL,
	"source" "lead_enquiry_source" DEFAULT 'agent' NOT NULL,
	"review_decision" "lead_enquiry_review_decision",
	"rejection_reason" varchar(255),
	"suggested_product_id" uuid,
	"match_confidence" numeric(5, 4),
	"reviewed_by_id" uuid,
	"reviewed_at" timestamp with time zone,
	"sourcing_task_id" uuid,
	"market_quote" jsonb,
	"fingerprint" varchar(255),
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD COLUMN "is_sourcing_agent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_enquiries" ADD CONSTRAINT "lead_enquiries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_enquiries" ADD CONSTRAINT "lead_enquiries_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_enquiries" ADD CONSTRAINT "lead_enquiries_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_enquiries" ADD CONSTRAINT "lead_enquiries_suggested_product_id_products_id_fk" FOREIGN KEY ("suggested_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_enquiries" ADD CONSTRAINT "lead_enquiries_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_enquiries_org_idx" ON "lead_enquiries" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "lead_enquiries_lead_idx" ON "lead_enquiries" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_enquiries_status_idx" ON "lead_enquiries" USING btree ("status");--> statement-breakpoint
CREATE INDEX "lead_enquiries_lead_fingerprint_idx" ON "lead_enquiries" USING btree ("lead_id","fingerprint");