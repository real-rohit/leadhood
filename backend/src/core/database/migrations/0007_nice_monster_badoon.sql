CREATE TABLE "case_studies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"summary" text NOT NULL,
	"approved" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competitor_battlecards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"competitor_name" varchar(255) NOT NULL,
	"strengths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"differentiators" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "testimonials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"content" text NOT NULL,
	"approved" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "ai_status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "ai_status" SET DEFAULT 'active'::text;--> statement-breakpoint
DROP TYPE "public"."ai_status";--> statement-breakpoint
CREATE TYPE "public"."ai_status" AS ENUM('active', 'paused_by_system', 'paused_by_human');--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "ai_status" SET DEFAULT 'active'::"public"."ai_status";--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "ai_status" SET DATA TYPE "public"."ai_status" USING "ai_status"::"public"."ai_status";--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "ai_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "ai_paused_by" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "ai_pause_reason" varchar(255);--> statement-breakpoint
ALTER TABLE "case_studies" ADD CONSTRAINT "case_studies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_battlecards" ADD CONSTRAINT "competitor_battlecards_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testimonials" ADD CONSTRAINT "testimonials_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "case_studies_org_idx" ON "case_studies" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "case_studies_approved_idx" ON "case_studies" USING btree ("approved");--> statement-breakpoint
CREATE INDEX "competitor_battlecards_org_idx" ON "competitor_battlecards" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "competitor_battlecards_approved_idx" ON "competitor_battlecards" USING btree ("approved");--> statement-breakpoint
CREATE INDEX "testimonials_org_idx" ON "testimonials" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "testimonials_approved_idx" ON "testimonials" USING btree ("approved");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_ai_paused_by_users_id_fk" FOREIGN KEY ("ai_paused_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;