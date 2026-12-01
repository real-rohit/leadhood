CREATE TABLE IF NOT EXISTS "agent_phone_call_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"phone" varchar(32),
	"direction" varchar(16) DEFAULT 'unknown' NOT NULL,
	"is_crm" boolean DEFAULT false NOT NULL,
	"lead_id" uuid,
	"conversation_id" uuid,
	"called_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_seconds" integer,
	"file_name" varchar(512),
	"source_fingerprint" varchar(256) NOT NULL,
	"has_recording" boolean DEFAULT false NOT NULL,
	"activity_id" uuid,
	"note_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_phone_call_events" ADD CONSTRAINT "agent_phone_call_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_phone_call_events" ADD CONSTRAINT "agent_phone_call_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_phone_call_events" ADD CONSTRAINT "agent_phone_call_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_phone_call_events" ADD CONSTRAINT "agent_phone_call_events_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_phone_call_events_org_user_fp_uidx" ON "agent_phone_call_events" USING btree ("organization_id","user_id","source_fingerprint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_called_at_idx" ON "agent_phone_call_events" USING btree ("organization_id","called_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_user_called_at_idx" ON "agent_phone_call_events" USING btree ("organization_id","user_id","called_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_is_crm_idx" ON "agent_phone_call_events" USING btree ("organization_id","is_crm");
