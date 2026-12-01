-- Backfill: outbound-first leads that stored the agent WhatsApp pushName as leads.name.
-- Source-based (first message sender_type = 'user'), NOT a name blocklist.
--
-- Order matters:
--   1) Clear agent-contaminated contact_name (never seen in a customer message)
--   2) Reset outbound-first lead names → 'WhatsApp Contact'
--   3) Promote customer-grounded contact_name onto the lead
--
-- Review the SELECT preview before running UPDATEs.

BEGIN;

-- Preview candidates
SELECT
  l.id,
  l.name AS current_name,
  ls.extracted_data->>'contact_name' AS contact_name,
  (
    SELECT m.sender_type
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
    ORDER BY m.created_at ASC
    LIMIT 1
  ) AS first_sender,
  (
    SELECT LEFT(m.content, 80)
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
    ORDER BY m.created_at ASC
    LIMIT 1
  ) AS first_content
FROM leads l
LEFT JOIN lead_states ls ON ls.lead_id = l.id
WHERE l.deleted_at IS NULL
  AND (
    SELECT m.sender_type
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
    ORDER BY m.created_at ASC
    LIMIT 1
  ) = 'user'
  AND COALESCE(TRIM(l.name), '') <> ''
  AND LOWER(TRIM(l.name)) NOT IN (
    'whatsapp contact',
    'new lead',
    'unknown',
    'unnamed',
    'unnamed customer',
    'no name'
  )
  AND l.name NOT LIKE 'Messenger User%'
  AND l.name NOT LIKE 'Instagram User%'
ORDER BY l.updated_at DESC
LIMIT 50;

-- 1) Clear contact_name that never appeared in a customer message
UPDATE lead_states ls
SET
  extracted_data =
    (COALESCE(ls.extracted_data, '{}'::jsonb)
      - 'contact_name'
      - 'contact_name_confidence'
      - 'customer_name'
      - 'customerName'),
  updated_at = NOW()
FROM leads l
WHERE ls.lead_id = l.id
  AND l.deleted_at IS NULL
  AND (
    SELECT m.sender_type
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
    ORDER BY m.created_at ASC
    LIMIT 1
  ) = 'user'
  AND NULLIF(TRIM(ls.extracted_data->>'contact_name'), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM messages cm
    WHERE cm.conversation_id = l.conversation_id
      AND cm.deleted_at IS NULL
      AND cm.sender_type = 'customer'
      AND cm.content ILIKE '%' || TRIM(ls.extracted_data->>'contact_name') || '%'
  );

-- 2) Reset outbound-first agent-pushName leads to placeholder
UPDATE leads l
SET
  name = 'WhatsApp Contact',
  updated_at = NOW()
WHERE l.deleted_at IS NULL
  AND (
    SELECT m.sender_type
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
    ORDER BY m.created_at ASC
    LIMIT 1
  ) = 'user'
  AND COALESCE(TRIM(l.name), '') <> ''
  AND LOWER(TRIM(l.name)) NOT IN (
    'whatsapp contact',
    'new lead',
    'unknown',
    'unnamed',
    'unnamed customer',
    'no name'
  )
  AND l.name NOT LIKE 'Messenger User%'
  AND l.name NOT LIKE 'Instagram User%';

-- 3) Promote trusted contact_name (seen in a customer message)
UPDATE leads l
SET
  name = TRIM(ls.extracted_data->>'contact_name'),
  updated_at = NOW()
FROM lead_states ls
WHERE ls.lead_id = l.id
  AND l.deleted_at IS NULL
  AND (
    SELECT m.sender_type
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
    ORDER BY m.created_at ASC
    LIMIT 1
  ) = 'user'
  AND NULLIF(TRIM(ls.extracted_data->>'contact_name'), '') IS NOT NULL
  AND LOWER(TRIM(COALESCE(l.name, ''))) IN (
    'whatsapp contact',
    'new lead',
    'unknown',
    'unnamed',
    'unnamed customer',
    'no name',
    ''
  )
  AND EXISTS (
    SELECT 1
    FROM messages cm
    WHERE cm.conversation_id = l.conversation_id
      AND cm.deleted_at IS NULL
      AND cm.sender_type = 'customer'
      AND cm.content ILIKE '%' || TRIM(ls.extracted_data->>'contact_name') || '%'
  );

COMMIT;
