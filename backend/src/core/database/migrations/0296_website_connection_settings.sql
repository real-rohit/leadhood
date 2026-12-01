-- G11.5: per-platform connection settings (Webflow: site, blog collection and its field map). Additive.
ALTER TABLE "website_connections" ADD COLUMN IF NOT EXISTS "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
