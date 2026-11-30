-- Sales ledger (S1) backfill DRY RUN. Read-only: counts what the existing records would become as
-- sales for one org. Writes nothing (the session is read-only) and prints counts only: no customer
-- names, no phone numbers. Run with backfill-dry-run.sh.
-- psql variables: :org (org id), :dispatch, :wa_sales, :orders (form ids proposed as "records a sale").
set default_transaction_read_only = on;
\pset footer off

\echo '== 1. Proformas (accepted or money received, not cancelled / revised)'
select count(*) as would_be_sales,
  count(*) filter (where p.lead_id is not null) as linked,
  count(*) filter (where p.grand_total > 0) as with_value,
  count(*) filter (where p.grand_total > 0 and p.received_total >= p.grand_total) as fully_paid,
  coalesce(round(sum(p.grand_total)), 0) as total_value
from proforma_invoices p
where p.organization_id = :'org' and p.kind = 'proforma'
  and p.status not in ('cancelled', 'revised')
  and (p.status = 'accepted' or p.received_total > 0);

\echo '== 2. Trade deals (AGREED onwards, not LOST)'
select count(*) as would_be_sales,
  count(*) filter (where t.customer_lead_id is not null) as linked,
  count(*) filter (where t.total_value > 0) as with_value,
  coalesce(round(sum(t.total_value)), 0) as total_value
from trade_deals t
where t.organization_id = :'org'
  and t.stage in ('AGREED','VENDOR_RECONFIRMED','PI_SENT','ADVANCE_PAID','PO_SENT','QC_PENDING','QC_APPROVED','DISPATCHED','DELIVERED','CLOSED');

\echo '== 3. Purchase rows (customer_purchases, one per won lead) as "import" sales'
select count(*) as would_be_sales,
  count(*) filter (where cp.lead_id is not null) as linked,
  count(*) filter (where cp.value > 0) as with_value,
  coalesce(round(sum(cp.value)), 0) as total_value
from customer_purchases cp where cp.organization_id = :'org';

\echo '== 4. Form entries of the proposed sale forms'
with _ld as (
  select l.id, l.is_open, l.updated_at, st.kind as stage_kind,
    right(regexp_replace(coalesce(l.phone, c.customer_phone, ''), '[^0-9]', '', 'g'), 10) as p10
  from leads l
  left join conversations c on c.id = l.conversation_id
  left join lead_stages st on st.id = l.stage_id
  where l.organization_id = :'org' and l.deleted_at is null
), e as (
  select s.id, s.form_id, s.lead_id, s.payload, s.created_at,
    case s.form_id
      when :'dispatch' then s.payload->>'client_contact_number'
      when :'wa_sales' then s.payload->>'client_contact_number'
      when :'orders' then s.payload->>'customer_phone'
    end as phone_raw,
    case s.form_id
      when :'orders' then nullif(regexp_replace(coalesce(s.payload->>'pi_amount', ''), '[^0-9.]', '', 'g'), '')::numeric
    end as amount,
    case s.form_id
      when :'dispatch' then nullif(regexp_replace(coalesce(s.payload->>'square_feet_at_dispatch', ''), '[^0-9.]', '', 'g'), '')
      when :'wa_sales' then nullif(regexp_replace(coalesce(s.payload->>'square_feet_at_dispatch', s.payload->>'square_feet_reported', ''), '[^0-9.]', '', 'g'), '')
      when :'orders' then nullif(regexp_replace(coalesce(s.payload->>'quantity', ''), '[^0-9.]', '', 'g'), '')
    end as qty
  from ops_form_submissions s
  where s.organization_id = :'org' and s.deleted_at is null and s.form_id in (:'dispatch', :'wa_sales', :'orders')
), m as (
  select e.*,
    right(regexp_replace(coalesce(e.phone_raw, ''), '[^0-9]', '', 'g'), 10) as p10,
    (select ld.id from _ld ld where length(right(regexp_replace(coalesce(e.phone_raw, ''), '[^0-9]', '', 'g'), 10)) = 10
       and ld.p10 = right(regexp_replace(coalesce(e.phone_raw, ''), '[^0-9]', '', 'g'), 10)
       order by ld.is_open desc, ld.updated_at desc limit 1) as phone_lead
  from e
)
select f.name as form,
  count(*) as would_be_sales,
  count(*) filter (where m.lead_id is not null) as linked_today,
  count(*) filter (where coalesce(m.lead_id, m.phone_lead) is not null) as linked_after_phone_match,
  count(*) filter (where coalesce(m.lead_id, m.phone_lead) is null and length(m.p10) = 10) as phone_but_no_lead,
  count(*) filter (where length(m.p10) <> 10) as no_usable_phone,
  count(*) filter (where m.amount > 0) as with_value,
  count(*) filter (where m.qty is not null) as with_quantity,
  count(*) filter (where (select ld.stage_kind from _ld ld where ld.id = coalesce(m.lead_id, m.phone_lead)) = 'won') as lead_already_won
from m join ops_forms f on f.id = m.form_id
group by f.name order by 2 desc;

\echo '== 5. Overlap: the same lead from more than one source (would count twice if all were imported)'
with src as (
  select 'proforma' as s, p.lead_id from proforma_invoices p
    where p.organization_id = :'org' and p.kind = 'proforma' and p.lead_id is not null
      and p.status not in ('cancelled','revised') and (p.status = 'accepted' or p.received_total > 0)
  union all select 'trade_deal', t.customer_lead_id from trade_deals t
    where t.organization_id = :'org' and t.customer_lead_id is not null
      and t.stage in ('AGREED','VENDOR_RECONFIRMED','PI_SENT','ADVANCE_PAID','PO_SENT','QC_PENDING','QC_APPROVED','DISPATCHED','DELIVERED','CLOSED')
  union all select 'purchase_row', cp.lead_id from customer_purchases cp where cp.organization_id = :'org'
  union all select 'form_entry', s.lead_id from ops_form_submissions s
    where s.organization_id = :'org' and s.deleted_at is null and s.lead_id is not null
      and s.form_id in (:'dispatch', :'wa_sales', :'orders')
), per_lead as (
  select lead_id, count(distinct s) as sources, bool_or(s = 'purchase_row') as has_purchase,
    bool_or(s = 'form_entry') as has_form, bool_or(s = 'proforma') as has_pi
  from src group by lead_id
)
select count(*) as leads_with_any_sale_record,
  count(*) filter (where sources > 1) as leads_in_two_or_more_sources,
  count(*) filter (where has_purchase and has_form) as purchase_row_and_form_entry,
  count(*) filter (where has_purchase and has_pi) as purchase_row_and_proforma
from per_lead;

\echo '== 6. Won leads with no sale record at all'
with _ld as (
  select l.id, l.is_open, l.updated_at, st.kind as stage_kind,
    right(regexp_replace(coalesce(l.phone, c.customer_phone, ''), '[^0-9]', '', 'g'), 10) as p10
  from leads l
  left join conversations c on c.id = l.conversation_id
  left join lead_stages st on st.id = l.stage_id
  where l.organization_id = :'org' and l.deleted_at is null
)
select count(*) as won_leads,
  count(*) filter (where not exists (select 1 from customer_purchases cp where cp.lead_id = ld.id)
    and not exists (select 1 from ops_form_submissions s where s.lead_id = ld.id and s.deleted_at is null and s.form_id in (:'dispatch', :'wa_sales', :'orders'))
    and not exists (select 1 from proforma_invoices p where p.lead_id = ld.id and p.kind = 'proforma' and (p.status = 'accepted' or p.received_total > 0))) as with_no_sale_record
from _ld ld where ld.stage_kind = 'won';
