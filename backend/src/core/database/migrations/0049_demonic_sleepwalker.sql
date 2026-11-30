CREATE TABLE "nurture_channel_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"session_keeper_enabled" boolean DEFAULT true NOT NULL,
	"session_keeper_max_touches" integer DEFAULT 3 NOT NULL,
	"session_keeper_gap_minutes" integer DEFAULT 90 NOT NULL,
	"window_closed_action" varchar(50) DEFAULT 'escalate_human' NOT NULL,
	"evolution_bridge_instance_id" uuid,
	"bridge_intro_template" text DEFAULT 'Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}',
	"playbook_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nurture_channel_settings_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
CREATE TABLE "nurture_engagement_statuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"slug" varchar(255) NOT NULL,
	"label" varchar(255) NOT NULL,
	"description" text,
	"is_terminal" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nurture_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"slug" varchar(255) NOT NULL,
	"label" varchar(255) NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nurture_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"slug" varchar(255) NOT NULL,
	"label" varchar(255) NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "segment_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "intent_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "engagement_status_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "nurture_summary" jsonb DEFAULT '{"who":"","wants":"","stuck":"","last_topic":""}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "nfd_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "nurture_delivery_state" varchar(50) DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "nurture_channel_settings" ADD CONSTRAINT "nurture_channel_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nurture_channel_settings" ADD CONSTRAINT "nurture_channel_settings_evolution_bridge_instance_id_whatsapp_instances_id_fk" FOREIGN KEY ("evolution_bridge_instance_id") REFERENCES "public"."whatsapp_instances"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nurture_engagement_statuses" ADD CONSTRAINT "nurture_engagement_statuses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nurture_intents" ADD CONSTRAINT "nurture_intents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nurture_segments" ADD CONSTRAINT "nurture_segments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nurture_channel_settings_org_idx" ON "nurture_channel_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nurture_statuses_org_slug_uidx" ON "nurture_engagement_statuses" USING btree ("organization_id","slug");--> statement-breakpoint
CREATE INDEX "nurture_statuses_org_active_idx" ON "nurture_engagement_statuses" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "nurture_intents_org_slug_uidx" ON "nurture_intents" USING btree ("organization_id","slug");--> statement-breakpoint
CREATE INDEX "nurture_intents_org_active_idx" ON "nurture_intents" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "nurture_segments_org_slug_uidx" ON "nurture_segments" USING btree ("organization_id","slug");--> statement-breakpoint
CREATE INDEX "nurture_segments_org_active_idx" ON "nurture_segments" USING btree ("organization_id","is_active");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_segment_id_nurture_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."nurture_segments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_engagement_status_id_nurture_engagement_statuses_id_fk" FOREIGN KEY ("engagement_status_id") REFERENCES "public"."nurture_engagement_statuses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_org_segment_idx" ON "leads" USING btree ("organization_id","segment_id");--> statement-breakpoint
CREATE INDEX "leads_org_engagement_idx" ON "leads" USING btree ("organization_id","engagement_status_id");--> statement-breakpoint
CREATE INDEX "leads_org_nfd_idx" ON "leads" USING btree ("organization_id","nfd_due_at");--> statement-breakpoint
CREATE INDEX "leads_intent_ids_idx" ON "leads" USING btree ("intent_ids");