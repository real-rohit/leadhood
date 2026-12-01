-- 0350: Meta 360 C7 — per-ad sales playbooks. The owner attaches a short playbook / offer to a
-- campaign, ad set or ad; the AI reads it for leads that came from that ad. Additive only.
CREATE TABLE IF NOT EXISTS "meta_ad_playbooks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "level" varchar(16) NOT NULL,
  "object_id" varchar(64) NOT NULL,
  "object_name" varchar(512),
  "product" varchar(300),
  "offer" text,
  "price_range" varchar(300),
  "playbook" text,
  "enabled" boolean DEFAULT true NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ad_playbooks_org_object_uidx" ON "meta_ad_playbooks" ("organization_id", "level", "object_id");
