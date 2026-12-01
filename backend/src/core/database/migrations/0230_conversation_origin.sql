-- A chat's origin (where the lead came from) is its first live message that carries a
-- providerInstanceId or channel. Every source filter / Lead Source count recomputed it with a
-- DISTINCT ON over all of the org's messages (~1.5-3s per call, ~26 calls per dashboard load).
-- Stored on the conversation and kept in sync by a trigger on messages.
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS origin_instance text,
  ADD COLUMN IF NOT EXISTS origin_channel text,
  ADD COLUMN IF NOT EXISTS origin_message_id uuid,
  ADD COLUMN IF NOT EXISTS origin_message_at timestamptz;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conversation_origin_qualifies(p_deleted_at timestamptz, p_metadata jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT p_deleted_at IS NULL AND (
    COALESCE(p_metadata->>'providerInstanceId', '') <> ''
    OR COALESCE(p_metadata->>'channel', '') <> ''
  )
$$;
--> statement-breakpoint
-- Recompute one chat's origin from its messages (first qualifying by created_at, then id).
CREATE OR REPLACE FUNCTION conversation_origin_refresh(p_conv uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  IF p_conv IS NULL THEN
    RETURN;
  END IF;
  SELECT m.id, m.created_at,
         m.metadata->>'providerInstanceId' AS inst,
         m.metadata->>'channel' AS ch
  INTO r
  FROM messages m
  WHERE m.conversation_id = p_conv
    AND conversation_origin_qualifies(m.deleted_at, m.metadata)
  ORDER BY m.created_at, m.id
  LIMIT 1;
  UPDATE conversations
  SET origin_instance = r.inst,
      origin_channel = r.ch,
      origin_message_id = r.id,
      origin_message_at = r.created_at
  WHERE id = p_conv
    AND (origin_message_id IS DISTINCT FROM r.id
      OR origin_instance IS DISTINCT FROM r.inst
      OR origin_channel IS DISTINCT FROM r.ch);
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conversation_origin_from_messages() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_q boolean;
  new_q boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Common path: only a qualifying message older than the stored one can become the origin.
    IF NEW.conversation_id IS NOT NULL AND conversation_origin_qualifies(NEW.deleted_at, NEW.metadata) THEN
      UPDATE conversations
      SET origin_instance = NEW.metadata->>'providerInstanceId',
          origin_channel = NEW.metadata->>'channel',
          origin_message_id = NEW.id,
          origin_message_at = NEW.created_at
      WHERE id = NEW.conversation_id
        AND (origin_message_id IS NULL
          OR (NEW.created_at, NEW.id) < (origin_message_at, origin_message_id));
    END IF;
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF conversation_origin_qualifies(OLD.deleted_at, OLD.metadata) THEN
      PERFORM conversation_origin_refresh(OLD.conversation_id);
    END IF;
    RETURN NULL;
  END IF;

  -- UPDATE: delivery-status edits leave these unchanged, so they cost nothing.
  old_q := conversation_origin_qualifies(OLD.deleted_at, OLD.metadata);
  new_q := conversation_origin_qualifies(NEW.deleted_at, NEW.metadata);
  IF NOT old_q AND NOT new_q THEN
    RETURN NULL;
  END IF;
  IF old_q IS DISTINCT FROM new_q
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (NEW.metadata->>'providerInstanceId') IS DISTINCT FROM (OLD.metadata->>'providerInstanceId')
     OR (NEW.metadata->>'channel') IS DISTINCT FROM (OLD.metadata->>'channel') THEN
    PERFORM conversation_origin_refresh(NEW.conversation_id);
    IF OLD.conversation_id IS DISTINCT FROM NEW.conversation_id THEN
      PERFORM conversation_origin_refresh(OLD.conversation_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS conversation_origin_messages_trg ON messages;
--> statement-breakpoint
CREATE TRIGGER conversation_origin_messages_trg
AFTER INSERT OR DELETE OR UPDATE OF metadata, deleted_at, conversation_id, created_at ON messages
FOR EACH ROW EXECUTE FUNCTION conversation_origin_from_messages();
--> statement-breakpoint
-- Backfill (rerun-safe): one ordered pass over messages.
UPDATE conversations c
SET origin_instance = o.inst,
    origin_channel = o.ch,
    origin_message_id = o.id,
    origin_message_at = o.created_at
FROM (
  SELECT DISTINCT ON (m.conversation_id)
    m.conversation_id, m.id, m.created_at,
    m.metadata->>'providerInstanceId' AS inst,
    m.metadata->>'channel' AS ch
  FROM messages m
  WHERE m.conversation_id IS NOT NULL
    AND conversation_origin_qualifies(m.deleted_at, m.metadata)
  ORDER BY m.conversation_id, m.created_at, m.id
) o
WHERE c.id = o.conversation_id
  AND c.origin_message_id IS DISTINCT FROM o.id;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS conversations_org_origin_instance_idx
ON conversations (organization_id, origin_instance)
WHERE origin_message_id IS NOT NULL;
