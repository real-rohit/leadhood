-- Package M2: read-only dry run of the Meta audience rules for one org, COUNTS ONLY (no names, no phones).
-- Run:  psql ... -v org="'<org uuid>'" -f dry-run-counts.sql   (read-only session; one query, prints one JSON).
-- Mirrors meta-audiences.rules.ts / meta-audiences.data.ts with the defaults (buyers 730 days, qualified /
-- visits 365 days, lost 90 days, chatted 30 days). Where prod has no table yet it uses a proxy:
--   * no `sales` ledger (S1 not deployed): a buyer = a lead in a Won stage or with a customer_purchases row;
--     value = customer_purchases.value > 0 (else leads.value > 0 on a won lead);
--   * no S4 normalised city: leads.customer_data->>'city'; country from the phone's calling code (91 = IN);
--   * qualified = current stage counts_as_qualified, a stage_change into such a stage, a visit, or a buyer.
set default_transaction_read_only = on;

with st as (select id, kind, name, counts_as_qualified from lead_stages where organization_id = :org),
qmoves as (
  select a.lead_id, min(a.created_at) as at from lead_activities a
  join st on st.id::text = coalesce(a.metadata->>'toStageId', a.metadata->>'stageId') and st.counts_as_qualified
  where a.organization_id = :org and a.type = 'stage_change' group by a.lead_id
),
lastmove as (select lead_id, max(created_at) as at from lead_activities where organization_id = :org and type = 'stage_change' group by lead_id),
visits as (
  select s.lead_id, min(s.created_at) as at from ops_form_submissions s
  where s.organization_id = :org and s.lead_id is not null and s.deleted_at is null
    and s.form_id::text = (select settings->>'adRoiVisitFormId' from organizations where id = :org)
  group by s.lead_id
),
purch as (select lead_id, max(closed_at) as at, sum(coalesce(value, 0)) as value from customer_purchases where organization_id = :org and lead_id is not null group by lead_id),
q as (
  select lead_id, bool_or(f->>'spam' = 'true' or f->>'invalidPhone' = 'true') as junk, bool_or(f->>'test' = 'true' or f->>'internalPhone' = 'true') as test
  from (select lead_id, coalesce(quality_flags, '{}'::jsonb) || coalesce(metadata->'quality', '{}'::jsonb) as f from meta_ad_attributions where organization_id = :org and lead_id is not null) x
  group by lead_id
),
internal as (
  select right(regexp_replace(phone_number, '\D', '', 'g'), 10) as k from whatsapp_instances where organization_id = :org and phone_number is not null
  union select right(regexp_replace(u.profile->>'whatsappNumber', '\D', '', 'g'), 10) from users u join organization_memberships m on m.user_id = u.id
    where m.organization_id = :org and u.profile->>'whatsappNumber' is not null
  union select right(regexp_replace(x->>'phone', '\D', '', 'g'), 10) from organizations o, jsonb_array_elements(coalesce(o.settings->'internalPhoneNumbers', '[]'::jsonb)) x where o.id = :org
),
vend as (select right(regexp_replace(phone, '\D', '', 'g'), 10) as k from vendor_profiles where organization_id = :org and phone is not null and status <> 'removed'),
m2_lead_rows as (
select
  l.id, l.created_at,
  case
    when length(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g')) between 10 and 13 then 'ph:' || right(regexp_replace(l.phone, '\D', '', 'g'), 10)
    when lower(trim(l.email)) ~ '^[^\s@]+@[^\s@]+\.[a-z]{2,}$' then 'em:' || lower(trim(l.email))
  end as pkey,
  (lower(trim(l.email)) ~ '^[^\s@]+@[^\s@]+\.[a-z]{2,}$') as has_email,
  (nullif(trim(l.customer_data->>'city'), '') is not null) as has_city,
  case when regexp_replace(coalesce(l.phone, ''), '\D', '', 'g') ~ '^(91)?[6-9][0-9]{9}$' and l.phone !~ '^\+(?!91)' then 'IN'
       when l.phone ~ '^\+971' then 'AE' when l.phone ~ '^\+1' then 'US/CA' when l.phone ~ '^\+44' then 'GB'
       when l.phone ~ '^\+' then 'other' end as country,
  (l.optin_status = 'opted_out' or coalesce(c.ai_pause_reason, '') ilike '%opted out%') as opted_out,
  (c.blocked_at is not null) as blocked,
  (vp.id is not null or (st.kind = 'lost' and st.name ~* 'vendor|supplier') or right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 10) in (select k from vend)) as vendor,
  (right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 10) in (select k from internal where k <> '')) as staff,
  coalesce(q.test, false) as test,
  (st.kind = 'won' or p.lead_id is not null) as buyer,
  coalesce(nullif(p.value, 0), case when st.kind = 'won' and l.value > 0 then l.value end, 0) as value,
  least(qm.at, v.at, case when st.counts_as_qualified then l.created_at end, case when st.kind = 'won' or p.lead_id is not null then coalesce(p.at, l.created_at) end) as qualified_at,
  v.at as visit_at,
  case when st.kind = 'lost' then coalesce(lm.at, l.updated_at) end as lost_at,
  ((st.kind = 'lost' and st.name ~* 'not.?interest|junk|spam|fake|disqualif|wrong|invalid|duplicate') or coalesce(q.junk, false)) as junk,
  c.last_message_at
from leads l
left join st on st.id = l.stage_id
left join conversations c on c.id = l.conversation_id
left join qmoves qm on qm.lead_id = l.id
left join lastmove lm on lm.lead_id = l.id
left join visits v on v.lead_id = l.id
left join purch p on p.lead_id = l.id
left join q on q.lead_id = l.id
left join vendor_profiles vp on vp.lead_id = l.id and vp.status <> 'removed'
where l.organization_id = :org and l.deleted_at is null
),
m2_person as (
select pkey,
  coalesce(bool_or(has_email), false) as has_email, coalesce(bool_or(has_city), false) as has_city,
  (array_agg(country order by created_at desc) filter (where country is not null))[1] as country,
  coalesce(bool_or(opted_out), false) as opted_out, coalesce(bool_or(blocked), false) as blocked, coalesce(bool_or(vendor), false) as vendor, coalesce(bool_or(staff), false) as staff, coalesce(bool_or(test), false) as test,
  coalesce(bool_or(buyer), false) as buyer, sum(value) as value, min(qualified_at) as qualified_at, min(visit_at) as visit_at,
  (array_agg(lost_at order by created_at desc))[1] as lost_at, coalesce(bool_or(junk), false) as junk, max(last_message_at) as last_chat
from m2_lead_rows where pkey is not null group by pkey
),
ok as (select * from m2_person where not (opted_out or blocked or vendor or staff or test)),
qual as (select * from ok where not junk and (buyer or qualified_at > now() - interval '365 days'))
select jsonb_pretty(jsonb_build_object(
  'leads', (select count(*) from m2_lead_rows),
  'leadsWithoutPhoneOrEmail', (select count(*) from m2_lead_rows where pkey is null),
  'people', (select count(*) from m2_person),
  'keptOut', (select coalesce(jsonb_object_agg(reason, n), '{}'::jsonb) from (
      select case when opted_out then 'opted_out' when blocked then 'blocked' when vendor then 'vendor' when staff then 'staff' when test then 'test' end as reason, count(*) as n
      from m2_person where opted_out or blocked or vendor or staff or test group by 1) k),
  'junkLeftOutOfSeeds', (select count(*) from ok where junk),
  'seeds', jsonb_build_object(
      'buyers', (select count(*) from ok where buyer and not junk),
      'buyers_value', (select count(*) from ok where buyer and not junk and value > 0),
      'qualified', (select count(*) from qual),
      'visitors', (select count(*) from ok where not junk and visit_at > now() - interval '365 days')),
  'exclusion', (select jsonb_build_object(
      'customers', count(*) filter (where buyer),
      'lost90d', count(*) filter (where lost_at > now() - interval '90 days'),
      'junk', count(*) filter (where junk),
      'chatted30d', count(*) filter (where last_chat > now() - interval '30 days'),
      'total', count(*) filter (where buyer or lost_at > now() - interval '90 days' or junk or last_chat > now() - interval '30 days')) from ok),
  'qualifiedIdentifiers', (select jsonb_build_object('people', count(*), 'email', count(*) filter (where has_email), 'city', count(*) filter (where has_city), 'country', count(*) filter (where country is not null)) from qual),
  'qualifiedCountries', (select coalesce(jsonb_object_agg(c, n), '{}'::jsonb) from (select coalesce(country, 'unknown') as c, count(*) as n from qual group by 1 order by 2 desc limit 8) x),
  'buyersCountries', (select coalesce(jsonb_object_agg(c, n), '{}'::jsonb) from (select coalesce(country, 'unknown') as c, count(*) as n from ok where buyer and not junk group by 1 order by 2 desc limit 8) x),
  'buyerValue', (select jsonb_build_object('people', count(*), 'distinctValues', count(distinct value)) from ok where buyer and not junk and value > 0)
));
