-- Marketing materials library: photos/videos the AI can send in followups and live replies. Additive only.
CREATE TABLE IF NOT EXISTS "marketing_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"name" varchar(255) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"media_type" varchar(16) NOT NULL,
	"url" text NOT NULL,
	"storage_key" varchar(512),
	"file_name" varchar(255),
	"mime_type" varchar(100),
	"file_size" integer,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"send_count" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone,
	"embedding" vector(3072),
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "marketing_materials_org_active_idx" ON "marketing_materials" ("organization_id","is_active");
ALTER TABLE "lead_followups" ADD COLUMN IF NOT EXISTS "marketing_material_id" uuid REFERENCES "marketing_materials"("id") ON DELETE set null;
