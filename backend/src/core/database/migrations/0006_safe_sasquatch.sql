ALTER TYPE "public"."artifact_status" ADD VALUE 'pending_approval' BEFORE 'generated';--> statement-breakpoint
ALTER TYPE "public"."artifact_status" ADD VALUE 'approved' BEFORE 'generated';--> statement-breakpoint
ALTER TYPE "public"."artifact_status" ADD VALUE 'rejected_by_policy' BEFORE 'generated';--> statement-breakpoint
ALTER TYPE "public"."artifact_status" ADD VALUE 'countered' BEFORE 'generated';--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"artifact_id" uuid NOT NULL,
	"requested_discount" numeric(5, 2) NOT NULL,
	"approved_discount" numeric(5, 2),
	"status" varchar(50) DEFAULT 'pending' NOT NULL,
	"reason" text,
	"requested_by" varchar(50) DEFAULT 'AI' NOT NULL,
	"decision_maker_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "negotiation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"max_discount_percent" numeric(5, 2) DEFAULT '10.00',
	"auto_approval_discount_percent" numeric(5, 2) DEFAULT '5.00',
	"approval_required_amount" numeric(12, 2),
	"allow_custom_pricing" boolean DEFAULT false NOT NULL,
	"allow_product_substitution" boolean DEFAULT true NOT NULL,
	"allow_payment_plan_negotiation" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "negotiation_rules_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
ALTER TABLE "business_artifacts" ADD COLUMN "parent_artifact_id" uuid;--> statement-breakpoint
ALTER TABLE "business_artifacts" ADD COLUMN "version_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negotiation_rules" ADD CONSTRAINT "negotiation_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_requests_org_idx" ON "approval_requests" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "approval_requests_artifact_idx" ON "approval_requests" USING btree ("artifact_id");--> statement-breakpoint
CREATE INDEX "negotiation_rules_org_idx" ON "negotiation_rules" USING btree ("organization_id");