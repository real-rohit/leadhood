-- G11.6: a site's own domain (sites.custom_domain) and where its setup stands. Additive.
ALTER TABLE "sites" ADD COLUMN IF NOT EXISTS "domain_state" jsonb DEFAULT '{}'::jsonb NOT NULL;
