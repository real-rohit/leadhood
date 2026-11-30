-- Visits now come only from the org's visit form (settings.adRoiVisitFormId, Ad ROI picker):
-- slips of that form linked to a lead by phone. This moves Stone Expert's old visits there.
-- No-op on any database without the All Visitor Form (fff3e6fe…).
--   1. All Visitor Form: phone question "Link to lead" on, and it becomes the Ad ROI visit form.
--   2. Its existing slips are linked to the lead with that number (open deal first).
--   3. Old visits become slips of it: every "Mark visit done" entry, and leads that reached a
--      "counts as a visit" stage (only when they have no visit entry). Leads that already have
--      a slip of the form are skipped. Backfilled slips carry payload.crm_backfill.
-- Undo the backfilled slips:
--   DELETE FROM lead_activities WHERE type = 'form_submitted' AND metadata->>'crmBackfill' = '0164';
--   DELETE FROM ops_form_submissions WHERE payload ? 'crm_backfill';
UPDATE ops_forms
SET fields = (
      SELECT jsonb_agg(
        CASE WHEN e->>'key' = 'customer_phone_number' THEN e || '{"linkToLead": true}'::jsonb ELSE e END
        ORDER BY ord)
      FROM jsonb_array_elements(fields) WITH ORDINALITY AS t(e, ord)
    ),
    updated_at = now()
WHERE id = 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6'
  AND deleted_at IS NULL
  AND NOT fields @> '[{"linkToLead": true}]'::jsonb;
--> statement-breakpoint
UPDATE organizations o
SET settings = COALESCE(o.settings, '{}'::jsonb)
      || jsonb_build_object('adRoiVisitFormId', 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6')
WHERE o.id = 'e062021f-560c-4bf0-84c8-b45d1fb07cba'
  AND COALESCE(o.settings->>'adRoiVisitFormId', '') = ''
  AND EXISTS (
    SELECT 1 FROM ops_forms f
    WHERE f.id = 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6' AND f.deleted_at IS NULL
  );
--> statement-breakpoint
-- 2. Link the form's existing slips (same match as the app: last 10 digits, open deal first).
WITH lead_phones AS (
  SELECT l.id, l.is_open, l.updated_at,
         right(regexp_replace(COALESCE(l.phone, ''), '[^0-9]', '', 'g'), 10) AS p
  FROM leads l
  WHERE l.organization_id = 'e062021f-560c-4bf0-84c8-b45d1fb07cba' AND l.deleted_at IS NULL
  UNION ALL
  SELECT l.id, l.is_open, l.updated_at,
         right(regexp_replace(COALESCE(c.customer_phone, ''), '[^0-9]', '', 'g'), 10)
  FROM leads l
  JOIN conversations c ON c.id = l.conversation_id
  WHERE l.organization_id = 'e062021f-560c-4bf0-84c8-b45d1fb07cba' AND l.deleted_at IS NULL
),
slips AS (
  SELECT s.id,
         right(regexp_replace(COALESCE(s.payload->>'customer_phone_number', ''), '[^0-9]', '', 'g'), 10) AS p
  FROM ops_form_submissions s
  JOIN ops_forms f ON f.id = s.form_id AND f.deleted_at IS NULL
  WHERE s.form_id = 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6'
    AND s.deleted_at IS NULL
    AND s.lead_id IS NULL
),
pick AS (
  SELECT DISTINCT ON (sl.id) sl.id AS slip_id, lp.id AS lead_id
  FROM slips sl
  JOIN lead_phones lp ON lp.p = sl.p
  WHERE length(sl.p) >= 8
  ORDER BY sl.id, lp.is_open DESC, lp.updated_at DESC
),
linked AS (
  UPDATE ops_form_submissions s
  SET lead_id = pick.lead_id, lead_linked_at = now()
  FROM pick
  WHERE s.id = pick.slip_id
  RETURNING s.id, s.lead_id, s.organization_id, s.submitted_by, s.created_at
)
INSERT INTO lead_activities (organization_id, lead_id, type, description, performed_by_id, metadata, created_at)
SELECT organization_id, lead_id, 'form_submitted', 'Filled "All Visitor Form"', submitted_by,
       jsonb_build_object(
         'formId', 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6',
         'formName', 'All Visitor Form',
         'submissionId', id),
       created_at
FROM linked;
--> statement-breakpoint
-- 3. Old visits → slips of the visit form.
WITH form AS (
  SELECT id, organization_id, fields FROM ops_forms
  WHERE id = 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6' AND deleted_at IS NULL
),
visit_stages AS (
  SELECT st.id, lower(trim(st.name)) AS lname
  FROM lead_stages st JOIN form ON st.organization_id = form.organization_id
  WHERE st.counts_as_visit
),
stage_moves AS (
  SELECT a.lead_id, min(a.created_at) AS at
  FROM lead_activities a
  JOIN form ON a.organization_id = form.organization_id
  JOIN visit_stages vs ON vs.id::text = COALESCE(a.metadata->>'toStageId', a.metadata->>'stageId')
     OR vs.lname = lower(trim(trailing '.' from trim(substring(a.description
          from '^(?:Stage updated to|Moved to|Lead stage automatically changed to) (.+)$'))))
  WHERE a.type = 'stage_change'
  GROUP BY a.lead_id
),
visit_done AS (
  SELECT a.id::text AS ref, a.lead_id,
         COALESCE((a.metadata->>'visitedAt')::timestamptz, a.created_at) AS at,
         NULLIF(trim(a.metadata->>'notes'), '') AS notes,
         a.performed_by_id AS by_user,
         'visit_done' AS source
  FROM lead_activities a JOIN form ON a.organization_id = form.organization_id
  WHERE a.type = 'visit_done'
),
stage_visits AS (
  -- Same rule as the old funnel: a visit stage counts once, only without "Mark visit done" entries.
  SELECT l.id::text AS ref, l.id AS lead_id,
         COALESCE(m.at, l.created_at) AS at,
         NULL::text AS notes, NULL::uuid AS by_user,
         'visit_stage' AS source
  FROM leads l
  JOIN form ON l.organization_id = form.organization_id
  LEFT JOIN stage_moves m ON m.lead_id = l.id
  WHERE l.deleted_at IS NULL
    AND (m.lead_id IS NOT NULL OR l.stage_id IN (SELECT id FROM visit_stages))
    AND NOT EXISTS (SELECT 1 FROM visit_done v WHERE v.lead_id = l.id)
),
old_visits AS (
  SELECT v.* FROM (SELECT * FROM visit_done UNION ALL SELECT * FROM stage_visits) v
  JOIN leads l ON l.id = v.lead_id AND l.deleted_at IS NULL
  WHERE NOT EXISTS (
    SELECT 1 FROM ops_form_submissions s
    WHERE s.form_id = 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6'
      AND s.lead_id = v.lead_id
      AND s.deleted_at IS NULL
  )
),
created AS (
  INSERT INTO ops_form_submissions
    (organization_id, form_id, form_snapshot, payload, submitted_by, created_at, updated_at, lead_id, lead_linked_at)
  SELECT form.organization_id, form.id, form.fields,
         jsonb_build_object(
           'visiting_date', to_char(v.at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'),
           'customer_name', COALESCE(NULLIF(trim(l.name), ''), 'Customer'),
           'customer_phone_number', COALESCE(NULLIF(l.phone, ''), c.customer_phone, ''),
           'remark_kaun_sa_material_dekha',
             COALESCE(v.notes, CASE WHEN v.source = 'visit_done'
               THEN 'CRM se backfill (Mark visit done)'
               ELSE 'CRM se backfill (Visit Call Done stage)' END),
           'crm_backfill', v.source || ':' || v.ref
         ),
         v.by_user, v.at, now(), v.lead_id, now()
  FROM old_visits v
  CROSS JOIN form
  JOIN leads l ON l.id = v.lead_id
  LEFT JOIN conversations c ON c.id = l.conversation_id
  RETURNING id, organization_id, lead_id, submitted_by, created_at
)
INSERT INTO lead_activities (organization_id, lead_id, type, description, performed_by_id, metadata, created_at)
SELECT organization_id, lead_id, 'form_submitted', 'Filled "All Visitor Form" (from old visit)', submitted_by,
       jsonb_build_object(
         'formId', 'fff3e6fe-72b8-4fc7-ae07-cbe46ebca5c6',
         'formName', 'All Visitor Form',
         'submissionId', id,
         'crmBackfill', '0164'),
       created_at
FROM created;
