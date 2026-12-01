-- 0295: what the AI is for (sales | support). Additive; every org stays on sales.
ALTER TABLE "business_profiles" ADD COLUMN IF NOT EXISTS "ai_purpose" varchar(20) DEFAULT 'sales' NOT NULL;
