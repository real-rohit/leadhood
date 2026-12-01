-- Call-recording reconcile: phone reports whether it found a recording for each call-log row. Additive.
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "recording_status" varchar(16);
UPDATE "agent_phone_call_events" SET "recording_status" = 'found' WHERE "has_recording" = true AND "recording_status" IS NULL;
