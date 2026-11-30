-- Vendor suite (docs/vendors/vendor-suite-plan.md, contracts docs/vendors/contracts.md).
-- Additive and safe on boot: ADD COLUMN IF NOT EXISTS with constant defaults (catalog-only on PG 11+),
-- three new empty tables, indexes IF NOT EXISTS. No data is changed; the one-time backfill script
-- (backend/src/scripts/backfill-vendor-suite.ts) fills verdicts, sources, media and offerings.
-- 1. vendor_profiles: lifecycle, AI vendor check, source, profiler output, merge, catalogue state.
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "status" varchar(24) DEFAULT 'active' NOT NULL;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "verdict" varchar(24);
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "verdict_confidence" real;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "verdict_reason" text;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "verdict_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "verdict_source" varchar(16);
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "source" varchar(24);
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "ai_summary" text;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "ai_summary_edited_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "ai_categories" jsonb;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "profiled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "profile_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "profile_error" text;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "merged_into_id" uuid REFERENCES "vendor_profiles"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "catalogue_status" varchar(16) DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN IF NOT EXISTS "catalogue_received_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_profiles_org_status_idx" ON "vendor_profiles" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_profiles_merged_into_idx" ON "vendor_profiles" ("merged_into_id");
--> statement-breakpoint
-- Profiler work list: profiles never profiled (or failed under 3 tries).
CREATE INDEX IF NOT EXISTS "vendor_profiles_profile_pending_idx" ON "vendor_profiles" ("organization_id", "updated_at")
  WHERE "profiled_at" IS NULL AND "status" <> 'removed';
--> statement-breakpoint
-- 2. vendor_offerings: rate date, evidence, source, bounded enrichment retries.
ALTER TABLE "vendor_offerings" ADD COLUMN IF NOT EXISTS "quoted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vendor_offerings" ADD COLUMN IF NOT EXISTS "evidence" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "vendor_offerings" ADD COLUMN IF NOT EXISTS "source" varchar(24);
--> statement-breakpoint
ALTER TABLE "vendor_offerings" ADD COLUMN IF NOT EXISTS "enrich_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "vendor_offerings" ADD COLUMN IF NOT EXISTS "enrich_error" text;
--> statement-breakpoint
-- 3. Catalogues (PDF / website / image batch) with a reading status.
CREATE TABLE IF NOT EXISTS "vendor_catalogues" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "vendor_id" uuid NOT NULL REFERENCES "vendor_profiles"("id") ON DELETE cascade,
  "kind" varchar(16) NOT NULL,
  "storage_key" text,
  "url" text,
  "file_name" varchar(255),
  "status" varchar(16) DEFAULT 'queued' NOT NULL,
  "pages" integer,
  "products_found" integer,
  "photos_found" integer,
  "error" text,
  "source" varchar(16),
  "source_ref" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_catalogues_org_vendor_idx" ON "vendor_catalogues" ("organization_id", "vendor_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_catalogues_org_status_idx" ON "vendor_catalogues" ("organization_id", "status");
--> statement-breakpoint
-- One catalogue per vendor + source message / link, so a re-delivered webhook does not read it twice.
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_catalogues_vendor_source_ref_uidx" ON "vendor_catalogues" ("vendor_id", "source_ref")
  WHERE "source_ref" IS NOT NULL;
--> statement-breakpoint
-- 4. Vendor photo library, described + embedded (gemini-embedding-2, 3072-d like product_embeddings).
CREATE TABLE IF NOT EXISTS "vendor_media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "vendor_id" uuid NOT NULL REFERENCES "vendor_profiles"("id") ON DELETE cascade,
  "offering_id" uuid REFERENCES "vendor_offerings"("id") ON DELETE set null,
  "catalogue_id" uuid REFERENCES "vendor_catalogues"("id") ON DELETE set null,
  "storage_key" text,
  "url" text,
  "mime_type" varchar(100),
  "width" integer,
  "height" integer,
  "file_size" integer,
  "content_hash" varchar(64),
  "source" varchar(16) NOT NULL,
  "source_ref" text,
  "page_number" integer,
  "ai_caption" text,
  "ai_product_name" text,
  "ai_tags" jsonb,
  "product_name" text,
  "caption" text,
  "label_status" varchar(16) DEFAULT 'ai' NOT NULL,
  "embedding" vector(3072),
  "embedded_at" timestamp with time zone,
  "embed_attempts" integer DEFAULT 0 NOT NULL,
  "embed_error" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_media_vendor_hash_uidx" ON "vendor_media" ("vendor_id", "content_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_media_org_vendor_idx" ON "vendor_media" ("organization_id", "vendor_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_media_org_embedded_idx" ON "vendor_media" ("organization_id", "embedded_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_media_offering_idx" ON "vendor_media" ("offering_id");
--> statement-breakpoint
-- Photo search candidates (no HNSW: pgvector cannot index plain vector above 2000 dims). The search
-- is a sequential scan over this partial index's rows of one org.
CREATE INDEX IF NOT EXISTS "vendor_media_embed_search_idx" ON "vendor_media" ("organization_id", "vendor_id")
  WHERE "embedding" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
-- Embed work list: not embedded yet, under 3 tries.
CREATE INDEX IF NOT EXISTS "vendor_media_embed_pending_idx" ON "vendor_media" ("organization_id", "created_at")
  WHERE "embedded_at" IS NULL AND "deleted_at" IS NULL AND "embed_attempts" < 3;
--> statement-breakpoint
-- 5. Outreach campaigns ("Ask for catalogue"); tasks link back via tasks.metadata.campaignId.
CREATE TABLE IF NOT EXISTS "vendor_outreach_campaigns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "name" varchar(200) NOT NULL,
  "goal" varchar(16) DEFAULT 'catalogue' NOT NULL,
  "message_template" text,
  "assignee_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "vendor_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "due_at" timestamp with time zone,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "repeat_days" integer,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_outreach_campaigns_org_status_idx" ON "vendor_outreach_campaigns" ("organization_id", "status");
--> statement-breakpoint
-- Campaign progress / board filter: outreach tasks by campaign (a small partial index).
CREATE INDEX IF NOT EXISTS "tasks_vendor_outreach_campaign_idx" ON "tasks" ("organization_id", (("metadata"->>'campaignId')))
  WHERE "task_type" = 'vendor_outreach';
