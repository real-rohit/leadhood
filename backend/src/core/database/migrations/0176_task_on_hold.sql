-- Task Engine Hold & Release (docs/task-engine-capacity-queue-plan.md Q7): a parked block's task.
-- Only adds an enum value; nothing uses it in this migration (allowed inside the boot transaction).
ALTER TYPE "task_status" ADD VALUE IF NOT EXISTS 'on_hold';
