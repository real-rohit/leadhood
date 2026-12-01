ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "source" varchar(16) DEFAULT 'recording' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "reason_code" varchar(64);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "file_fingerprint" varchar(256);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "agent_reason" varchar(64);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "corrected_lead_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "corrected_phone" varchar(32);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "reported_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_phone_call_events" ADD CONSTRAINT "agent_phone_call_events_corrected_lead_id_leads_id_fk" FOREIGN KEY ("corrected_lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_source_called_idx" ON "agent_phone_call_events" USING btree ("organization_id","source","called_at");