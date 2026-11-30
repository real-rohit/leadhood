-- Owner override: let one agent past the phone health gate.
ALTER TABLE "organization_memberships" ADD COLUMN IF NOT EXISTS "skip_device_health_gate" boolean NOT NULL DEFAULT false;
