-- One non-deleted lead per conversation (DoubleTick multi-webhook race guard).
CREATE UNIQUE INDEX IF NOT EXISTS "leads_one_active_per_conversation_uidx"
  ON "leads" ("conversation_id")
  WHERE "deleted_at" IS NULL AND "conversation_id" IS NOT NULL;
