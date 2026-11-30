set default_transaction_read_only=on;
set statement_timeout='550s';
-- One row per Stone eXpert chat (last ~400 days, at least 31 days old). Only hashed ids, times, the
-- customer type label and yes / no features: no names, phones or message text leave the server.
with org as (select 'e062021f-560c-4bf0-84c8-b45d1fb07cba'::uuid id),
c as (
  select cv.id, (select min(m.created_at) from messages m where m.conversation_id=cv.id and m.organization_id=(select id from org) and m.sender_type in ('user','ai') and not m.is_internal and m.deleted_at is null) t0
  from conversations cv where cv.organization_id=(select id from org) and cv.created_at > now()-interval '400 days' and cv.deleted_at is null
),
f as (
  select c.id, c.t0,
    (select bool_or(x.media) from (select coalesce(m.metadata->>'mediaType','') in ('image','video') media from messages m where m.conversation_id=c.id and m.organization_id=(select id from org) and m.sender_type in ('user','ai') and not m.is_internal and m.deleted_at is null order by m.created_at limit 2) x) media2,
    (select bool_or(x.p) from (select m.content ~* '(₹|rs\.? ?[0-9]|inr ?[0-9]|[0-9]+ ?(/|per) ?(sq|sft|sqft)|rate[^a-z]{0,6}[0-9])' p from messages m where m.conversation_id=c.id and m.organization_id=(select id from org) and m.sender_type in ('user','ai') and not m.is_internal and m.deleted_at is null order by m.created_at limit 2) x) price2,
    l.id lead_id, coalesce(ns.label,'') seg
  from c left join lateral (select id, segment_id from leads where conversation_id=c.id and organization_id=(select id from org) and deleted_at is null order by created_at limit 1) l on true
  left join nurture_segments ns on ns.id=l.segment_id
  where c.t0 is not null and c.t0 < now()-interval '31 days'
)
select md5(f.id::text), extract(epoch from f.t0)::bigint, replace(f.seg,',',' '),
  coalesce(f.media2, false), coalesce(f.price2,false),
  exists(select 1 from messages m where m.conversation_id=f.id and m.organization_id=(select id from org) and m.sender_type='customer' and not m.is_internal and m.created_at > f.t0 and m.created_at <= f.t0+interval '48 hours'),
  exists(select 1 from messages m where m.conversation_id=f.id and m.organization_id=(select id from org) and m.sender_type='customer' and m.metadata->>'mediaType' in ('image','video') and m.created_at > f.t0 and m.created_at <= f.t0+interval '48 hours'),
  exists(select 1 from lead_activities la join lead_stages s on s.id::text=la.metadata->>'toStageId' where la.lead_id=f.lead_id and la.organization_id=(select id from org) and la.type='stage_change' and s.name ~* '(plann|schedul|booked)' and la.created_at > f.t0 and la.created_at <= f.t0+interval '48 hours'),
  (select extract(epoch from min(la.created_at))::bigint from lead_activities la join lead_stages s on s.id::text=la.metadata->>'toStageId' where la.lead_id=f.lead_id and la.organization_id=(select id from org) and la.type='stage_change' and s.name ~* 'visit' and la.created_at > f.t0 and la.created_at <= f.t0+interval '30 days'),
  (select extract(epoch from min(la.created_at))::bigint from lead_activities la join lead_stages s on s.id::text=la.metadata->>'toStageId' where la.lead_id=f.lead_id and la.organization_id=(select id from org) and la.type='stage_change' and s.kind='won' and la.created_at > f.t0 and la.created_at <= f.t0+interval '30 days'),
  (select extract(epoch from min(p.sent_at))::bigint from proforma_invoices p where p.lead_id=f.lead_id and p.organization_id=(select id from org) and p.deleted_at is null and p.sent_at > f.t0 and p.sent_at <= f.t0+interval '30 days'),
  (select extract(epoch from min(la.created_at))::bigint from lead_activities la join lead_stages s on s.id::text=la.metadata->>'toStageId' where la.lead_id=f.lead_id and la.organization_id=(select id from org) and la.type='stage_change' and s.kind='lost' and la.created_at > f.t0 and la.created_at <= f.t0+interval '30 days')
from f where f.lead_id is not null;
