-- Lead Intelligence counted every lead's JSON (facts, extracted_data, customer_data, ai_memory)
-- for ~60 keys on each request: 23s at 75k leads. This table keeps each scalar key as one row,
-- kept in sync by triggers on every write path, so the widgets are an indexed GROUP BY.
-- store: 1 = lead_states.facts, 2 = lead_states.extracted_data, 3 = leads.customer_data, 4 = leads.ai_memory
-- value matches scalarJsonText (lead-field-value.sql.ts): string/number/boolean, trimmed, non-empty.
CREATE TABLE IF NOT EXISTS lead_field_values (
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  store smallint NOT NULL,
  key text NOT NULL,
  value text NOT NULL,
  PRIMARY KEY (lead_id, store, key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lead_field_values_org_key_idx ON lead_field_values (organization_id, key);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lead_field_values_set(p_lead uuid, p_org uuid, p_store smallint, p_doc jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM lead_field_values WHERE lead_id = p_lead AND store = p_store;
  IF p_org IS NULL OR jsonb_typeof(p_doc) IS DISTINCT FROM 'object' THEN
    RETURN;
  END IF;
  INSERT INTO lead_field_values (lead_id, organization_id, store, key, value)
  SELECT p_lead, p_org, p_store, e.key, trim(e.value #>> '{}')
  FROM jsonb_each(p_doc) e
  WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
    AND trim(e.value #>> '{}') <> '';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lead_field_values_from_leads() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    UPDATE lead_field_values SET organization_id = NEW.organization_id WHERE lead_id = NEW.id;
  END IF;
  IF TG_OP = 'INSERT' OR NEW.customer_data IS DISTINCT FROM OLD.customer_data
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    PERFORM lead_field_values_set(NEW.id, NEW.organization_id, 3::smallint, NEW.customer_data);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.ai_memory IS DISTINCT FROM OLD.ai_memory
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    PERFORM lead_field_values_set(NEW.id, NEW.organization_id, 4::smallint, NEW.ai_memory);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lead_field_values_from_lead_states() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_org uuid;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND (TG_OP = 'DELETE' OR NEW.lead_id IS DISTINCT FROM OLD.lead_id) THEN
    DELETE FROM lead_field_values WHERE lead_id = OLD.lead_id AND store IN (1, 2);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  SELECT organization_id INTO v_org FROM leads WHERE id = NEW.lead_id;
  IF TG_OP = 'INSERT' OR NEW.lead_id IS DISTINCT FROM OLD.lead_id OR NEW.facts IS DISTINCT FROM OLD.facts THEN
    PERFORM lead_field_values_set(NEW.lead_id, v_org, 1::smallint, NEW.facts);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
     OR NEW.extracted_data IS DISTINCT FROM OLD.extracted_data THEN
    PERFORM lead_field_values_set(NEW.lead_id, v_org, 2::smallint, NEW.extracted_data);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS lead_field_values_leads_trg ON leads;
--> statement-breakpoint
CREATE TRIGGER lead_field_values_leads_trg
AFTER INSERT OR UPDATE OF customer_data, ai_memory, organization_id ON leads
FOR EACH ROW EXECUTE FUNCTION lead_field_values_from_leads();
--> statement-breakpoint
DROP TRIGGER IF EXISTS lead_field_values_lead_states_trg ON lead_states;
--> statement-breakpoint
CREATE TRIGGER lead_field_values_lead_states_trg
AFTER INSERT OR DELETE OR UPDATE OF facts, extracted_data, lead_id ON lead_states
FOR EACH ROW EXECUTE FUNCTION lead_field_values_from_lead_states();
--> statement-breakpoint
-- Backfill (rerun-safe). ~8s / 610k rows at 75k leads.
INSERT INTO lead_field_values (lead_id, organization_id, store, key, value)
SELECT l.id, l.organization_id, x.store, x.key, x.value
FROM leads l
LEFT JOIN lead_states s ON s.lead_id = l.id
CROSS JOIN LATERAL (
  SELECT 1::smallint AS store, e.key, trim(e.value #>> '{}') AS value
    FROM jsonb_each(CASE WHEN jsonb_typeof(s.facts) = 'object' THEN s.facts ELSE '{}'::jsonb END) e
    WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
  UNION ALL
  SELECT 2::smallint, e.key, trim(e.value #>> '{}')
    FROM jsonb_each(CASE WHEN jsonb_typeof(s.extracted_data) = 'object' THEN s.extracted_data ELSE '{}'::jsonb END) e
    WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
  UNION ALL
  SELECT 3::smallint, e.key, trim(e.value #>> '{}')
    FROM jsonb_each(CASE WHEN jsonb_typeof(l.customer_data) = 'object' THEN l.customer_data ELSE '{}'::jsonb END) e
    WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
  UNION ALL
  SELECT 4::smallint, e.key, trim(e.value #>> '{}')
    FROM jsonb_each(CASE WHEN jsonb_typeof(l.ai_memory) = 'object' THEN l.ai_memory ELSE '{}'::jsonb END) e
    WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
) x
WHERE x.value <> ''
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ANALYZE lead_field_values;
