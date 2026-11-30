-- AI photo generation runs: one run = products × (photo type, scene) items, made in the background.
CREATE TABLE IF NOT EXISTS "product_media_generation_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by_user_id" uuid,
  "source" varchar(16) DEFAULT 'web' NOT NULL,
  "status" varchar(16) DEFAULT 'queued' NOT NULL,
  "total" integer DEFAULT 0 NOT NULL,
  "done" integer DEFAULT 0 NOT NULL,
  "failed" integer DEFAULT 0 NOT NULL,
  "skipped" integer DEFAULT 0 NOT NULL,
  "request" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pm_gen_runs_org_created_idx" ON "product_media_generation_runs" ("organization_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_media_generation_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL REFERENCES "product_media_generation_runs"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "kind" varchar(40) NOT NULL,
  "scene" varchar(60),
  "status" varchar(16) DEFAULT 'queued' NOT NULL,
  "media_id" uuid,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pm_gen_items_run_idx" ON "product_media_generation_items" ("run_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pm_gen_items_org_status_idx" ON "product_media_generation_items" ("organization_id","status");
