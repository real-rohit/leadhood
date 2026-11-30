ALTER TABLE "ops_form_submissions" ADD COLUMN IF NOT EXISTS "linked_submission_ids" jsonb;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_form_fill_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"user_id" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"submission_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_form_dashboard_widgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"widget_key" varchar(64) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."ops_forms"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_fill_sessions" ADD CONSTRAINT "ops_form_fill_sessions_submission_id_ops_form_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."ops_form_submissions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_dashboard_widgets" ADD CONSTRAINT "ops_form_dashboard_widgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_dashboard_widgets" ADD CONSTRAINT "ops_form_dashboard_widgets_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."ops_forms"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_form_fill_sessions_form_idx" ON "ops_form_fill_sessions" USING btree ("form_id","opened_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_form_fill_sessions_org_idx" ON "ops_form_fill_sessions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_form_dashboard_widgets_form_idx" ON "ops_form_dashboard_widgets" USING btree ("form_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_form_dashboard_widgets_form_key" ON "ops_form_dashboard_widgets" USING btree ("form_id","widget_key");
