-- 0156 follow-up: only one open lead per conversation (leads_one_open_per_conversation_uidx).
-- Moving an old sibling deal to an open stage must not reopen it when the chat already has an
-- open lead — that raised a unique-violation and blocked the stage change.
CREATE OR REPLACE FUNCTION leads_sync_is_open_with_stage() RETURNS trigger AS $$
DECLARE
  k text;
BEGIN
  IF NEW.stage_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT kind::text INTO k FROM lead_stages WHERE id = NEW.stage_id;
  IF k = 'open' THEN
    IF NOT NEW.is_open AND (NEW.conversation_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM leads o
      WHERE o.conversation_id = NEW.conversation_id AND o.id <> NEW.id
        AND o.is_open AND o.deleted_at IS NULL
    )) THEN
      NEW.is_open := true;
    END IF;
  ELSIF k IN ('won', 'lost') THEN
    NEW.is_open := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
