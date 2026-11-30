-- Bidirectional merge: conversation.labels ↔ lead.tags
-- Safe to re-run (idempotent union).
--
-- 1) Lead tags ← union(tags, labels)
-- 2) Conversation labels ← non-system tags from the merged lead tags
--    (system source tags: inbox-lead, indiamart, imported stay on lead only)

BEGIN;

-- Preview (optional): uncomment to inspect before applying
-- SELECT l.id AS lead_id, l.name, l.tags AS tags_before, c.labels AS labels_before,
--   (
--     SELECT jsonb_agg(DISTINCT x ORDER BY x)
--     FROM (
--       SELECT trim(t) AS x FROM jsonb_array_elements_text(COALESCE(l.tags, '[]'::jsonb)) t
--       UNION
--       SELECT trim(t) AS x FROM jsonb_array_elements_text(COALESCE(c.labels, '[]'::jsonb)) t
--     ) s
--     WHERE x <> ''
--   ) AS tags_after
-- FROM leads l
-- JOIN conversations c ON c.id = l.conversation_id
-- WHERE l.deleted_at IS NULL
--   AND c.deleted_at IS NULL
--   AND (
--     jsonb_array_length(COALESCE(c.labels, '[]'::jsonb)) > 0
--     OR jsonb_array_length(COALESCE(l.tags, '[]'::jsonb)) > 0
--   );

WITH merged AS (
  SELECT
    l.id AS lead_id,
    c.id AS conversation_id,
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(x) ORDER BY x)
        FROM (
          SELECT DISTINCT trim(t) AS x
          FROM (
            SELECT jsonb_array_elements_text(COALESCE(l.tags, '[]'::jsonb)) AS t
            UNION ALL
            SELECT jsonb_array_elements_text(COALESCE(c.labels, '[]'::jsonb)) AS t
          ) raw
          WHERE trim(t) <> ''
        ) uniq
      ),
      '[]'::jsonb
    ) AS merged_tags
  FROM leads l
  INNER JOIN conversations c ON c.id = l.conversation_id
  WHERE l.deleted_at IS NULL
    AND c.deleted_at IS NULL
),
with_labels AS (
  SELECT
    lead_id,
    conversation_id,
    merged_tags,
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(x) ORDER BY x)
        FROM (
          SELECT trim(t) AS x
          FROM jsonb_array_elements_text(merged_tags) AS t
          WHERE lower(trim(t)) NOT IN ('inbox-lead', 'indiamart', 'imported')
            AND trim(t) <> ''
        ) user_tags
      ),
      '[]'::jsonb
    ) AS mirrored_labels
  FROM merged
)
UPDATE leads l
SET
  tags = w.merged_tags,
  updated_at = NOW()
FROM with_labels w
WHERE l.id = w.lead_id
  AND l.tags IS DISTINCT FROM w.merged_tags;

WITH merged AS (
  SELECT
    l.id AS lead_id,
    c.id AS conversation_id,
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(x) ORDER BY x)
        FROM (
          SELECT DISTINCT trim(t) AS x
          FROM (
            SELECT jsonb_array_elements_text(COALESCE(l.tags, '[]'::jsonb)) AS t
            UNION ALL
            SELECT jsonb_array_elements_text(COALESCE(c.labels, '[]'::jsonb)) AS t
          ) raw
          WHERE trim(t) <> ''
        ) uniq
      ),
      '[]'::jsonb
    ) AS merged_tags
  FROM leads l
  INNER JOIN conversations c ON c.id = l.conversation_id
  WHERE l.deleted_at IS NULL
    AND c.deleted_at IS NULL
),
with_labels AS (
  SELECT
    conversation_id,
    COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(x) ORDER BY x)
        FROM (
          SELECT trim(t) AS x
          FROM jsonb_array_elements_text(merged_tags) AS t
          WHERE lower(trim(t)) NOT IN ('inbox-lead', 'indiamart', 'imported')
            AND trim(t) <> ''
        ) user_tags
      ),
      '[]'::jsonb
    ) AS mirrored_labels
  FROM merged
)
UPDATE conversations c
SET
  labels = w.mirrored_labels,
  updated_at = NOW()
FROM with_labels w
WHERE c.id = w.conversation_id
  AND c.labels IS DISTINCT FROM w.mirrored_labels;

COMMIT;
