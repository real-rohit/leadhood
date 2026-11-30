-- Duplicate detection for call recordings that arrive without a device
-- fingerprint or keep changing OEM filename: match on the audio bytes instead.
CREATE INDEX IF NOT EXISTS "lead_activities_call_content_hash_idx"
  ON "lead_activities" ("organization_id", "performed_by_id", (("metadata"->>'contentHash')))
  WHERE "type" = 'call';
