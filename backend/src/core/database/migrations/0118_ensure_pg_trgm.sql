-- Product search fuzzy name matching (word_similarity, §10ag) needs pg_trgm. It is already present
-- on the prod-synced local DB, but no migration ever created it — make it explicit. Idempotent.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
