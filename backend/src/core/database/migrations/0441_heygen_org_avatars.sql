-- 0441: HeyGen avatars made from Leadhood belong to one organization. When many orgs share one HeyGen
-- account (platform-shared connection), each org sees only its own avatars. Additive only.
CREATE TABLE IF NOT EXISTS "heygen_org_avatars" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" varchar(120),                 -- HeyGen avatar group (a digital twin's group)
  "look_id" varchar(120),                  -- one HeyGen look, when known
  "name" varchar(120) NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "heygen_org_avatars_org_idx" ON "heygen_org_avatars" ("organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "heygen_org_avatars_group_uniq" ON "heygen_org_avatars" ("group_id") WHERE "group_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "heygen_org_avatars_look_uniq" ON "heygen_org_avatars" ("look_id") WHERE "look_id" IS NOT NULL;
