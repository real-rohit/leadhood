-- Chat brain v3, package P4: one row per v3 turn. Shadow mode keeps the draft here beside the real
-- reply (never sent); live mode keeps the sent reply's decision trace. Additive only.
CREATE TABLE IF NOT EXISTS "brain_v3_turns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "lead_id" uuid,
  "turn_id" text,
  "mode" varchar(16) NOT NULL,
  "status" varchar(16) NOT NULL,
  "customer_message_id" uuid,
  "reply_message_id" uuid,
  "real_message_id" uuid,
  "draft" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "trace" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "version_id" text,
  "model" varchar(64),
  "cost_usd" numeric(12, 6),
  "latency_ms" integer,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_v3_turns_org_created_idx" ON "brain_v3_turns" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_v3_turns_org_conv_created_idx" ON "brain_v3_turns" ("organization_id", "conversation_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_v3_turns_turn_idx" ON "brain_v3_turns" ("turn_id");
