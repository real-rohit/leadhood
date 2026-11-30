-- Process Diagnostics retired: clear stuck pending_review queue.
-- Stuck leads escalate via pauseAi / Escalations only.
UPDATE "leads"
SET "review_status" = 'resolved',
    "updated_at" = now()
WHERE "review_status" = 'pending_review';
