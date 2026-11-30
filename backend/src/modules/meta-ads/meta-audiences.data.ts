import { sql } from 'drizzle-orm';
import { funnelCte } from '../leads/lead-funnel.service.js';
import { loadOrgInternalPhones } from '../leads/utils/org-internal-phones.loader.js';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';
import type {
  AudienceLeadFacts,
  AudienceSaleFacts,
} from './meta-audiences.rules.js';

/**
 * Reads what the audience rules need, for one organization. Every query filters by organization_id;
 * the sales ledger (row-level security) is read inside `withOrg`.
 *
 * - Lead stage kinds: won, lost; junk = a lost stage named like "not interested / junk / spam / fake /
 *   disqualified / wrong / invalid / duplicate", or the ad-lead quality flags spam / invalidPhone.
 * - Vendor = a vendor profile on the lead (not one a person removed), or a lost stage named "vendor / supplier".
 * - Opted out = `leads.optin_status = 'opted_out'` or the chat paused because the customer opted out.
 * - Blocked = the chat is blocked (`conversations.blocked_at`).
 * - Test = the ad-lead quality flags test / internalPhone.
 * - City and customer type = the normalised values (S4 `dq_lead_values`), else the lead's customer type.
 * - Qualified / visit = the lead funnel (`funnelCte`).
 */
export const JUNK_STAGE_RE =
  'not.?interest|junk|spam|fake|disqualif|wrong|invalid|duplicate';
export const VENDOR_STAGE_RE = 'vendor|supplier';

const d = (v: unknown): Date | null => {
  if (!v) return null;
  const x =
    v instanceof Date
      ? v
      : new Date(typeof v === 'string' || typeof v === 'number' ? v : NaN);
  return Number.isNaN(x.getTime()) ? null : x;
};

export async function loadAudienceLeads(
  db: any,
  organizationId: string,
): Promise<AudienceLeadFacts[]> {
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      ${funnelCte(organizationId)},
      lost_moves as (
        select a.lead_id, max(a.created_at) as at
        from lead_activities a
        where a.organization_id = ${organizationId} and a.type = 'stage_change'
        group by a.lead_id
      ),
      quality as (
        select q.lead_id, bool_or(q.flags->>'spam' = 'true' or q.flags->>'invalidPhone' = 'true') as junk,
          bool_or(q.flags->>'test' = 'true' or q.flags->>'internalPhone' = 'true') as test
        from (
          select a.lead_id, coalesce(a.quality_flags, '{}'::jsonb) || coalesce(a.metadata->'quality', '{}'::jsonb) as flags
          from meta_ad_attributions a where a.organization_id = ${organizationId} and a.lead_id is not null
        ) q group by q.lead_id
      )
      select l.id::text as lead_id, l.phone, l.email, l.name, l.created_at,
        coalesce(ci.label, nullif(trim(l.customer_data->>'city'), '')) as city,
        ci.country as city_country,
        coalesce(ct.label, seg.label) as customer_type,
        (l.optin_status = 'opted_out' or coalesce(c.ai_pause_reason, '') ilike '%opted out%') as opted_out,
        (c.blocked_at is not null) as blocked,
        (vp.id is not null or (stg.kind = 'lost' and stg.name ~* ${VENDOR_STAGE_RE})) as vendor,
        coalesce(q.test, false) as test,
        (stg.kind = 'won') as won,
        f.qualified_at, f.first_visit_at,
        case when stg.kind = 'lost' then coalesce(lm.at, l.updated_at) end as lost_at,
        ((stg.kind = 'lost' and stg.name ~* ${JUNK_STAGE_RE}) or coalesce(q.junk, false)) as junk,
        c.last_message_at
      from leads l
      left join lead_stages stg on stg.id = l.stage_id
      left join conversations c on c.id = l.conversation_id and c.organization_id = ${organizationId}
      left join funnel f on f.lead_id = l.id
      left join lost_moves lm on lm.lead_id = l.id
      left join quality q on q.lead_id = l.id
      left join vendor_profiles vp on vp.lead_id = l.id and vp.organization_id = ${organizationId} and vp.status <> 'removed'
      left join nurture_segments seg on seg.id = l.segment_id
      left join dq_lead_values dc on dc.lead_id = l.id and dc.kind = 'city' and dc.organization_id = ${organizationId}
      left join dq_value_items ci on ci.organization_id = ${organizationId} and ci.kind = 'city' and ci.key = dc.item_key
      left join dq_lead_values dt on dt.lead_id = l.id and dt.kind = 'customer_type' and dt.organization_id = ${organizationId}
      left join dq_value_items ct on ct.organization_id = ${organizationId} and ct.kind = 'customer_type' and ct.key = dt.item_key
      where l.organization_id = ${organizationId} and l.deleted_at is null
        and (l.phone is not null or l.email is not null)
    `),
  );
  return rows.map((r) => ({
    leadId: String(r.lead_id),
    phone: (r.phone as string) || null,
    email: (r.email as string) || null,
    name: (r.name as string) || null,
    city: (r.city as string) || null,
    cityCountry: (r.city_country as string) || null,
    customerType: (r.customer_type as string) || null,
    createdAt: d(r.created_at) ?? new Date(0),
    optedOut: r.opted_out === true,
    blocked: r.blocked === true,
    vendor: r.vendor === true,
    test: r.test === true,
    won: r.won === true,
    qualifiedAt: d(r.qualified_at),
    visitAt: d(r.first_visit_at),
    lostAt: d(r.lost_at),
    junk: r.junk === true,
    lastChatAt: d(r.last_message_at),
  }));
}

/** Non-cancelled sales of the ledger since `since` (S1), read under row-level security. */
export async function loadAudienceSales(
  db: any,
  organizationId: string,
  since: Date,
): Promise<AudienceSaleFacts[]> {
  const rows = await withOrg(db, organizationId, async (tx) =>
    rowsOf<Record<string, unknown>>(
      await tx.execute(sql`
        select s.id::text as sale_id, s.lead_id::text as lead_id, s.customer_phone as phone, s.sale_date,
          s.value, s.currency, s.value_standing, s.product_family
        from sales s
        where s.organization_id = ${organizationId} and s.status <> 'cancelled'
          and s.sale_date >= ${since.toISOString().slice(0, 10)}::date
      `),
    ),
  );
  return rows.map((r) => ({
    saleId: String(r.sale_id),
    leadId: (r.lead_id as string) || null,
    phone: (r.phone as string) || null,
    saleDate: d(r.sale_date) ?? new Date(0),
    value: r.value == null ? null : Number(r.value),
    currency: (typeof r.currency === 'string' && r.currency
      ? r.currency
      : 'INR'
    ).toUpperCase(),
    valueStanding:
      (r.value_standing as AudienceSaleFacts['valueStanding']) || 'missing',
    productFamily: (r.product_family as string) || null,
  }));
}

/** The currency most of the org's sales are in (INR when there are none). */
export function mainCurrency(sales: AudienceSaleFacts[]): string {
  const n = new Map<string, number>();
  for (const s of sales) n.set(s.currency, (n.get(s.currency) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'INR';
}

/** Team, WhatsApp and extra business numbers (never uploaded) and vendor numbers without a lead. */
export async function loadNeverUploadPhones(
  db: any,
  organizationId: string,
): Promise<{ staff: string[]; vendors: string[] }> {
  const staff = await loadOrgInternalPhones(db, organizationId);
  const vendors = rowsOf<{ phone: string | null }>(
    await db.execute(
      sql`select phone from vendor_profiles where organization_id = ${organizationId} and phone is not null and status <> 'removed'`,
    ),
  )
    .map((r) => r.phone)
    .filter((p): p is string => Boolean(p));
  return { staff, vendors };
}
