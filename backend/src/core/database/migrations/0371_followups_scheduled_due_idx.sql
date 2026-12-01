-- 0371: Partial index for "scheduled follow-ups that are due". The overdue-recovery scan
-- (cold-lead scanner) walked followups_due_at_idx over ~50k completed / cancelled rows to find the
-- few scheduled ones and hit the 30s statement timeout on prod (2026-11-11). Additive only.
CREATE INDEX IF NOT EXISTS "followups_scheduled_due_idx" ON "lead_followups" USING btree ("due_at") WHERE "status" = 'scheduled';
