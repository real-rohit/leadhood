-- 0370: "Contact Leadhood" requests from workspaces whose trial or plan ended, handled on the
-- Leadhood Tenants page. Additive only.
CREATE TABLE IF NOT EXISTS "tenant_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid,
  "kind" varchar(32) DEFAULT 'contact' NOT NULL,
  "message" text DEFAULT '' NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "note" text,
  "lead_id" uuid,
  "handled_by" uuid,
  "handled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tenant_requests_status_created_idx" ON "tenant_requests" ("status", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tenant_requests_org_idx" ON "tenant_requests" ("organization_id");
