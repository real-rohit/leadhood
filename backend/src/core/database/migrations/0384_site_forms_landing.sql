-- 0384: website forms (several per site, custom fields, per-form routing), their submissions,
-- campaign landing pages (site_pages kind 'landing' + campaign) and more domains per site.
-- Additive only.
ALTER TABLE site_pages ADD COLUMN IF NOT EXISTS campaign jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS site_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active',
  fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  routing jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_forms_site_idx ON site_forms (site_id);

CREATE TABLE IF NOT EXISTS site_form_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  form_id uuid REFERENCES site_forms(id) ON DELETE SET NULL,
  page_id uuid REFERENCES site_pages(id) ON DELETE SET NULL,
  path varchar(200) NOT NULL DEFAULT '/',
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  outcome varchar(16) NOT NULL DEFAULT 'new',
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  utm jsonb NOT NULL DEFAULT '{}'::jsonb,
  replies jsonb NOT NULL DEFAULT '{}'::jsonb,
  host varchar(255),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_form_submissions_org_created_idx ON site_form_submissions (organization_id, created_at);
CREATE INDEX IF NOT EXISTS site_form_submissions_form_created_idx ON site_form_submissions (form_id, created_at);

CREATE TABLE IF NOT EXISTS site_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  domain varchar(255) NOT NULL UNIQUE,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  page_id uuid REFERENCES site_pages(id) ON DELETE SET NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_domains_site_idx ON site_domains (site_id);
