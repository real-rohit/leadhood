ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "last_human_message_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "conversations" AS c
SET "last_human_message_at" = s.last_at
FROM (
  SELECT
    m.conversation_id,
    MAX(m.created_at) AS last_at
  FROM "messages" m
  WHERE m.deleted_at IS NULL
    AND COALESCE(m.is_internal, false) = false
    AND (
      m.sender_type = 'customer'
      OR (
        m.sender_type = 'user'
        AND COALESCE(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent')
        AND COALESCE(m.metadata->>'isFollowup', 'false') NOT IN ('true', 't', '1')
        AND COALESCE(m.metadata->>'isEscalationHolding', 'false') NOT IN ('true', 't', '1')
      )
    )
  GROUP BY m.conversation_id
) AS s
WHERE c.id = s.conversation_id
  AND c.last_human_message_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_org_human_msg_idx"
  ON "conversations" USING btree ("organization_id", "last_human_message_at" DESC NULLS LAST)
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_playground_org_conv_idx"
  ON "messages" ("organization_id", "conversation_id")
  WHERE COALESCE(metadata->>'providerInstanceId', '') LIKE 'playground_instance_%';
