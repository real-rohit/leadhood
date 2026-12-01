-- Manual down for 0235_ops_costing (not in the journal; run by hand, after a backup).
-- Removes only the costing tables; stock, forms and Task Engine are untouched.
BEGIN;
DROP TABLE IF EXISTS "ops_cost_bookings";
DROP TABLE IF EXISTS "ops_cost_slip_items";
DROP TABLE IF EXISTS "ops_cost_lines";
DROP TABLE IF EXISTS "ops_cost_mappings";
DROP TABLE IF EXISTS "ops_cost_rates";
DROP TABLE IF EXISTS "ops_cost_heads";
-- So 0235 runs again on the next migrate (drizzle and scripts/migrate-lf.mjs both key on this sha256 of 0235_ops_costing.sql):
DELETE FROM drizzle.__drizzle_migrations WHERE hash = '73e9a431d2bdaf1317d4b5ffb611eed3d8b5d09f09c5b6e5679b88a2559991f0';
COMMIT;
