ALTER TABLE "followup_rules" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "custom_intents" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "escalation_rules" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "negotiation_rules" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "objection_playbooks" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "qualification_rules" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "case_studies" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "competitor_battlecards" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "testimonials" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_agent_profiles" ADD COLUMN "internal_name" varchar(255);--> statement-breakpoint
ALTER TABLE "ai_agent_profiles" ADD COLUMN "tone_of_voice" varchar(100);--> statement-breakpoint
ALTER TABLE "ai_agent_profiles" ADD COLUMN "agent_identity_name" varchar(100);--> statement-breakpoint
ALTER TABLE "ai_agent_profiles" ADD COLUMN "agent_persona" text;--> statement-breakpoint
ALTER TABLE "ai_decision_traces" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_learning_reviews" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "followup_rules" ADD CONSTRAINT "followup_rules_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_intents" ADD CONSTRAINT "custom_intents_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escalation_rules" ADD CONSTRAINT "escalation_rules_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negotiation_rules" ADD CONSTRAINT "negotiation_rules_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objection_playbooks" ADD CONSTRAINT "objection_playbooks_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qualification_rules" ADD CONSTRAINT "qualification_rules_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_studies" ADD CONSTRAINT "case_studies_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_battlecards" ADD CONSTRAINT "competitor_battlecards_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testimonials" ADD CONSTRAINT "testimonials_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_decision_traces" ADD CONSTRAINT "ai_decision_traces_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_learning_reviews" ADD CONSTRAINT "ai_learning_reviews_agent_id_ai_agent_profiles_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "ai_agent_profiles" ("id", "organization_id", "name", "internal_name", "tone_of_voice", "agent_identity_name", "agent_persona", "created_at", "updated_at")
SELECT 
  gen_random_uuid(), 
  "organization_id", 
  COALESCE("agent_identity_name", "company_name", 'AI Assistant'),
  'Default Global Agent',
  "tone_of_voice",
  "agent_identity_name",
  "agent_persona",
  NOW(),
  NOW()
FROM "business_profiles";