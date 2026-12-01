-- Live dashboards and widgets (docs/dashboards/bridge-sdk.md): every committed write on the records a
-- dashboard follows sends one small NOTIFY on channel "vq_record_changed", whoever wrote it (app,
-- MCP, inbound WhatsApp / Instagram / email, task engine, follow-up runs, AI employees, lead pulls,
-- broadcasts). The API LISTENs, debounces (~250 ms) and sends socket "record:changed".
-- Payload: e = entity, op = i|u|d|x (x = soft delete), id, org, a = assignee / author,
-- l = lead id, c = conversation id, f = form id, s = status. No names, phones or text.
CREATE OR REPLACE FUNCTION "vq_notify_record"(
  e text, op text, rid uuid, org uuid, a uuid, l uuid, c uuid, f uuid, s text
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF org IS NULL THEN RETURN; END IF;
  PERFORM pg_notify('vq_record_changed', json_build_object(
    'e', e, 'op', op, 'id', rid, 'org', org, 'a', a, 'l', l, 'c', c, 'f', f, 's', s
  )::text);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_op"(tg_op text, was_deleted boolean, now_deleted boolean)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN tg_op = 'INSERT' THEN 'i'
    WHEN tg_op = 'DELETE' THEN 'd'
    WHEN now_deleted AND NOT was_deleted THEN 'x'
    ELSE 'u' END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_leads"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r leads%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('lead',
    vq_rc_op(TG_OP, TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL, r.deleted_at IS NOT NULL),
    r.id, r.organization_id, r.assigned_user_id, r.id, r.conversation_id, NULL, NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_lead_notes"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r lead_notes%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('note', vq_rc_op(TG_OP, false, false),
    r.id, r.organization_id, r.created_by_id, r.lead_id, NULL, NULL, NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_conversations"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r conversations%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('conversation', vq_rc_op(TG_OP, false, false),
    r.id, r.organization_id, r.assigned_user_id, r.active_lead_id, r.id, NULL, r.status::text);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- New messages only (delivery ticks update messages all day; dashboards do not follow them).
CREATE OR REPLACE FUNCTION "vq_rc_messages"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM vq_notify_record('message', 'i',
    NEW.id, NEW.organization_id, NULL, NULL, NEW.conversation_id, NULL, NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_tasks"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r tasks%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('task', vq_rc_op(TG_OP, false, false),
    r.id, r.organization_id, r.assigned_to_id, r.lead_id, r.conversation_id, NULL, r.status::text);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_lead_followups"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r lead_followups%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('followup', vq_rc_op(TG_OP, false, false),
    r.id, r.organization_id, r.assigned_to_id, r.lead_id, r.conversation_id, NULL, NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_ops_form_submissions"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r ops_form_submissions%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('ops_entry',
    vq_rc_op(TG_OP, TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL, r.deleted_at IS NOT NULL),
    r.id, r.organization_id, r.submitted_by, NULL, NULL, r.form_id, NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_customers"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r customers%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('customer',
    vq_rc_op(TG_OP, TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL, r.deleted_at IS NOT NULL),
    r.id, r.organization_id, NULL, NULL, NULL, NULL, NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_proforma_invoices"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r proforma_invoices%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM vq_notify_record('proforma', vq_rc_op(TG_OP, false, false),
    r.id, r.organization_id, NULL, r.lead_id, NULL, NULL, r.status);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "vq_rc_broadcasts"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r broadcasts%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  -- Sending a broadcast bumps its counters per message; only a status change or create/delete counts.
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NULL; END IF;
  PERFORM vq_notify_record('broadcast', vq_rc_op(TG_OP, false, false),
    r.id, r.organization_id, NULL, NULL, NULL, NULL, r.status);
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_leads" ON "leads";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_leads" AFTER INSERT OR UPDATE OR DELETE ON "leads" FOR EACH ROW EXECUTE FUNCTION vq_rc_leads();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_lead_notes" ON "lead_notes";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_lead_notes" AFTER INSERT OR UPDATE OR DELETE ON "lead_notes" FOR EACH ROW EXECUTE FUNCTION vq_rc_lead_notes();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_conversations" ON "conversations";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_conversations" AFTER INSERT OR UPDATE OR DELETE ON "conversations" FOR EACH ROW EXECUTE FUNCTION vq_rc_conversations();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_messages" ON "messages";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_messages" AFTER INSERT ON "messages" FOR EACH ROW EXECUTE FUNCTION vq_rc_messages();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_tasks" ON "tasks";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_tasks" AFTER INSERT OR UPDATE OR DELETE ON "tasks" FOR EACH ROW EXECUTE FUNCTION vq_rc_tasks();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_lead_followups" ON "lead_followups";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_lead_followups" AFTER INSERT OR UPDATE OR DELETE ON "lead_followups" FOR EACH ROW EXECUTE FUNCTION vq_rc_lead_followups();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_ops_form_submissions" ON "ops_form_submissions";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_ops_form_submissions" AFTER INSERT OR UPDATE OR DELETE ON "ops_form_submissions" FOR EACH ROW EXECUTE FUNCTION vq_rc_ops_form_submissions();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_customers" ON "customers";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_customers" AFTER INSERT OR UPDATE OR DELETE ON "customers" FOR EACH ROW EXECUTE FUNCTION vq_rc_customers();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_proforma_invoices" ON "proforma_invoices";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_proforma_invoices" AFTER INSERT OR UPDATE OR DELETE ON "proforma_invoices" FOR EACH ROW EXECUTE FUNCTION vq_rc_proforma_invoices();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vq_rc_broadcasts" ON "broadcasts";
--> statement-breakpoint
CREATE TRIGGER "vq_rc_broadcasts" AFTER INSERT OR UPDATE OR DELETE ON "broadcasts" FOR EACH ROW EXECUTE FUNCTION vq_rc_broadcasts();
