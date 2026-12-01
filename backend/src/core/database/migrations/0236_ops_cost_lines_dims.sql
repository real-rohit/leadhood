ALTER TABLE "ops_cost_lines" ADD COLUMN IF NOT EXISTS "dimensions" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_lines_dims_gin" ON "ops_cost_lines" USING gin ("dimensions");
