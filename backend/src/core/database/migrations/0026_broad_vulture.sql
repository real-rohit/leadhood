ALTER TABLE "custom_intents" DROP CONSTRAINT "custom_intents_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "escalation_rules" DROP CONSTRAINT "escalation_rules_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "negotiation_rules" DROP CONSTRAINT "negotiation_rules_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "objection_playbooks" DROP CONSTRAINT "objection_playbooks_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "pricing_rules" DROP CONSTRAINT "pricing_rules_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "qualification_rules" DROP CONSTRAINT "qualification_rules_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "case_studies" DROP CONSTRAINT "case_studies_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "competitor_battlecards" DROP CONSTRAINT "competitor_battlecards_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "testimonials" DROP CONSTRAINT "testimonials_agent_id_ai_agent_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "custom_intents" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "escalation_rules" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "negotiation_rules" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "objection_playbooks" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "pricing_rules" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "qualification_rules" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "case_studies" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "competitor_battlecards" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "testimonials" DROP COLUMN "agent_id";