-- Per-user switch: upload phone call logs + recordings to the CRM.
-- NULL = role default (owner off, others on); agents are always on.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "call_sync_enabled" boolean;
