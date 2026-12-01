ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "merged_into_conversation_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_merged_into_idx"
  ON "conversations" ("merged_into_conversation_id")
  WHERE "merged_into_conversation_id" IS NOT NULL;
--> statement-breakpoint
-- Historical social→WA merges: deleted PSID row must keep a durable pointer
-- even after leads.ai_memory.social_sender_id was wiped.
UPDATE "conversations" AS social
SET
  "merged_into_conversation_id" = msg."conversation_id",
  "updated_at" = NOW()
FROM "messages" AS msg
WHERE msg."deleted_at" IS NULL
  AND COALESCE(msg."is_internal", false) = true
  AND msg."sender_type" = 'system'
  AND COALESCE(msg."metadata"->>'source', '') = 'social_whatsapp_merge'
  AND msg."metadata"->>'mergedFromConversationId' IS NOT NULL
  AND social."id" = (msg."metadata"->>'mergedFromConversationId')::uuid
  AND social."deleted_at" IS NOT NULL
  AND social."merged_into_conversation_id" IS NULL;
--> statement-breakpoint
-- Relink (no WA twin): park a deleted PSID alias that points at the surviving
-- phone-keyed conversation.
INSERT INTO "conversations" (
  "organization_id",
  "customer_phone",
  "status",
  "deleted_at",
  "merged_into_conversation_id",
  "created_at",
  "updated_at"
)
SELECT DISTINCT ON (
  msg."organization_id",
  msg."metadata"->>'previousCustomerPhone',
  msg."conversation_id"
)
  msg."organization_id",
  msg."metadata"->>'previousCustomerPhone',
  'closed',
  NOW(),
  msg."conversation_id",
  NOW(),
  NOW()
FROM "messages" AS msg
WHERE msg."deleted_at" IS NULL
  AND COALESCE(msg."is_internal", false) = true
  AND msg."sender_type" = 'system'
  AND COALESCE(msg."metadata"->>'source', '') = 'social_whatsapp_merge'
  AND msg."metadata"->>'mergedFromConversationId' IS NULL
  AND length(regexp_replace(COALESCE(msg."metadata"->>'previousCustomerPhone', ''), '[^0-9]', '', 'g')) BETWEEN 14 AND 20
  AND NOT EXISTS (
    SELECT 1
    FROM "conversations" AS c
    WHERE c."organization_id" = msg."organization_id"
      AND c."customer_phone" = msg."metadata"->>'previousCustomerPhone'
      AND c."merged_into_conversation_id" = msg."conversation_id"
  );
