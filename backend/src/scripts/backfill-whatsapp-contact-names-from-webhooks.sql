-- Backfill: hydrate "WhatsApp Contact" placeholder leads that already have a
-- customer reply, using the latest inbound WhatsApp pushName from webhook logs.
--
-- Safe to re-run: only updates rows still named 'WhatsApp Contact'.
-- Preview first, then run the UPDATE.

BEGIN;

-- Preview
SELECT
  l.id,
  l.phone,
  l.name AS current_name,
  w.push_name AS inbound_push_name,
  w.seen_at
FROM leads l
JOIN conversations c ON c.id = l.conversation_id
JOIN LATERAL (
  SELECT
    trim(wh.payload#>>'{data,pushName}') AS push_name,
    wh.created_at AS seen_at
  FROM whatsapp_webhook_logs wh
  WHERE wh.event_type = 'messages.upsert'
    AND (wh.payload#>>'{data,key,fromMe}') = 'false'
    AND coalesce(trim(wh.payload#>>'{data,pushName}'), '') <> ''
    AND right(
      regexp_replace(
        coalesce(wh.payload#>>'{data,key,remoteJid}', ''),
        '[^0-9]',
        '',
        'g'
      ),
      10
    ) = right(regexp_replace(coalesce(c.customer_phone, l.phone, ''), '[^0-9]', '', 'g'), 10)
  ORDER BY wh.created_at DESC
  LIMIT 1
) w ON true
WHERE l.deleted_at IS NULL
  AND LOWER(TRIM(l.name)) = 'whatsapp contact'
  AND EXISTS (
    SELECT 1
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
      AND m.sender_type = 'customer'
  )
  AND LOWER(TRIM(w.push_name)) NOT IN (
    'whatsapp contact',
    'new lead',
    'unknown',
    'você',
    'voce',
    'you'
  )
  AND TRIM(w.push_name) NOT IN ('.', '..', '...')
ORDER BY w.seen_at DESC;

-- Apply
UPDATE leads l
SET
  name = w.push_name,
  updated_at = NOW()
FROM conversations c,
LATERAL (
  SELECT
    trim(wh.payload#>>'{data,pushName}') AS push_name
  FROM whatsapp_webhook_logs wh
  WHERE wh.event_type = 'messages.upsert'
    AND (wh.payload#>>'{data,key,fromMe}') = 'false'
    AND coalesce(trim(wh.payload#>>'{data,pushName}'), '') <> ''
    AND right(
      regexp_replace(
        coalesce(wh.payload#>>'{data,key,remoteJid}', ''),
        '[^0-9]',
        '',
        'g'
      ),
      10
    ) = right(regexp_replace(coalesce(c.customer_phone, l.phone, ''), '[^0-9]', '', 'g'), 10)
  ORDER BY wh.created_at DESC
  LIMIT 1
) w
WHERE c.id = l.conversation_id
  AND l.deleted_at IS NULL
  AND LOWER(TRIM(l.name)) = 'whatsapp contact'
  AND EXISTS (
    SELECT 1
    FROM messages m
    WHERE m.conversation_id = l.conversation_id
      AND m.deleted_at IS NULL
      AND m.sender_type = 'customer'
  )
  AND LOWER(TRIM(w.push_name)) NOT IN (
    'whatsapp contact',
    'new lead',
    'unknown',
    'você',
    'voce',
    'you'
  )
  AND TRIM(w.push_name) NOT IN ('.', '..', '...');

COMMIT;
