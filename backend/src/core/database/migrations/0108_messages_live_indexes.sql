CREATE INDEX IF NOT EXISTS "messages_live_org_created_idx"
  ON "messages" ("organization_id", "created_at")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_live_org_conv_created_idx"
  ON "messages" ("organization_id", "conversation_id", "created_at")
  WHERE "deleted_at" IS NULL;
