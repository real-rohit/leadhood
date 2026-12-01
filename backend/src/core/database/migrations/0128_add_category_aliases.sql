-- product-discovery #7: other names a category is known by ("Indian", "indian marble" → "Indian Marble").
-- Used by catalog sync (external category_name → this category) and by search category filters. Additive.
ALTER TABLE "product_categories" ADD COLUMN IF NOT EXISTS "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL;
