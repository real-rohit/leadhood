CREATE TYPE "public"."ai_status" AS ENUM('active', 'paused');--> statement-breakpoint
ALTER TYPE "public"."workflow_trigger_type" ADD VALUE 'intent_match';--> statement-breakpoint
ALTER TYPE "public"."workflow_trigger_type" ADD VALUE 'catch_all';--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "ai_status" "ai_status" DEFAULT 'active' NOT NULL;