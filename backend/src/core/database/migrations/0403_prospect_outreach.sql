-- AI prospect research R4: a personal first line per contact, and replies that became leads.
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "opener" text;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "replied_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "lead_id" uuid REFERENCES "leads"("id") ON DELETE set null;
