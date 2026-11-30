-- Adds a distinct notification type for the AI daily spend cap auto-cutoff (real Cloud Function
-- billing auto-cutoff item from the post-incident punch list, §10w). Additive-only enum value —
-- never removes or reorders existing values, safe alongside rows using the existing 4 values.
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'ai_spend_cap_exceeded';
