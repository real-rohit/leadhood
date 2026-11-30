-- One soft WhatsApp intro per listed / scraped contact, ever (owner decision 2026-11-10): the AI
-- send guard claims a row here before the intro template goes out. The primary key makes the
-- "once ever" check survive restarts and races. Plain ids, no FKs: a lead delete keeps the claim.
CREATE TABLE IF NOT EXISTS ai_send_guard_intros (
  organization_id uuid NOT NULL,
  phone_key varchar(20) NOT NULL,
  lead_id uuid,
  template_id uuid,
  actor_kind text NOT NULL,
  employee_id uuid,
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, phone_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_send_guard_intros_lead_idx ON ai_send_guard_intros (organization_id, lead_id);
