import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type {
  CreativeProposalKind,
  CreativeProposalStatus,
  CreativeTags,
  MetaAdCreativeRow,
  MetaCreativeProposalRow,
} from '../../../core/database/schema/meta_creative_learning.js';
import { funnelCte } from '../../leads/lead-funnel.service.js';
import { productMediaToUrl } from '../../../infrastructure/storage/product-media-key.util.js';
import { rowsOf, withOrg } from '../../sales/sales-db.util.js';
import type {
  BusinessFacts,
  PriceFact,
  StockFact,
} from './claims-check.util.js';
import type { ProductRef, ReferralInput } from './creative-tags.util.js';

/** One lead of one ad with what it went on to do (from LeadFunnelService's funnel definitions). */
export interface AdLeadRow {
  adId: string;
  leadId: string;
  at: string | null;
  /** lead_ads | referral | website | person_link (M0: another lead of the same person, or a click-unknown chat). */
  via: string;
  qualified: boolean;
  visited: boolean;
  won: boolean;
  saleValue: number;
  leadSource: string | null;
  customerType: string | null;
  lostReason: string | null;
  junk: boolean;
  junkWhy: string | null;
  saleFamilies: string[];
}

export interface KnownAd {
  adId: string;
  adName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  leadForm: boolean;
  referral: ReferralInput | null;
  fromInsights: boolean;
  fromLeads: boolean;
}

export interface DraftAd {
  draftId: string;
  adId: string;
  name: string;
  objective: string;
  spec: Record<string, any>;
}

export interface SellingItem {
  productId: string | null;
  name: string;
  family: string | null;
  sales: number;
  value: number;
}

export interface SellableProduct {
  productId: string;
  name: string;
  family: string | null;
  price: number | null;
  unit: string | null;
  inStock: boolean | null;
  stockQty: number | null;
  imageUrl: string | null;
}

export interface WeeklyIn {
  adId: string;
  weekStart: string;
  spend: number;
  impressions: number;
  reach: number | null;
  frequency: number | null;
  clicks: number;
}

/** Lead quality flags that mean "not a real enquiry" (meta_ad_attributions.quality_flags). */
export const JUNK_FLAGS = [
  'invalidPhone',
  'test',
  'spam',
  'noContact',
] as const;
/** Lost reasons that mean the person was never a buyer. */
export const JUNK_LOST_REASONS = ['just_browsing'] as const;

const num = (v: unknown) =>
  v === null || v === undefined || v === '' ? 0 : Number(v);
const numOrNull = (v: unknown) =>
  v === null || v === undefined || v === '' ? null : Number(v);
const str = (v: unknown): string | null =>
  v === null || v === undefined || v === ''
    ? null
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint'
        ? v.toString()
        : JSON.stringify(v);

/**
 * Every read and write of creative learning. Each call runs in `withOrg` (sets app.current_org_id
 * for row-level security) and every query also filters by organization_id.
 */
@Injectable()
export class CreativeLearningRepository {
  constructor(private readonly db: DatabaseService) {}

  run<T>(organizationId: string, fn: (tx: any) => Promise<T>): Promise<T> {
    return withOrg(this.db.db as any, organizationId, fn);
  }

  // ── Settings ──
  async settingsRaw(organizationId: string): Promise<Record<string, unknown>> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<{ settings: Record<string, unknown> }>(
        await tx.execute(
          sql`select settings from meta_creative_settings where organization_id = ${organizationId}`,
        ),
      );
      return r[0]?.settings ?? {};
    });
  }

  async saveSettings(
    organizationId: string,
    settings: Record<string, unknown>,
    userId: string | null,
  ) {
    await this.run(organizationId, (tx) =>
      tx.execute(sql`insert into meta_creative_settings (organization_id, settings, updated_by, updated_at)
        values (${organizationId}, ${jsonb(settings)}, ${userId}, now())
        on conflict (organization_id) do update set settings = excluded.settings, updated_by = excluded.updated_by, updated_at = now()`),
    );
  }

  /** Orgs whose weekly job is on. */
  async weeklyOrgIds(): Promise<string[]> {
    // The settings table has row-level security: list orgs with a Meta connection (no RLS there),
    // then read each org's settings inside withOrg.
    const orgs = rowsOf<{ organization_id: string }>(
      await this.db.db.execute(
        sql`select organization_id from meta_ads_connections where enabled = true or ad_account_id is not null`,
      ),
    ).map((r) => r.organization_id);
    const on: string[] = [];
    for (const org of orgs) {
      const s = await this.settingsRaw(org).catch(() => ({}));
      if ((s as any).weeklyReport === true) on.push(org);
    }
    return on;
  }

  // ── Products ──
  async products(organizationId: string): Promise<ProductRef[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf<any>(
        await tx.execute(sql`
          select p.id, p.name, coalesce(nullif(tv.value #>> '{}', ''), c.name) as family
          from products p
          left join product_categories c on c.id = p.category_id
          left join product_truth_values tv on tv.product_id = p.id and tv.attr_key = 'family' and tv.organization_id = ${organizationId}
          where p.organization_id = ${organizationId} and p.deleted_at is null
          limit 5000`),
      ).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        family: str(r.family),
      })),
    );
  }

  // ── Ads the org knows ──
  async knownAds(organizationId: string, since: Date): Promise<KnownAd[]> {
    return this.run(organizationId, async (tx) => {
      const insights = rowsOf<any>(
        await tx.execute(sql`
          select object_id as ad_id, max(object_name) as ad_name, min(date)::text as first_day, max(date)::text as last_day
          from meta_ad_insights_daily
          where organization_id = ${organizationId} and level = 'ad' and date >= ${since.toISOString().slice(0, 10)}::date
          group by object_id`),
      );
      const leads = rowsOf<any>(
        await tx.execute(sql`
          select ad_id, max(ad_name) as ad_name, max(adset_id) as adset_id, max(adset_name) as adset_name,
            max(campaign_id) as campaign_id, max(campaign_name) as campaign_name,
            bool_or(source = 'lead_ads' or form_id is not null) as lead_form,
            min(created_time) as first_at, max(created_time) as last_at
          from meta_ad_attributions
          where organization_id = ${organizationId} and ad_id is not null and created_time >= ${since.toISOString()}::timestamptz
          group by ad_id`),
      );
      // The most common referral content per ad (a carousel shows several cards; the commonest wins).
      const refs = rowsOf<any>(
        await tx.execute(sql`
          select distinct on (ad_id) ad_id, payload
          from (
            select ad_id,
              jsonb_build_object(
                'headline', raw_payload->>'headline', 'body', raw_payload->>'body',
                'media_type', raw_payload->>'media_type', 'image_url', raw_payload->>'image_url',
                'video_url', raw_payload->>'video_url', 'thumbnail_url', raw_payload->>'thumbnail_url',
                'source_url', raw_payload->>'source_url') as payload,
              count(*) as n
            from meta_ad_attributions
            where organization_id = ${organizationId} and source = 'referral' and ad_id is not null
              and created_time >= ${since.toISOString()}::timestamptz
              and coalesce(raw_payload->>'headline', raw_payload->>'body') is not null
            group by 1, 2
          ) x
          order by ad_id, n desc`),
      );
      const refByAd = new Map(
        refs.map((r) => [
          String(r.ad_id),
          (typeof r.payload === 'string'
            ? JSON.parse(r.payload)
            : r.payload) as ReferralInput,
        ]),
      );
      const map = new Map<string, KnownAd>();
      const get = (adId: string): KnownAd => {
        const cur = map.get(adId) ?? {
          adId,
          adName: null,
          adsetId: null,
          adsetName: null,
          campaignId: null,
          campaignName: null,
          firstSeen: null,
          lastSeen: null,
          leadForm: false,
          referral: null,
          fromInsights: false,
          fromLeads: false,
        };
        map.set(adId, cur);
        return cur;
      };
      const minStr = (a: string | null, b: string | null) =>
        !a ? b : !b ? a : a < b ? a : b;
      const maxStr = (a: string | null, b: string | null) =>
        !a ? b : !b ? a : a > b ? a : b;
      for (const r of insights) {
        const a = get(String(r.ad_id));
        a.adName = a.adName ?? str(r.ad_name);
        a.fromInsights = true;
        a.firstSeen = minStr(a.firstSeen, str(r.first_day));
        a.lastSeen = maxStr(a.lastSeen, str(r.last_day));
      }
      for (const r of leads) {
        const a = get(String(r.ad_id));
        // Meta's ad name (insights) wins; the lead row's name can be a chat headline.
        a.adName = a.adName ?? str(r.ad_name);
        a.adsetId = str(r.adset_id);
        a.adsetName = str(r.adset_name);
        a.campaignId = str(r.campaign_id);
        a.campaignName = str(r.campaign_name);
        a.leadForm = r.lead_form === true;
        a.fromLeads = true;
        const f = r.first_at
          ? new Date(r.first_at).toISOString().slice(0, 10)
          : null;
        const l = r.last_at
          ? new Date(r.last_at).toISOString().slice(0, 10)
          : null;
        a.firstSeen = minStr(a.firstSeen, f);
        a.lastSeen = maxStr(a.lastSeen, l);
      }
      for (const [adId, ref] of refByAd) get(adId).referral = ref;
      return [...map.values()];
    });
  }

  /** Ads made in Leadhood's campaign builder (their source product, text and media are known). */
  async draftAds(organizationId: string): Promise<DraftAd[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf<any>(
        await tx.execute(sql`select id, name, objective, spec, meta_ad_id from meta_campaign_drafts
          where organization_id = ${organizationId} and meta_ad_id is not null`),
      ).map((r) => ({
        draftId: String(r.id),
        adId: String(r.meta_ad_id),
        name: String(r.name),
        objective: String(r.objective),
        spec: (r.spec ?? {}) as Record<string, any>,
      })),
    );
  }

  // ── Creatives ──
  async creatives(organizationId: string): Promise<MetaAdCreativeRow[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf<any>(
        await tx.execute(
          sql`select * from meta_ad_creatives where organization_id = ${organizationId} order by last_seen_at desc nulls last`,
        ),
      ).map(toCreative),
    );
  }

  async creative(
    organizationId: string,
    adId: string,
  ): Promise<MetaAdCreativeRow | null> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<any>(
        await tx.execute(
          sql`select * from meta_ad_creatives where organization_id = ${organizationId} and ad_id = ${adId}`,
        ),
      );
      return r[0] ? toCreative(r[0]) : null;
    });
  }

  async upsertCreative(
    organizationId: string,
    row: Omit<
      MetaAdCreativeRow,
      'id' | 'organizationId' | 'createdAt' | 'updatedAt'
    >,
  ) {
    await this.run(organizationId, (tx) =>
      tx.execute(sql`
        insert into meta_ad_creatives (organization_id, ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name,
          creative_id, status, headline, body, media_url, thumbnail_url, media_key, text_key, draft_id, tags, sources,
          first_seen_at, last_seen_at, tagged_at, updated_at)
        values (${organizationId}, ${row.adId}, ${row.adName}, ${row.adsetId}, ${row.adsetName}, ${row.campaignId}, ${row.campaignName},
          ${row.creativeId}, ${row.status}, ${row.headline}, ${row.body}, ${row.mediaUrl}, ${row.thumbnailUrl}, ${row.mediaKey}, ${row.textKey},
          ${row.draftId}, ${jsonb(row.tags)}, ${jsonb(row.sources)},
          ${row.firstSeenAt ? row.firstSeenAt.toISOString() : null}::timestamptz, ${row.lastSeenAt ? row.lastSeenAt.toISOString() : null}::timestamptz,
          ${row.taggedAt ? row.taggedAt.toISOString() : null}::timestamptz, now())
        on conflict (organization_id, ad_id) do update set
          ad_name = coalesce(excluded.ad_name, meta_ad_creatives.ad_name),
          adset_id = coalesce(excluded.adset_id, meta_ad_creatives.adset_id),
          adset_name = coalesce(excluded.adset_name, meta_ad_creatives.adset_name),
          campaign_id = coalesce(excluded.campaign_id, meta_ad_creatives.campaign_id),
          campaign_name = coalesce(excluded.campaign_name, meta_ad_creatives.campaign_name),
          creative_id = coalesce(excluded.creative_id, meta_ad_creatives.creative_id),
          status = coalesce(excluded.status, meta_ad_creatives.status),
          headline = coalesce(excluded.headline, meta_ad_creatives.headline),
          body = coalesce(excluded.body, meta_ad_creatives.body),
          media_url = coalesce(excluded.media_url, meta_ad_creatives.media_url),
          thumbnail_url = coalesce(excluded.thumbnail_url, meta_ad_creatives.thumbnail_url),
          media_key = coalesce(excluded.media_key, meta_ad_creatives.media_key),
          text_key = coalesce(excluded.text_key, meta_ad_creatives.text_key),
          draft_id = coalesce(excluded.draft_id, meta_ad_creatives.draft_id),
          tags = excluded.tags,
          sources = excluded.sources,
          first_seen_at = least(excluded.first_seen_at, meta_ad_creatives.first_seen_at),
          last_seen_at = greatest(excluded.last_seen_at, meta_ad_creatives.last_seen_at),
          tagged_at = excluded.tagged_at,
          updated_at = now()`),
    );
  }

  async saveTags(organizationId: string, adId: string, tags: CreativeTags) {
    await this.run(organizationId, (tx) =>
      tx.execute(sql`update meta_ad_creatives set tags = ${jsonb(tags)}, tagged_at = now(), updated_at = now()
        where organization_id = ${organizationId} and ad_id = ${adId}`),
    );
  }

  // ── Weekly numbers ──
  async upsertWeekly(
    organizationId: string,
    rows: WeeklyIn[],
    source: 'graph' | 'insights',
  ) {
    if (!rows.length) return 0;
    await this.run(organizationId, async (tx) => {
      for (const r of rows) {
        // A week read from Meta (with reach / frequency) is never replaced by one summed from daily rows.
        await tx.execute(sql`
          insert into meta_creative_weekly (organization_id, ad_id, week_start, spend, impressions, reach, frequency, clicks, source, updated_at)
          values (${organizationId}, ${r.adId}, ${r.weekStart}::date, ${r.spend}, ${r.impressions}, ${r.reach}, ${r.frequency}, ${r.clicks}, ${source}, now())
          on conflict (organization_id, ad_id, week_start) do update set
            spend = excluded.spend, impressions = excluded.impressions, reach = excluded.reach,
            frequency = excluded.frequency, clicks = excluded.clicks, source = excluded.source, updated_at = now()
          where meta_creative_weekly.source = 'insights' or excluded.source = 'graph'`);
      }
    });
    return rows.length;
  }

  /** Weekly sums from the daily ad insights (no reach or frequency there). */
  async weeklyFromInsights(
    organizationId: string,
    since: Date,
  ): Promise<WeeklyIn[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf<any>(
        await tx.execute(sql`
          select object_id as ad_id, date_trunc('week', date)::date::text as week_start,
            sum(spend::numeric)::float8 as spend, sum(impressions)::int as impressions, sum(clicks)::int as clicks
          from meta_ad_insights_daily
          where organization_id = ${organizationId} and level = 'ad' and date >= ${since.toISOString().slice(0, 10)}::date
          group by 1, 2`),
      ).map((r) => ({
        adId: String(r.ad_id),
        weekStart: String(r.week_start),
        spend: num(r.spend),
        impressions: num(r.impressions),
        clicks: num(r.clicks),
        reach: null,
        frequency: null,
      })),
    );
  }

  async weekly(organizationId: string, since: Date): Promise<WeeklyIn[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf<any>(
        await tx.execute(sql`select ad_id, week_start::text as week_start, spend, impressions, reach, frequency, clicks
          from meta_creative_weekly where organization_id = ${organizationId} and week_start >= ${since.toISOString().slice(0, 10)}::date`),
      ).map((r) => ({
        adId: String(r.ad_id),
        weekStart: String(r.week_start),
        spend: num(r.spend),
        impressions: num(r.impressions),
        clicks: num(r.clicks),
        reach: numOrNull(r.reach),
        frequency: numOrNull(r.frequency),
      })),
    );
  }

  // ── Leads and what they did ──
  /**
   * One row per (ad, lead) since `since`: the ad's own leads (meta_ad_attributions) and, from M0,
   * leads of the same person linked to an ad and ad chats without a click id
   * (meta_signal_attribution). Milestones from LeadFunnelService's funnel; sale value from the
   * sales ledger when the lead has sales there, else the funnel's purchase value.
   */
  async adLeads(organizationId: string, since: Date): Promise<AdLeadRow[]> {
    return this.run(organizationId, async (tx) => {
      const signalTable =
        rowsOf<any>(
          await tx.execute(
            sql`select to_regclass('meta_signal_attribution') is not null as ok`,
          ),
        )[0]?.ok === true;
      const linked = signalTable
        ? sql`union all
          select s.ad_id, s.lead_id, coalesce(s.click_at, s.created_at) as at, 'person_link' as via, '{}'::jsonb as flags
          from meta_signal_attribution s
          where s.organization_id = ${organizationId} and s.ad_id is not null and s.kind in ('linked', 'click_unknown')
            and coalesce(s.click_at, s.created_at) >= ${since.toISOString()}::timestamptz`
        : sql``;
      const res = await tx.execute(sql`
        ${funnelCte(organizationId)},
        raw_pairs as (
          select a.ad_id, a.lead_id, a.created_time as at, a.source as via, coalesce(a.quality_flags, '{}'::jsonb) as flags
          from meta_ad_attributions a
          where a.organization_id = ${organizationId} and a.ad_id is not null and a.lead_id is not null
            and a.created_time >= ${since.toISOString()}::timestamptz
          ${linked}
        ),
        pairs as (
          select distinct on (ad_id, lead_id) ad_id, lead_id, at, via, flags
          from raw_pairs order by ad_id, lead_id, (via = 'person_link'), at
        )
        select p.ad_id, p.lead_id, p.at, p.via,
          (f.qualified_at is not null) as qualified, (f.first_visit_at is not null) as visited, (f.won_at is not null) as won,
          coalesce(sv.value, f.sale_value, 0)::float8 as sale_value,
          l.source as lead_source, seg.label as customer_type, seg.slug as segment_slug, lr.reason as lost_reason,
          (select string_agg(k, ',') from jsonb_object_keys(p.flags) k where p.flags->>k = 'true'
             and k in ('invalidPhone', 'test', 'spam', 'noContact')) as junk_flags,
          coalesce(sv.families, '{}') as sale_families
        from pairs p
        join funnel f on f.lead_id = p.lead_id
        join leads l on l.id = p.lead_id and l.organization_id = ${organizationId}
        left join nurture_segments seg on seg.id = l.segment_id
        left join lead_lost_reasons lr on lr.lead_id = p.lead_id and lr.organization_id = ${organizationId}
        left join lateral (
          select sum(s.value)::float8 as value, array_remove(array_agg(distinct s.product_family), null) as families
          from sales s where s.organization_id = ${organizationId} and s.lead_id = p.lead_id and s.status <> 'cancelled'
        ) sv on true`);
      return rowsOf<any>(res).map((r) => {
        const flags = str(r.junk_flags);
        const lost = str(r.lost_reason);
        const vendor = /vendor|supplier/i.test(String(r.segment_slug ?? ''));
        const junkWhy = flags
          ? `flag:${flags.split(',')[0]}`
          : lost && (JUNK_LOST_REASONS as readonly string[]).includes(lost)
            ? `lost:${lost}`
            : vendor
              ? 'vendor'
              : null;
        return {
          adId: String(r.ad_id),
          leadId: String(r.lead_id),
          at: r.at ? new Date(r.at).toISOString() : null,
          via: String(r.via),
          qualified: r.qualified === true,
          visited: r.visited === true,
          won: r.won === true,
          saleValue: num(r.sale_value),
          leadSource: str(r.lead_source),
          customerType: str(r.customer_type),
          lostReason: lost,
          junk: junkWhy !== null,
          junkWhy,
          saleFamilies: Array.isArray(r.sale_families)
            ? r.sale_families.map(String)
            : [],
        };
      });
    });
  }

  // ── Business facts (claims check and briefs) ──
  async facts(
    organizationId: string,
  ): Promise<BusinessFacts & { sellable: SellableProduct[] }> {
    return this.run(organizationId, async (tx) => {
      const [profile] = rowsOf<any>(
        await tx.execute(
          sql`select company_name, industry, description, target_audience from business_profiles where organization_id = ${organizationId} limit 1`,
        ),
      );
      const products = rowsOf<any>(
        await tx.execute(sql`
          select p.id, p.name, coalesce(nullif(tv.value #>> '{}', ''), c.name) as family,
            coalesce(tc.price_amount, nullif(p.base_price, 0)) as price, p.unit,
            tc.in_stock, tc.stock_qty, p.images->>0 as image_url
          from products p
          left join product_categories c on c.id = p.category_id
          left join product_truth_cards tc on tc.product_id = p.id and tc.organization_id = ${organizationId}
          left join product_truth_values tv on tv.product_id = p.id and tv.attr_key = 'family' and tv.organization_id = ${organizationId}
          where p.organization_id = ${organizationId} and p.deleted_at is null and p.is_active = true
          limit 5000`),
      );
      const [counts] = rowsOf<any>(
        await tx.execute(sql`
          select count(*) filter (where status <> 'cancelled')::int as sales,
            count(*) filter (where status in ('dispatched', 'paid'))::int as deliveries,
            coalesce(array_agg(distinct lower(trim(city))) filter (where city is not null and trim(city) <> '' and status <> 'cancelled'), '{}') as cities
          from sales where organization_id = ${organizationId}`),
      );
      const [visits] = rowsOf<any>(
        await tx.execute(
          sql`${funnelCte(organizationId)} select coalesce(sum(visit_count), 0)::int as n from funnel`,
        ),
      );
      const [testimonials] = rowsOf<any>(
        await tx.execute(
          sql`select count(*)::int as n from testimonials where organization_id = ${organizationId} and approved = true`,
        ),
      );
      const sellable: SellableProduct[] = products.map((p) => ({
        productId: String(p.id),
        name: String(p.name),
        family: str(p.family),
        price: numOrNull(p.price),
        unit: str(p.unit),
        inStock:
          p.in_stock === null || p.in_stock === undefined
            ? null
            : p.in_stock === true,
        stockQty: numOrNull(p.stock_qty),
        imageUrl: p.image_url
          ? productMediaToUrl(String(p.image_url)) || null
          : null,
      }));
      const prices: PriceFact[] = sellable
        .filter((p) => p.price !== null && p.price > 0)
        .map((p) => ({
          productId: p.productId,
          name: p.name,
          family: p.family,
          price: p.price!,
          unit: p.unit,
        }));
      const stock: StockFact[] = sellable.map((p) => ({
        productId: p.productId,
        name: p.name,
        family: p.family,
        qty: p.stockQty,
        unit: p.unit,
        inStock: p.inStock,
      }));
      return {
        businessName: str(profile?.company_name),
        profileText: [
          profile?.company_name,
          profile?.industry,
          profile?.description,
          profile?.target_audience,
        ]
          .filter(Boolean)
          .join('\n'),
        prices,
        stock,
        deliveries: num(counts?.deliveries),
        sales: num(counts?.sales),
        citiesServed: Array.isArray(counts?.cities)
          ? counts.cities.map(String)
          : [],
        visits: num(visits?.n),
        testimonials: num(testimonials?.n),
        families: [
          ...new Set(
            sellable
              .map((p) => p.family)
              .filter((f): f is string => Boolean(f)),
          ),
        ],
        sellable,
      };
    });
  }

  /** What sold since `since`, per product (items) and per family (sales ledger, not cancelled). */
  async selling(
    organizationId: string,
    since: Date,
  ): Promise<{ items: SellingItem[]; families: SellingItem[] }> {
    return this.run(organizationId, async (tx) => {
      const items = rowsOf<any>(
        await tx.execute(sql`
          select nullif(item->>'productId', '') as product_id, coalesce(nullif(item->>'name', ''), 'Unnamed') as name,
            coalesce(nullif(item->>'family', ''), s.product_family) as family,
            count(distinct s.id)::int as sales, coalesce(sum(nullif(item->>'amount', '')::numeric), 0)::float8 as value
          from sales s cross join lateral jsonb_array_elements(s.items) item
          where s.organization_id = ${organizationId} and s.status <> 'cancelled' and s.sale_date >= ${since.toISOString().slice(0, 10)}::date
          group by 1, 2, 3 order by 4 desc, 5 desc limit 50`),
      );
      const families = rowsOf<any>(
        await tx.execute(sql`
          select product_family as family, count(*)::int as sales, coalesce(sum(value), 0)::float8 as value
          from sales where organization_id = ${organizationId} and status <> 'cancelled' and product_family is not null
            and sale_date >= ${since.toISOString().slice(0, 10)}::date
          group by 1 order by 2 desc, 3 desc limit 20`),
      );
      return {
        items: items.map((r) => ({
          productId: str(r.product_id),
          name: String(r.name),
          family: str(r.family),
          sales: num(r.sales),
          value: num(r.value),
        })),
        families: families.map((r) => ({
          productId: null,
          name: String(r.family),
          family: String(r.family),
          sales: num(r.sales),
          value: num(r.value),
        })),
      };
    });
  }

  /** Approved lines from the playbook (P9): what best sellers say, usable as ad copy hints. */
  async sellerLines(organizationId: string): Promise<
    Array<{
      id: string;
      kind: string;
      text: string;
      family: string | null;
      customerType: string | null;
    }>
  > {
    return this.run(organizationId, async (tx) => {
      const exists =
        rowsOf<any>(
          await tx.execute(
            sql`select to_regclass('playbook_items') is not null as ok`,
          ),
        )[0]?.ok === true;
      if (!exists) return [];
      return rowsOf<any>(
        await tx.execute(sql`select id, kind, do_text, when_product_family, when_customer_type from playbook_items
          where organization_id = ${organizationId} and status = 'active' and kind in ('style', 'objection_move', 'example_chat')
          order by updated_at desc limit 40`),
      ).map((r) => ({
        id: String(r.id),
        kind: String(r.kind),
        text: String(r.do_text),
        family: str(r.when_product_family),
        customerType: str(r.when_customer_type),
      }));
    });
  }

  // ── Proposals ──
  async upsertProposal(
    organizationId: string,
    p: {
      weekStart: string;
      kind: CreativeProposalKind;
      subjectKey: string;
      adId?: string | null;
      adsetId?: string | null;
      title: string;
      reason: string;
      brief: Record<string, unknown>;
      evidence: Record<string, unknown>;
      claims: Record<string, unknown>;
      writtenBy: string;
      costUsd: number;
    },
  ): Promise<{ id: string; created: boolean }> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<any>(
        await tx.execute(sql`
          insert into meta_creative_proposals (organization_id, week_start, kind, subject_key, ad_id, adset_id, title, reason, brief, evidence, claims, written_by, cost_usd)
          values (${organizationId}, ${p.weekStart}::date, ${p.kind}, ${p.subjectKey.slice(0, 160)}, ${p.adId ?? null}, ${p.adsetId ?? null}, ${p.title.slice(0, 300)}, ${p.reason},
            ${jsonb(p.brief)}, ${jsonb(p.evidence)}, ${jsonb(p.claims)}, ${p.writtenBy}, ${p.costUsd})
          on conflict (organization_id, kind, subject_key, week_start) do update set
            title = excluded.title, reason = excluded.reason, brief = excluded.brief, evidence = excluded.evidence,
            claims = excluded.claims, written_by = excluded.written_by, cost_usd = excluded.cost_usd, updated_at = now()
          where meta_creative_proposals.status = 'open'
          returning id, (xmax = 0) as created`),
      );
      return {
        id: r[0] ? String(r[0].id) : '',
        created: r[0]?.created === true,
      };
    });
  }

  async proposals(
    organizationId: string,
    status?: CreativeProposalStatus,
  ): Promise<MetaCreativeProposalRow[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf<any>(
        await tx.execute(sql`select * from meta_creative_proposals where organization_id = ${organizationId}
          ${status ? sql`and status = ${status}` : sql``} order by created_at desc limit 200`),
      ).map(toProposal),
    );
  }

  async proposal(
    organizationId: string,
    id: string,
  ): Promise<MetaCreativeProposalRow | null> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<any>(
        await tx.execute(
          sql`select * from meta_creative_proposals where organization_id = ${organizationId} and id = ${id}`,
        ),
      );
      return r[0] ? toProposal(r[0]) : null;
    });
  }

  /** Moves an open proposal to accepted / dismissed. Returns false when it was no longer open. */
  async decideProposal(
    organizationId: string,
    id: string,
    patch: {
      status: 'accepted' | 'dismissed';
      decidedBy: string | null;
      note?: string | null;
      draftId?: string | null;
    },
  ): Promise<boolean> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<any>(
        await tx.execute(sql`update meta_creative_proposals set status = ${patch.status}, decided_by = ${patch.decidedBy},
          decided_at = now(), decision_note = ${patch.note ?? null}, draft_id = ${patch.draftId ?? null}, updated_at = now()
          where organization_id = ${organizationId} and id = ${id} and status = 'open' returning id`),
      );
      return r.length > 0;
    });
  }

  async expireOldProposals(organizationId: string, beforeWeek: string) {
    await this.run(organizationId, (tx) =>
      tx.execute(sql`update meta_creative_proposals set status = 'expired', updated_at = now()
        where organization_id = ${organizationId} and status = 'open' and week_start < ${beforeWeek}::date`),
    );
  }

  // ── Reports ──
  async saveReport(
    organizationId: string,
    weekStart: string,
    report: Record<string, unknown>,
  ) {
    await this.run(organizationId, (tx) =>
      tx.execute(sql`insert into meta_creative_reports (organization_id, week_start, report) values (${organizationId}, ${weekStart}::date, ${jsonb(report)})
        on conflict (organization_id, week_start) do update set report = excluded.report, updated_at = now()`),
    );
  }

  async latestReport(organizationId: string): Promise<{
    weekStart: string;
    report: Record<string, any>;
    updatedAt: string;
  } | null> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<any>(
        await tx.execute(sql`select week_start::text as week_start, report, updated_at from meta_creative_reports
          where organization_id = ${organizationId} order by week_start desc limit 1`),
      );
      return r[0]
        ? {
            weekStart: String(r[0].week_start),
            report: r[0].report,
            updatedAt: new Date(r[0].updated_at).toISOString(),
          }
        : null;
    });
  }

  async spentSince(
    organizationId: string,
    since: Date,
    ops: string[],
  ): Promise<number> {
    if (!ops.length) return 0;
    const r = rowsOf<any>(
      await this.db.db
        .execute(sql`select coalesce(sum(nullif(cost_estimate, '')::numeric), 0)::float8 as usd from ai_usage_logs
        where organization_id = ${organizationId} and operation_type in (${sql.join(
          ops.map((o) => sql`${o}`),
          sql`, `,
        )})
          and created_at >= ${since.toISOString()}::timestamptz`),
    );
    return num(r[0]?.usd);
  }
}

function jsonb(v: unknown) {
  return sql`${JSON.stringify(v ?? null)}::jsonb`;
}

const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
const date = (v: unknown) => (v ? new Date(v as string) : null);

function toCreative(r: any): MetaAdCreativeRow {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    adId: String(r.ad_id),
    adName: str(r.ad_name),
    adsetId: str(r.adset_id),
    adsetName: str(r.adset_name),
    campaignId: str(r.campaign_id),
    campaignName: str(r.campaign_name),
    creativeId: str(r.creative_id),
    status: str(r.status),
    headline: str(r.headline),
    body: str(r.body),
    mediaUrl: str(r.media_url),
    thumbnailUrl: str(r.thumbnail_url),
    mediaKey: str(r.media_key),
    textKey: str(r.text_key),
    draftId: str(r.draft_id),
    tags: (parse(r.tags) ?? {}) as CreativeTags,
    sources: (parse(r.sources) ?? []) as string[],
    firstSeenAt: date(r.first_seen_at),
    lastSeenAt: date(r.last_seen_at),
    taggedAt: date(r.tagged_at),
    createdAt: date(r.created_at)!,
    updatedAt: date(r.updated_at)!,
  };
}

function toProposal(r: any): MetaCreativeProposalRow {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    weekStart: String(
      r.week_start instanceof Date
        ? r.week_start.toISOString().slice(0, 10)
        : r.week_start,
    ).slice(0, 10),
    kind: r.kind,
    subjectKey: String(r.subject_key),
    status: r.status,
    adId: str(r.ad_id),
    adsetId: str(r.adset_id),
    title: String(r.title),
    reason: String(r.reason),
    brief: parse(r.brief) ?? {},
    evidence: parse(r.evidence) ?? {},
    claims: parse(r.claims) ?? {},
    writtenBy: str(r.written_by),
    costUsd: String(r.cost_usd ?? '0'),
    draftId: str(r.draft_id),
    decidedBy: str(r.decided_by),
    decidedAt: date(r.decided_at),
    decisionNote: str(r.decision_note),
    createdAt: date(r.created_at)!,
    updatedAt: date(r.updated_at)!,
  };
}
