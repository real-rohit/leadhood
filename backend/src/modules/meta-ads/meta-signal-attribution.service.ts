import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { withOrg, rowsOf } from '../sales/sales-db.util.js';
import {
  pickPersonLink,
  SHARED_PHONE_MAX_LEADS,
  type PersonClick,
  type PersonLinkRule,
} from './meta-signals.util.js';

/** Attribution rows Meta can match by an id (same test as MetaCapiService.loadRows). */
export const SENDABLE_ATTRIBUTION_SQL = sql`(
  (a.source = 'lead_ads' and a.meta_lead_id ~ '^[0-9]{15,17}$')
  or coalesce(a.raw_payload->>'ctwa_clid', '') <> ''
  or (a.source = 'referral' and coalesce(a.metadata->'messaging'->>'userId', '') <> '')
  or (a.source = 'website' and coalesce(a.metadata->'web'->>'fbc', a.metadata->'web'->>'fbp', '') <> ''))`;

/** A click-to-WhatsApp referral that came without a click id (only the ad id). */
export const CLICKLESS_CTWA_SQL = sql`(
  a.source = 'referral' and coalesce(a.raw_payload->>'ctwa_clid', '') = ''
  and coalesce(a.metadata->'messaging'->>'userId', '') = ''
  and coalesce(a.ad_id, a.raw_payload->>'source_id', '') <> '')`;

const MAX_TARGETS = 5000;

/**
 * Package M0: which ad click each lead's outcomes are reported with (table meta_signal_attribution).
 *
 * - linked: a lead without its own ad click whose person clicked an ad on another lead (merged lead,
 *   earlier deal, same customer, same phone). Rule and age limit: meta-signals.util pickPersonLink.
 * - click_unknown: an ad chat that came without a click id (counted in reports; sendable only by the
 *   hashed-phone path when the owner turns it on).
 * - recoverClickIds: a referral saved without its click id gets it from the provider's raw webhook
 *   log when another payload of the same person and ad carried it.
 *
 * Every query filters by org and runs inside withOrg (row-level security of migration 0471).
 */
@Injectable()
export class MetaSignalAttributionService {
  private readonly logger = new Logger(MetaSignalAttributionService.name);

  constructor(private readonly db: DatabaseService) {}

  /**
   * Rebuilds the links of leads touched in the last `days` days. personAttribution off: linked rows
   * are removed (nothing reports with another lead's click). Returns counts.
   */
  async refresh(
    organizationId: string,
    opts: {
      personAttribution: boolean;
      personAttributionDays: number;
      days?: number;
    },
  ): Promise<{ linked: number; unlinked: number; clickUnknown: number }> {
    const days = Math.max(1, Math.min(365, opts.days ?? 30));
    return withOrg(this.db.db as any, organizationId, async (tx) => {
      const clickUnknown = await this.markClickUnknown(
        tx,
        organizationId,
        days,
      );
      if (!opts.personAttribution) {
        const removed = rowsOf(
          await tx.execute(sql`delete from meta_signal_attribution
            where organization_id = ${organizationId} and kind = 'linked' returning id`),
        );
        return { linked: 0, unlinked: removed.length, clickUnknown };
      }
      const targets = rowsOf<{ id: string; created_at: string }>(
        await tx.execute(sql`
          select l.id, l.created_at from leads l
          where l.organization_id = ${organizationId} and l.deleted_at is null
            and greatest(l.created_at, l.updated_at) > now() - make_interval(days => ${days})
            and not exists (select 1 from meta_ad_attributions a
              where a.organization_id = l.organization_id and a.lead_id = l.id and ${SENDABLE_ATTRIBUTION_SQL})
          order by l.updated_at desc
          limit ${MAX_TARGETS}`),
      );
      if (!targets.length) return { linked: 0, unlinked: 0, clickUnknown };
      const ids = targets.map((t) => t.id);
      const clicks = await this.personClicks(tx, organizationId, ids);
      const byTarget = new Map<string, PersonClick[]>();
      for (const c of clicks) {
        const list = byTarget.get(c.target) || [];
        list.push(c);
        byTarget.set(c.target, list);
      }
      let linked = 0;
      let unlinked = 0;
      const now = new Date();
      for (const t of targets) {
        const link = pickPersonLink(
          { leadId: t.id, createdAt: new Date(t.created_at) },
          byTarget.get(t.id) || [],
          now,
          opts.personAttributionDays,
        );
        if (link) {
          await tx.execute(sql`
            insert into meta_signal_attribution
              (organization_id, lead_id, kind, rule, origin_lead_id, origin_attribution_id, click_at, ad_id, updated_at)
            values (${organizationId}, ${t.id}, 'linked', ${link.rule}, ${link.originLeadId},
              ${link.originAttributionId}, ${link.clickAt.toISOString()}::timestamptz, ${link.adId}, now())
            on conflict (organization_id, lead_id) do update set
              kind = 'linked', rule = excluded.rule, origin_lead_id = excluded.origin_lead_id,
              origin_attribution_id = excluded.origin_attribution_id, click_at = excluded.click_at,
              ad_id = excluded.ad_id, reason = null, updated_at = now()
            where meta_signal_attribution.kind <> 'click_unknown'`);
          linked += 1;
        } else {
          const gone = rowsOf(
            await tx.execute(sql`delete from meta_signal_attribution
              where organization_id = ${organizationId} and lead_id = ${t.id} and kind = 'linked' returning id`),
          );
          unlinked += gone.length;
        }
      }
      return { linked, unlinked, clickUnknown };
    });
  }

  /**
   * Ad clicks of the same person for each target lead. Same phone needs 10+ digits, a number on at
   * most SHARED_PHONE_MAX_LEADS leads, and never one flagged as the org's own or a test lead.
   */
  private async personClicks(
    tx: any,
    organizationId: string,
    targetIds: string[],
  ): Promise<Array<PersonClick & { target: string }>> {
    const rows = rowsOf<Record<string, any>>(
      await tx.execute(sql`
        with recursive t as (
          select l.id, l.customer_id, l.previous_lead_id,
            right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) as ph
          from leads l where l.organization_id = ${organizationId} and l.id in ${targetIds}
        ),
        chain as (
          select t.id as target, t.previous_lead_id as lead_id, 1 as depth from t where t.previous_lead_id is not null
          union all
          select c.target, l.previous_lead_id, c.depth + 1
          from chain c join leads l on l.id = c.lead_id
          where l.previous_lead_id is not null and c.depth < 10 and l.organization_id = ${organizationId}
        ),
        clicks as (
          select a.id as attribution_id, a.lead_id, a.created_time, a.ad_id,
            (coalesce(a.quality_flags->>'internalPhone', '') = 'true' or coalesce(a.quality_flags->>'test', '') = 'true') as internal,
            l.customer_id, l.deleted_at, a.metadata as att_meta,
            right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) as ph
          from meta_ad_attributions a join leads l on l.id = a.lead_id
          where a.organization_id = ${organizationId} and a.lead_id is not null and a.created_time is not null
            and (${SENDABLE_ATTRIBUTION_SQL} or ${CLICKLESS_CTWA_SQL})
        ),
        shared as (
          select right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) as ph, count(*) as n
          from leads where organization_id = ${organizationId} and deleted_at is null
          group by 1
        )
        select t.id as target, c.attribution_id, c.lead_id, c.created_time, c.ad_id, c.internal, 'merged' as rule
          from t join clicks c on c.att_meta->>'mergedIntoLeadId' = t.id::text
        union all
        select ch.target, c.attribution_id, c.lead_id, c.created_time, c.ad_id, c.internal, 'previous_deal'
          from chain ch join clicks c on c.lead_id = ch.lead_id
        union all
        select t.id, c.attribution_id, c.lead_id, c.created_time, c.ad_id, c.internal, 'same_customer'
          from t join clicks c on t.customer_id is not null and c.customer_id = t.customer_id and c.deleted_at is null
        union all
        select t.id, c.attribution_id, c.lead_id, c.created_time, c.ad_id, c.internal, 'same_phone'
          from t join clicks c on length(t.ph) = 10 and c.ph = t.ph and c.deleted_at is null
          join shared s on s.ph = t.ph and s.n <= ${SHARED_PHONE_MAX_LEADS}`),
    );
    return rows.map((r) => ({
      target: String(r.target),
      attributionId: String(r.attribution_id),
      leadId: String(r.lead_id),
      clickAt: new Date(r.created_time),
      rule: r.rule as PersonLinkRule,
      adId: r.ad_id ? String(r.ad_id) : null,
      internal: r.internal === true,
    }));
  }

  /** Ad chats without a click id (and no other usable click on the lead) → kind click_unknown. */
  private async markClickUnknown(
    tx: any,
    organizationId: string,
    days: number,
  ): Promise<number> {
    const rows = rowsOf(
      await tx.execute(sql`
        insert into meta_signal_attribution
          (organization_id, lead_id, kind, origin_attribution_id, click_at, ad_id, reason, updated_at)
        select distinct on (a.lead_id) ${organizationId}::uuid, a.lead_id, 'click_unknown', a.id, a.created_time,
          coalesce(a.ad_id, a.raw_payload->>'source_id'), 'no_click_id', now()
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.lead_id is not null and a.created_time is not null
          and a.created_time > now() - make_interval(days => ${days})
          and ${CLICKLESS_CTWA_SQL}
          and not exists (select 1 from meta_ad_attributions o
            where o.organization_id = a.organization_id and o.lead_id = a.lead_id
              and ${sql.raw(SENDABLE_ATTRIBUTION_SQL_O)})
        order by a.lead_id, a.created_time desc
        on conflict (organization_id, lead_id) do update set
          kind = 'click_unknown', origin_attribution_id = excluded.origin_attribution_id,
          click_at = excluded.click_at, ad_id = excluded.ad_id, reason = excluded.reason, updated_at = now()
        returning id`),
    );
    // A lead that has since got a usable click (recovered id, a later ad) is no longer unknown.
    await tx.execute(sql`
      delete from meta_signal_attribution s
      where s.organization_id = ${organizationId} and s.kind = 'click_unknown'
        and exists (select 1 from meta_ad_attributions o
          where o.organization_id = s.organization_id and o.lead_id = s.lead_id
            and ${sql.raw(SENDABLE_ATTRIBUTION_SQL_O)})`);
    return rows.length;
  }

  /**
   * Fills the click id of referrals saved without one, from the provider's raw webhook log
   * (whatsapp_webhook_logs) when another payload of the same phone and the same ad carried it within
   * 3 days. Read-only on the log; writes only the attribution row (metadata.clickIdRecovered).
   */
  async recoverClickIds(
    organizationId: string,
    days = 8,
  ): Promise<{ checked: number; recovered: number }> {
    const window = Math.max(1, Math.min(90, days));
    return withOrg(this.db.db as any, organizationId, async (tx) => {
      const found = rowsOf<{ id: string; clid: string }>(
        await tx.execute(sql`
          with t as (
            select a.id, coalesce(a.ad_id, a.raw_payload->>'source_id') as ad_id, a.created_time,
              right(regexp_replace(coalesce(l.phone, a.phone, ''), '\\D', '', 'g'), 10) as ph
            from meta_ad_attributions a join leads l on l.id = a.lead_id
            where a.organization_id = ${organizationId} and a.created_time > now() - make_interval(days => ${window})
              and ${CLICKLESS_CTWA_SQL}
          ),
          w as (
            select w.created_at,
              coalesce(w.payload->'referral', w.payload->'referralObject',
                w.payload #> '{entry,0,changes,0,value,messages,0,referral}') as ref,
              right(regexp_replace(coalesce(w.payload->>'from', w.payload->>'customerPhone',
                w.payload #>> '{entry,0,changes,0,value,messages,0,from}', ''), '\\D', '', 'g'), 10) as ph
            from whatsapp_webhook_logs w
            where w.provider_instance_id in (select provider_instance_id from whatsapp_instances where organization_id = ${organizationId})
              and w.created_at > now() - make_interval(days => ${window + 3})
              and w.payload::text like '%ctwa_clid%'
          )
          select distinct on (t.id) t.id, w.ref->>'ctwa_clid' as clid
          from t join w on w.ph = t.ph and length(t.ph) = 10
            and coalesce(w.ref->>'ctwa_clid', '') <> ''
            and coalesce(w.ref->>'source_id', '') = coalesce(t.ad_id, '')
            and abs(extract(epoch from (w.created_at - t.created_time))) < 3 * 86400
          order by t.id, abs(extract(epoch from (w.created_at - t.created_time)))`),
      );
      for (const f of found) {
        await tx.execute(sql`
          update meta_ad_attributions set
            raw_payload = coalesce(raw_payload, '{}'::jsonb) || jsonb_build_object('ctwa_clid', ${f.clid}::text),
            metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('clickIdRecovered',
              jsonb_build_object('from', 'webhook_log', 'at', now()))
          where id = ${f.id} and organization_id = ${organizationId}
            and coalesce(raw_payload->>'ctwa_clid', '') = ''`);
      }
      if (found.length)
        this.logger.log(
          `Meta click ids recovered for org ${organizationId}: ${found.length}`,
        );
      return { checked: found.length, recovered: found.length };
    });
  }

  /** The lead's row (own = no row): kind, rule, origin lead, click time, ad id. */
  async forLead(organizationId: string, leadId: string) {
    return withOrg(this.db.db as any, organizationId, async (tx) => {
      const [row] = rowsOf<Record<string, any>>(
        await tx.execute(sql`select kind, rule, origin_lead_id, origin_attribution_id, click_at, ad_id, reason
          from meta_signal_attribution where organization_id = ${organizationId} and lead_id = ${leadId}`),
      );
      return row || null;
    });
  }
}

/** SENDABLE_ATTRIBUTION_SQL written for the alias `o` (used inside not exists). */
const SENDABLE_ATTRIBUTION_SQL_O = `(
  (o.source = 'lead_ads' and o.meta_lead_id ~ '^[0-9]{15,17}$')
  or coalesce(o.raw_payload->>'ctwa_clid', '') <> ''
  or (o.source = 'referral' and coalesce(o.metadata->'messaging'->>'userId', '') <> '')
  or (o.source = 'website' and coalesce(o.metadata->'web'->>'fbc', o.metadata->'web'->>'fbp', '') <> ''))`;
