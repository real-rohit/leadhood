ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "report_note" varchar(500);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "report_status" varchar(16);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "resolved_by" uuid;--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "resolution_note" varchar(500);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_phone_call_events" ADD CONSTRAINT "agent_phone_call_events_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "match_method" varchar(48);--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "match_ambiguous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "match_candidates" integer;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_report_status_idx" ON "agent_phone_call_events" USING btree ("organization_id","report_status","reported_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_ambiguous_idx" ON "agent_phone_call_events" USING btree ("organization_id","match_ambiguous","called_at");--> statement-breakpoint
-- Rows reported before this migration had no status; treat them as open work.
UPDATE "agent_phone_call_events"
SET "report_status" = 'open'
WHERE "agent_reason" IS NOT NULL AND "report_status" IS NULL;
