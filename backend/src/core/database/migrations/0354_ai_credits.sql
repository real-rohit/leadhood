-- 0354: AI credits (docs/billing/ai-credits-plan.md). Additive only; nothing is charged or blocked
-- until System Console → AI platform → Credits is switched on (platform_settings.aiCredits.enabled).
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'elevenlabs';--> statement-breakpoint
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'kling';--> statement-breakpoint
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'runway';--> statement-breakpoint
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'luma';--> statement-breakpoint
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'fal';--> statement-breakpoint
ALTER TYPE "ai_provider" ADD VALUE IF NOT EXISTS 'replicate';--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "credits" numeric(14, 4);--> statement-breakpoint
-- platform (Leadhood keys, credits charged) | byok (the org's own key) | exempt (metered, never blocked) | org (platform keys off)
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "billed_by" varchar(10);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_credit_topups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "pack_id" varchar(32) NOT NULL,
  "credits" numeric(14, 4) NOT NULL,
  "credits_left" numeric(14, 4) NOT NULL,
  "price_inr" integer NOT NULL,
  "amount_paise" integer NOT NULL,
  "status" varchar(12) DEFAULT 'pending' NOT NULL,   -- pending | paid | cancelled
  "razorpay_link_id" varchar(64),
  "razorpay_payment_id" varchar(64),
  "short_url" text,
  "created_by" uuid,
  "paid_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_credit_topups_payment_uq" ON "ai_credit_topups" ("razorpay_payment_id") WHERE "razorpay_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_credit_topups_link_uq" ON "ai_credit_topups" ("razorpay_link_id") WHERE "razorpay_link_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_credit_topups_org_idx" ON "ai_credit_topups" ("organization_id", "status", "expires_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_credit_adjustments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "period" varchar(10) NOT NULL,
  "credits" numeric(14, 4) NOT NULL,
  "reason" text NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_credit_adjustments_org_period_idx" ON "ai_credit_adjustments" ("organization_id", "period");
