-- Custom SQL migration file, put your code below! --
TRUNCATE TABLE "escalation_rules";
ALTER TABLE "escalation_rules" DROP COLUMN IF EXISTS "trigger_condition";
ALTER TABLE "escalation_rules" DROP COLUMN IF EXISTS "condition_value";
ALTER TABLE "escalation_rules" ADD COLUMN "rule" text NOT NULL;