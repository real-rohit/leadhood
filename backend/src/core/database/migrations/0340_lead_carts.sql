-- Meta 360 WS6: orders from chat. The products a customer picked in the WhatsApp catalog are kept
-- as a cart on the lead until the team turns it into a proforma invoice. Additive.
CREATE TABLE IF NOT EXISTS "lead_carts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "conversation_id" uuid,
  "source" varchar(24) DEFAULT 'whatsapp_order' NOT NULL,
  "status" varchar(24) DEFAULT 'open' NOT NULL,
  "provider_message_id" varchar(255),
  "catalog_id" varchar(64),
  "items" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "note" text,
  "currency" varchar(8),
  "total" numeric(16, 2) DEFAULT '0' NOT NULL,
  "proforma_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "lead_carts_lead_idx" ON "lead_carts" ("organization_id", "lead_id", "created_at");
CREATE INDEX IF NOT EXISTS "lead_carts_status_idx" ON "lead_carts" ("organization_id", "status", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "lead_carts_order_message_idx" ON "lead_carts" ("organization_id", "provider_message_id");
