-- R7 (0260): rule replay baseline (same cases scored with the current rules), the proposal's own
-- per-case net effect, the calibration gate and a heartbeat for stale-run detection. Additive only.
ALTER TABLE "ai_rule_replays" ADD COLUMN IF NOT EXISTS "baseline_fail_fixed" integer NOT NULL DEFAULT 0;
ALTER TABLE "ai_rule_replays" ADD COLUMN IF NOT EXISTS "baseline_guard_regressed" integer NOT NULL DEFAULT 0;
ALTER TABLE "ai_rule_replays" ADD COLUMN IF NOT EXISTS "net_fail_fixed" integer;
ALTER TABLE "ai_rule_replays" ADD COLUMN IF NOT EXISTS "net_guard_regressed" integer;
ALTER TABLE "ai_rule_replays" ADD COLUMN IF NOT EXISTS "calibrated" boolean;
ALTER TABLE "ai_rule_replays" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone NOT NULL DEFAULT now();
