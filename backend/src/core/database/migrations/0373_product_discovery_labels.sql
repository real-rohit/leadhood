-- 0373: Product Discovery labelling, learning and versioning. Additive only.
-- product_search_logs keeps the customer photo (storage key / url) and every candidate the engine
-- weighed, so a search can be labelled ("Check AI matches") and replayed later.
ALTER TABLE product_search_logs ADD COLUMN IF NOT EXISTS image_ref jsonb;
ALTER TABLE product_search_logs ADD COLUMN IF NOT EXISTS candidate_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE product_search_logs ADD COLUMN IF NOT EXISTS labelled_at timestamptz;
CREATE INDEX IF NOT EXISTS product_search_logs_org_photo_idx
  ON product_search_logs (organization_id, had_photo, created_at DESC);

-- One verdict per search. The row copies what it needs from the log (logs are kept 30 days,
-- labels for good). undone_at = the label was taken back (undo); it no longer counts.
CREATE TABLE IF NOT EXISTS product_search_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  log_id uuid,
  kind varchar(16) NOT NULL,
  verdict varchar(24) NOT NULL,
  correct_product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  query text NOT NULL DEFAULT '',
  args jsonb NOT NULL DEFAULT '{}'::jsonb,
  image_ref jsonb,
  shown_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  candidate_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  rank_shown integer,
  query_embedding vector(3072),
  embedding_model varchar(64),
  labelled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz
);
CREATE INDEX IF NOT EXISTS product_search_labels_org_created_idx
  ON product_search_labels (organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS product_search_labels_log_live_uidx
  ON product_search_labels (log_id) WHERE undone_at IS NULL AND log_id IS NOT NULL;

-- Every save of organizations.settings.productDiscovery, with undo.
CREATE TABLE IF NOT EXISTS product_discovery_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  settings jsonb NOT NULL,
  previous jsonb,
  source varchar(24) NOT NULL DEFAULT 'web',
  note text,
  changed_by uuid,
  replay jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_discovery_versions_org_created_idx
  ON product_discovery_versions (organization_id, created_at DESC);

-- Which model made each vector, so a better model can be swapped in and the old ones re-indexed.
-- kind grows to 64 characters for label:<uuid> and patch:<photo>:<n> vectors (widening a varchar
-- is a catalog-only change in Postgres, no table rewrite).
ALTER TABLE product_embeddings ADD COLUMN IF NOT EXISTS model varchar(64);
ALTER TABLE product_embeddings ADD COLUMN IF NOT EXISTS model_version varchar(32);
ALTER TABLE product_embeddings ALTER COLUMN kind TYPE varchar(64);
