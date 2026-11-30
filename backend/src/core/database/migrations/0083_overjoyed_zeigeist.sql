CREATE TABLE "ops_form_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"event" varchar(32) NOT NULL,
	"changes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_form_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"form_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"submitted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"audience" jsonb DEFAULT '{"mode":"all"}'::jsonb NOT NULL,
	"settings" jsonb DEFAULT '{"autoTimestamp":true}'::jsonb NOT NULL,
	"status" "definition_status" DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ops_form_events" ADD CONSTRAINT "ops_form_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_form_events" ADD CONSTRAINT "ops_form_events_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."ops_forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_form_events" ADD CONSTRAINT "ops_form_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_form_submissions" ADD CONSTRAINT "ops_form_submissions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_form_submissions" ADD CONSTRAINT "ops_form_submissions_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."ops_forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_form_submissions" ADD CONSTRAINT "ops_form_submissions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_forms" ADD CONSTRAINT "ops_forms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_forms" ADD CONSTRAINT "ops_forms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ops_form_events_form_idx" ON "ops_form_events" USING btree ("form_id");--> statement-breakpoint
CREATE INDEX "ops_form_events_org_idx" ON "ops_form_events" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ops_form_submissions_form_idx" ON "ops_form_submissions" USING btree ("form_id");--> statement-breakpoint
CREATE INDEX "ops_form_submissions_org_idx" ON "ops_form_submissions" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "ops_forms_org_idx" ON "ops_forms" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ops_forms_status_idx" ON "ops_forms" USING btree ("organization_id","status");