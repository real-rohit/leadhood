-- AI orchestration redesign — hybrid product search (see
-- ai-orchestration-redesign/04-market-research-and-best-practices.md §9). Generated column, computed
-- by Postgres from the same fields the existing ILIKE search already checks (name, description, and
-- the metadata product_name/block_name/color/category_name fields) — never written by the app, so it
-- is intentionally NOT declared in schema/products.ts; every read of it happens via raw SQL in the new
-- hybrid search query, not through Drizzle's typed query builder.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "search_vector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("name", '')), 'A') ||
    setweight(
      to_tsvector(
        'english',
        coalesce("description", '') || ' ' ||
        coalesce("metadata"->>'product_name', '') || ' ' ||
        coalesce("metadata"->>'block_name', '') || ' ' ||
        coalesce("metadata"->>'color', '') || ' ' ||
        coalesce("metadata"->>'category_name', '')
      ),
      'B'
    )
  ) STORED;

CREATE INDEX IF NOT EXISTS "products_search_vector_gin_idx" ON "products" USING GIN ("search_vector");
