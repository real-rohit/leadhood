CREATE TABLE "agent_work_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"metric" varchar(64) NOT NULL,
	"period_type" varchar(16) NOT NULL,
	"period_start" date NOT NULL,
	"target_value" integer DEFAULT 0 NOT NULL,
	"set_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_work_targets" ADD CONSTRAINT "agent_work_targets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_work_targets" ADD CONSTRAINT "agent_work_targets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_work_targets" ADD CONSTRAINT "agent_work_targets_set_by_user_id_users_id_fk" FOREIGN KEY ("set_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_work_targets_org_user_metric_period_uidx" ON "agent_work_targets" USING btree ("organization_id","user_id","metric","period_type","period_start");--> statement-breakpoint
CREATE INDEX "agent_work_targets_org_period_idx" ON "agent_work_targets" USING btree ("organization_id","period_type","period_start");--> statement-breakpoint
CREATE INDEX "agent_work_targets_user_idx" ON "agent_work_targets" USING btree ("user_id");