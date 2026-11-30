-- 0372: publish a vendor's product to our catalog with a margin.
-- margin_* = the margin last applied; catalog_cost = the vendor rate the catalog price was made from
-- (a later rate change shows "price changed, review"); catalog_published_at = when it was published.
-- All internal: the catalog product carries only our selling price, never the vendor or its cost.
ALTER TABLE vendor_offerings ADD COLUMN IF NOT EXISTS margin_pct numeric(6, 2);
ALTER TABLE vendor_offerings ADD COLUMN IF NOT EXISTS margin_fixed numeric(14, 2);
ALTER TABLE vendor_offerings ADD COLUMN IF NOT EXISTS catalog_cost numeric(14, 2);
ALTER TABLE vendor_offerings ADD COLUMN IF NOT EXISTS catalog_published_at timestamptz;
