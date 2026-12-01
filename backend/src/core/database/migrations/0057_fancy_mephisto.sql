-- DoubleTick/Evolution multi-webhook races created multiple open conversations
-- for the same org+phone. Merge losers into the keeper, then enforce uniqueness.

CREATE TEMP TABLE _conv_dupes ON COMMIT DROP AS
WITH ranked AS (
  SELECT
    c.id,
    ROW_NUMBER() OVER (
      PARTITION BY c.organization_id, c.customer_phone
      ORDER BY COALESCE(mc.cnt, 0) DESC, c.last_message_at DESC NULLS LAST, c.created_at ASC, c.id ASC
    ) AS rn,
    FIRST_VALUE(c.id) OVER (
      PARTITION BY c.organization_id, c.customer_phone
      ORDER BY COALESCE(mc.cnt, 0) DESC, c.last_message_at DESC NULLS LAST, c.created_at ASC, c.id ASC
    ) AS keep_id
  FROM conversations c
  LEFT JOIN (
    SELECT conversation_id, count(*)::int AS cnt
    FROM messages
    WHERE deleted_at IS NULL
    GROUP BY conversation_id
  ) mc ON mc.conversation_id = c.id
  WHERE c.deleted_at IS NULL
)
SELECT id AS loser_id, keep_id
FROM ranked
WHERE rn > 1;

UPDATE messages m
SET conversation_id = d.keep_id,
    updated_at = now()
FROM _conv_dupes d
WHERE m.conversation_id = d.loser_id;

UPDATE tasks t
SET conversation_id = d.keep_id,
    updated_at = now()
FROM _conv_dupes d
WHERE t.conversation_id = d.loser_id;

UPDATE lead_followups lf
SET conversation_id = d.keep_id,
    updated_at = now()
FROM _conv_dupes d
WHERE lf.conversation_id = d.loser_id;

UPDATE business_artifacts ba
SET conversation_id = d.keep_id,
    updated_at = now()
FROM _conv_dupes d
WHERE ba.conversation_id = d.loser_id;

UPDATE ai_decision_traces t
SET conversation_id = d.keep_id
FROM _conv_dupes d
WHERE t.conversation_id = d.loser_id;

UPDATE escalation_arbiter_logs e
SET conversation_id = d.keep_id
FROM _conv_dupes d
WHERE e.conversation_id = d.loser_id;

-- Soft-delete loser open leads when the keeper already has an open lead
-- (one-open-per-conversation unique index).
UPDATE leads l
SET
  is_open = false,
  deleted_at = COALESCE(l.deleted_at, now()),
  updated_at = now()
FROM _conv_dupes d
WHERE l.conversation_id = d.loser_id
  AND l.deleted_at IS NULL
  AND l.is_open = true
  AND EXISTS (
    SELECT 1
    FROM leads k
    WHERE k.conversation_id = d.keep_id
      AND k.deleted_at IS NULL
      AND k.is_open = true
  );

-- Re-point remaining non-deleted loser leads onto the keeper.
UPDATE leads l
SET conversation_id = d.keep_id,
    updated_at = now()
FROM _conv_dupes d
WHERE l.conversation_id = d.loser_id
  AND l.deleted_at IS NULL;

-- Ensure keeper still points at an open lead when possible.
UPDATE conversations c
SET
  active_lead_id = COALESCE(
    c.active_lead_id,
    (
      SELECT l.id
      FROM leads l
      WHERE l.conversation_id = c.id
        AND l.deleted_at IS NULL
        AND l.is_open = true
      ORDER BY l.updated_at DESC
      LIMIT 1
    )
  ),
  updated_at = now()
WHERE c.id IN (SELECT DISTINCT keep_id FROM _conv_dupes);

-- Soft-delete duplicate conversations so the unique index can be created.
UPDATE conversations c
SET
  deleted_at = now(),
  updated_at = now(),
  active_lead_id = NULL
FROM _conv_dupes d
WHERE c.id = d.loser_id
  AND c.deleted_at IS NULL;

-- Drop exact inbound duplicates created by the original race (same provider messageId).
DELETE FROM messages a
USING messages b
WHERE a.conversation_id = b.conversation_id
  AND a.id > b.id
  AND a.deleted_at IS NULL
  AND b.deleted_at IS NULL
  AND a.metadata->>'messageId' IS NOT NULL
  AND a.metadata->>'messageId' = b.metadata->>'messageId';

CREATE UNIQUE INDEX IF NOT EXISTS "conversations_one_active_per_org_phone_uidx"
  ON "conversations" USING btree ("organization_id", "customer_phone")
  WHERE "deleted_at" IS NULL;
