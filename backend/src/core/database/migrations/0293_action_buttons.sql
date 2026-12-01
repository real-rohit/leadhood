-- Owner buttons: any button, on any screen, doing any of the owner-set actions.
-- Additive. The chain entry points (Tasks page buttons) move into it once.
CREATE TABLE IF NOT EXISTS "action_buttons" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "label" varchar(40) NOT NULL,
  "icon" varchar(32),
  "color" varchar(16),
  "sort_order" integer DEFAULT 0 NOT NULL,
  "places" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "audience" jsonb,
  "actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "confirm_text" varchar(200),
  "chain_id" uuid REFERENCES "process_templates"("id") ON DELETE SET NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "press_count" integer DEFAULT 0 NOT NULL,
  "last_pressed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "action_buttons_org_idx" ON "action_buttons" ("organization_id");
--> statement-breakpoint
-- Each chain entry point becomes a Tasks-page button of that chain (same form, name, people, rights).
INSERT INTO "action_buttons" ("organization_id", "label", "places", "audience", "actions", "chain_id", "sort_order")
SELECT t."organization_id",
  left(coalesce(nullif(e->>'label', ''), f."name", 'Form'), 40),
  '[{"place":"tasks"}]'::jsonb,
  CASE WHEN jsonb_typeof(e->'audience') = 'object' THEN e->'audience' ELSE NULL END,
  jsonb_build_array(jsonb_build_object(
    'type', 'open_form',
    'formId', e->>'formId',
    'canStart', coalesce((e->>'canStart')::boolean, true),
    'showEntries', CASE WHEN coalesce((e->>'showMine')::boolean, true) THEN 'today' ELSE 'none' END,
    'entriesScope', CASE WHEN e->>'entriesScope' = 'all' THEN 'all' ELSE 'own' END
  )),
  t."id",
  (row_number() OVER (PARTITION BY t."organization_id"))::integer
FROM "process_templates" t
CROSS JOIN LATERAL jsonb_array_elements(coalesce(t."entry_points", '[]'::jsonb)) e
LEFT JOIN "ops_forms" f ON f."id"::text = e->>'formId'
WHERE t."deleted_at" IS NULL AND jsonb_typeof(t."entry_points") = 'array' AND e->>'formId' IS NOT NULL;
--> statement-breakpoint
UPDATE "process_templates" SET "entry_points" = '[]'::jsonb
WHERE jsonb_typeof("entry_points") = 'array' AND jsonb_array_length("entry_points") > 0;
