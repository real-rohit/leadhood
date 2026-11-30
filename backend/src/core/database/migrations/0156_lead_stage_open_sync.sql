-- Keep leads.is_open in step with the stage kind. Moving a closed lead to an "open" stage
-- (UI, MCP, auto-progression, action card…) left it is_open=false: the AI turn then found no
-- open lead and dropped customer replies with no reply and no task. Won/lost close the lead;
-- "future" leaves is_open as it is (parked deals can be either).
CREATE OR REPLACE FUNCTION leads_sync_is_open_with_stage() RETURNS trigger AS $$
DECLARE
  k text;
BEGIN
  IF NEW.stage_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT kind::text INTO k FROM lead_stages WHERE id = NEW.stage_id;
  IF k = 'open' THEN
    NEW.is_open := true;
  ELSIF k IN ('won', 'lost') THEN
    NEW.is_open := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS leads_sync_is_open_with_stage ON leads;
--> statement-breakpoint
CREATE TRIGGER leads_sync_is_open_with_stage
  BEFORE UPDATE OF stage_id ON leads
  FOR EACH ROW
  WHEN (NEW.stage_id IS DISTINCT FROM OLD.stage_id)
  EXECUTE FUNCTION leads_sync_is_open_with_stage();
