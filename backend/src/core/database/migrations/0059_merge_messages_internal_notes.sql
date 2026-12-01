-- Show Messenger/IG ↔ WhatsApp merge notices as internal notes (agents only),
-- not as normal chat bubbles that look customer-facing.
UPDATE "messages"
SET "is_internal" = true,
    "updated_at" = now()
WHERE "is_internal" = false
  AND "sender_type" = 'system'
  AND (
    "metadata"->>'source' IN (
      'merge_social_wa_duplicates_script',
      'social_whatsapp_merge'
    )
    OR "content" ILIKE 'Merged % conversation into this WhatsApp thread%'
    OR "content" ILIKE 'Linked this % chat to WhatsApp number%'
  );
