-- Data sets: rows the Leadhood Capture extension reads from list pages (a contractor table, a directory listing) by list recipe. Additive.
CREATE TABLE IF NOT EXISTS "capture_datasets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" varchar(40) NOT NULL,
  "label" varchar(80) NOT NULL,
  "site" varchar(120),
  "columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "row_count" integer DEFAULT 0 NOT NULL,
  "last_url" varchar(500),
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "capture_datasets_org_key_uidx" ON "capture_datasets" ("organization_id", "key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "capture_dataset_rows" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dataset_id" uuid NOT NULL REFERENCES "capture_datasets"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "seq" bigserial NOT NULL,
  "row_key" varchar(64) NOT NULL,
  "data" jsonb NOT NULL,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "capture_dataset_rows_key_uidx" ON "capture_dataset_rows" ("dataset_id", "row_key");
