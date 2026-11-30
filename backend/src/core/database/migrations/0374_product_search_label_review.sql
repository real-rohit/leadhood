-- 0374: Photo Gallery labelling. Agents label customer photos where they see them; the AI learns at
-- once; owners, admins and managers review the labels later and change a wrong one. Additive only.
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS message_id uuid;
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS conversation_id uuid;
-- discovery = Product Discovery tab / MCP queue, gallery = Photo Gallery (web or app), review = a
-- reviewer's change of an earlier label.
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS source varchar(16) NOT NULL DEFAULT 'discovery';
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS labelled_role varchar(16);
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS reviewed_by uuid;
-- The label that replaced this one when a reviewer changed it.
ALTER TABLE product_search_labels ADD COLUMN IF NOT EXISTS replaced_by uuid;
CREATE INDEX IF NOT EXISTS product_search_labels_org_message_idx
  ON product_search_labels (organization_id, message_id) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS product_search_labels_org_review_idx
  ON product_search_labels (organization_id, created_at DESC) WHERE undone_at IS NULL AND reviewed_at IS NULL;
-- A gallery photo finds its AI search by the photo's storage key.
CREATE INDEX IF NOT EXISTS product_search_logs_org_image_key_idx
  ON product_search_logs (organization_id, (image_ref->>'storageKey')) WHERE image_ref IS NOT NULL;
