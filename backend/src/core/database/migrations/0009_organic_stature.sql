CREATE TABLE "ai_behavior_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"category" varchar(100) NOT NULL,
	"rule_name" varchar(255) NOT NULL,
	"content" text NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_decision_traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"intent" varchar(255),
	"rules_used" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tools_called" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_learning_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"proposed_rule" text NOT NULL,
	"rationale" text,
	"confidence_score" integer,
	"status" varchar(50) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "business_profiles" ADD COLUMN "agent_identity_name" varchar(100);--> statement-breakpoint
ALTER TABLE "business_profiles" ADD COLUMN "agent_persona" text;--> statement-breakpoint
ALTER TABLE "ai_behavior_rules" ADD CONSTRAINT "ai_behavior_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_decision_traces" ADD CONSTRAINT "ai_decision_traces_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_decision_traces" ADD CONSTRAINT "ai_decision_traces_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_decision_traces" ADD CONSTRAINT "ai_decision_traces_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_learning_reviews" ADD CONSTRAINT "ai_learning_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_behavior_rules_org_idx" ON "ai_behavior_rules" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ai_decision_traces_org_idx" ON "ai_decision_traces" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ai_decision_traces_conv_idx" ON "ai_decision_traces" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "ai_learning_reviews_org_idx" ON "ai_learning_reviews" USING btree ("organization_id");