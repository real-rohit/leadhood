-- R4 budget state machine (2026-11): warning steps, pace projection, per-service caps and spend
-- spikes notify owners / admins as 'ai_budget_alert' (the hard-cap pause keeps 'ai_spend_cap_exceeded').
-- Additive-only enum value; safe on prod and on a local DB that already has it.
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'ai_budget_alert';
