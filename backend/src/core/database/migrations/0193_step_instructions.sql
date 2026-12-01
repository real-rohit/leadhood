-- 0193: "how to do it" text on a chain step, shown on the worker's card. Additive.
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "instructions" text;
