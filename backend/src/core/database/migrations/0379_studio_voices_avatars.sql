-- 0379: Video Studio — several cloned voices and several saved avatars per member, one default each,
-- and the avatar picked per video. Additive only (new columns with defaults, a new table, an index).
ALTER TABLE "studio_voices" ADD COLUMN IF NOT EXISTS "is_default" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Until now a member kept one live voice: that (newest ready) voice becomes the member's default.
UPDATE "studio_voices" v SET "is_default" = true
WHERE v."deleted_at" IS NULL AND v."status" = 'ready'
  AND NOT EXISTS (
    SELECT 1 FROM "studio_voices" d
    WHERE d."organization_id" = v."organization_id" AND d."user_id" = v."user_id"
      AND d."deleted_at" IS NULL AND d."is_default" = true
  )
  AND v."id" = (
    SELECT n."id" FROM "studio_voices" n
    WHERE n."organization_id" = v."organization_id" AND n."user_id" = v."user_id"
      AND n."deleted_at" IS NULL AND n."status" = 'ready'
    ORDER BY n."created_at" DESC LIMIT 1
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_avatars" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "kind" varchar(20) DEFAULT 'stock' NOT NULL,        -- stock | photo | vrm
  "stock_id" varchar(40),                             -- kind stock: the stock presenter id
  "file_key" varchar(500),                            -- photo / vrm: private studio/{org}/avatars/ key
  "mime_type" varchar(80),
  "size_bytes" integer,
  "landmarks" jsonb DEFAULT '{}'::jsonb NOT NULL,     -- photo: eye / mouth points on the photo
  "is_default" boolean DEFAULT false NOT NULL,
  "consent_at" timestamp with time zone,              -- photo / vrm: the right to use this likeness
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_avatars_org_user_idx" ON "studio_avatars" ("organization_id", "user_id");
--> statement-breakpoint
-- The avatar a video's presenter uses: { kind: 'stock', stockId } or { kind: 'saved', avatarId }.
ALTER TABLE "studio_projects" ADD COLUMN IF NOT EXISTS "avatar" jsonb;
