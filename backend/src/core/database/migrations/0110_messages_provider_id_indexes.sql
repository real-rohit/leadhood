CREATE INDEX IF NOT EXISTS "messages_org_provider_message_id_idx"
  ON "messages" ("organization_id", ((metadata->>'providerMessageId')))
  WHERE "deleted_at" IS NULL AND coalesce(metadata->>'providerMessageId','') <> '';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_org_meta_message_id_idx"
  ON "messages" ("organization_id", ((metadata->>'messageId')))
  WHERE "deleted_at" IS NULL AND coalesce(metadata->>'messageId','') <> '';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_provider_message_ids_gin_idx"
  ON "messages" USING GIN ((metadata->'providerMessageIds'))
  WHERE "deleted_at" IS NULL;
