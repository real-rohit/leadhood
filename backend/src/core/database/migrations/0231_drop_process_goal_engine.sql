-- The process/goal engine was retired on 2026-09-28 (§10bc): stage AI instructions replaced it and
-- its editor was removed. Drop its tables and the lead_states / business_action_logs columns that
-- pointed at it. A dump of the dropped data was taken on the VPS before this shipped.
ALTER TABLE business_action_logs DROP COLUMN IF EXISTS process_id;--> statement-breakpoint
ALTER TABLE business_action_logs DROP COLUMN IF EXISTS goal_id;--> statement-breakpoint
DROP INDEX IF EXISTS lead_states_process_idx;--> statement-breakpoint
ALTER TABLE lead_states DROP COLUMN IF EXISTS active_process_id;--> statement-breakpoint
ALTER TABLE lead_states DROP COLUMN IF EXISTS active_goals;--> statement-breakpoint
ALTER TABLE lead_states DROP COLUMN IF EXISTS completed_goals;--> statement-breakpoint
ALTER TABLE lead_states DROP COLUMN IF EXISTS failed_goals;--> statement-breakpoint
ALTER TABLE lead_states DROP COLUMN IF EXISTS goal_retries;--> statement-breakpoint
DROP TABLE IF EXISTS process_compilation_snapshots;--> statement-breakpoint
DROP TABLE IF EXISTS process_compilation_messages;--> statement-breakpoint
DROP TABLE IF EXISTS process_compilation_sessions;--> statement-breakpoint
DROP TABLE IF EXISTS process_template_triggers;--> statement-breakpoint
DROP TABLE IF EXISTS goal_definitions;--> statement-breakpoint
DROP TABLE IF EXISTS process_definitions;
