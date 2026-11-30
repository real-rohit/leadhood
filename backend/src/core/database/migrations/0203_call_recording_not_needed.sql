-- Calls that never connected (0 s talk time) can never have a recording:
-- mark them not_needed instead of leaving them "pending" forever.
-- Data only; undo: SET recording_status = 'pending' WHERE recording_status = 'not_needed'.
UPDATE "agent_phone_call_events"
SET "recording_status" = 'not_needed'
WHERE NOT "has_recording"
  AND "duration_seconds" = 0
  AND coalesce("recording_status", 'pending') = 'pending';
