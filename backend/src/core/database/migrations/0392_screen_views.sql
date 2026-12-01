-- App usage: which screen a member opened and for how long (route pattern only, no ids or content).
CREATE TABLE IF NOT EXISTS "screen_views" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "route_pattern" varchar(200) NOT NULL,
  "shell" varchar(12) NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "seconds" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "screen_views_org_started_idx" ON "screen_views" USING btree ("organization_id","started_at");
