-- Leads search matches '%term%' in chat messages and in lead fields (facts / extracted_data JSON).
-- Without trigram indexes each search scanned the org's whole message table (~1s) and every
-- lead state (~1.5s), three times per board column. pg_trgm is already installed on prod.
-- On prod these were built by hand with CREATE INDEX CONCURRENTLY first, so here they're no-ops.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_content_trgm_idx" ON "messages" USING gin ("content" gin_trgm_ops) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_states_extracted_data_trgm_idx" ON "lead_states" USING gin (("extracted_data"::text) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_states_facts_trgm_idx" ON "lead_states" USING gin (("facts"::text) gin_trgm_ops);
