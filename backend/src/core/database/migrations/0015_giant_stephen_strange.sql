CREATE TABLE "lead_conversation_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"active_agent_id" uuid,
	"current_node_id" varchar(255),
	"extracted_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"color" varchar(50),
	"order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flow_graphs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid,
	"nodes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"edges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_agent_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"prompt" text,
	"knowledge_base_namespace" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "stage_id" uuid;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_behavior_rules" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_conversation_states" ADD CONSTRAINT "lead_conversation_states_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_conversation_states" ADD CONSTRAINT "lead_conversation_states_active_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("active_agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_stages" ADD CONSTRAINT "lead_stages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_graphs" ADD CONSTRAINT "flow_graphs_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_agent_profiles" ADD CONSTRAINT "ai_agent_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_conversation_states_lead_idx" ON "lead_conversation_states" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_conversation_states_agent_idx" ON "lead_conversation_states" USING btree ("active_agent_id");--> statement-breakpoint
CREATE INDEX "lead_stages_org_idx" ON "lead_stages" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "flow_graphs_agent_idx" ON "flow_graphs" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "ai_agent_profiles_org_idx" ON "ai_agent_profiles" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_stage_id_lead_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."lead_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD CONSTRAINT "whatsapp_instances_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_behavior_rules" ADD CONSTRAINT "ai_behavior_rules_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;