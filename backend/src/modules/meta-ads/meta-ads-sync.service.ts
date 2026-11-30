import { Injectable, Logger, Optional } from '@nestjs/common';
import { MetaTokenService, unifiedTokenFor } from '../meta-connection/meta-token.service.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  META_LEADGEN_RECEIVED,
  type MetaLeadgenReceivedEvent,
} from '../../shared/utils/meta-webhook-messaging.util.js';
import { and, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  metaAdAttributions,
  metaAdInsightsDaily,
  metaAdsConnections,
} from '../../core/database/schema/meta_ads.js';
import { leads, leadStates } from '../../core/database/schema/leads.js';
import { metaFormAnswersToFacts, type MetaFormMapping } from '../leads/utils/lead-qualification.util.js';
import {
  FORM_FACTS_KEY,
  getFormFacts,
  sameFieldValue,
  type FieldConflict,
} from '../leads/utils/field-provenance.util.js';
import { saveFieldConflicts } from '../leads/utils/field-conflicts.store.js';
import { getHumanConfirmedFacts } from '../leads/utils/human-confirmed-facts.util.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import {
  isPlatformSenderId,
  normalizePhoneNumber,
} from '../leads/utils/phone.util.js';
import { MetaAdsGraphClient } from './meta-ads-graph.client.js';
import { MetaCapiService } from './meta-capi.service.js';
import { MetaAdAiService } from './ad-ai/meta-ad-ai.service.js';
import { cleanMetaWebClick, isMetaAdClick } from './meta-capi.util.js';
import {
  META_CAPI_SIGNAL_EVENT,
  type MetaCapiSignalEvent,
  type MetaWebClickEvent,
} from '../../shared/events/meta-capi.event.js';
import {
  extractPhoneFromMetaFieldData,
  type MetaAdsReferralPayload,
  type MetaInsightRow,
  type MetaLeadAdsLead,
} from './meta-ads.types.js';

const MATCH_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

@Injectable()
export class MetaAdsSyncService {
  private readonly logger = new Logger(MetaAdsSyncService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly graph: MetaAdsGraphClient,
    private readonly capi: MetaCapiService,
    @Optional() private readonly tokens?: MetaTokenService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly adAi?: MetaAdAiService,
  ) {}

  async syncOrganization(organizationId: string) {
    const [saved] = await this.db.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    // "Connect Meta" token first; the token pasted in Meta Ads settings is the fallback.
    const accessToken = saved
      ? ((await this.tokens?.tokenOr(organizationId, 'ads', saved.accessToken)) ?? saved.accessToken)
      : null;

    if (!saved || !accessToken || !saved.adAccountId) {
      throw new Error('Meta Ads connection missing access token or ad account');
    }
    const conn = { ...saved, accessToken, adAccountId: saved.adAccountId };

    const pageId = conn.pageId || (await this.resolvePageId(organizationId));
    if (!pageId) {
      throw new Error(
        'No Page ID configured. Set pageId on Meta Ads settings or connect Messenger.',
      );
    }

    // leadgen_forms requires a Page Access Token (#190 if a user/system token is used)
    const pageAccessToken = await this.resolvePageAccessToken(
      organizationId,
      pageId,
      conn.accessToken,
    );

    const leadsResult = await this.syncLeadAds(
      organizationId,
      pageAccessToken,
      pageId,
      conn.lastSyncAt,
    );

    // Meta often returns incomplete rows for a single wide time_range; chunk by month.
    const until = new Date();
    const since = new Date(until);
    since.setUTCDate(since.getUTCDate() - 90);
    const insightsResult = await this.syncInsights(
      organizationId,
      conn.accessToken,
      conn.adAccountId,
      since.toISOString().slice(0, 10),
      until.toISOString().slice(0, 10),
    );

    const summary = {
      at: new Date().toISOString(),
      pageId,
      forms: leadsResult.forms,
      fetched: leadsResult.fetched,
      upserted: leadsResult.upserted,
      matched: leadsResult.matched,
      insightsUpserted: insightsResult.upserted,
      attributionsBackfilled: insightsResult.attributionsBackfilled,
    };

    await this.db.db
      .update(metaAdsConnections)
      .set({
        lastSyncAt: new Date(),
        status: 'connected',
        pageId,
        // Only this key: Conversions API settings may change while a sync runs.
        metadata: sql`coalesce(${metaAdsConnections.metadata}, '{}'::jsonb) || jsonb_build_object('lastSyncSummary', ${JSON.stringify(summary)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(metaAdsConnections.organizationId, organizationId));

    // Spend is in the ad account's currency: ROAS and the Conversions API default use it.
    try {
      const account = await this.graph.testConnection(conn.accessToken, conn.adAccountId);
      if (account.currency) {
        await this.db.db
          .update(metaAdsConnections)
          .set({
            metadata: sql`coalesce(${metaAdsConnections.metadata}, '{}'::jsonb) || jsonb_build_object('adAccountCurrency', ${String(account.currency)}::text)`,
          })
          .where(eq(metaAdsConnections.organizationId, organizationId));
      }
    } catch (err: any) {
      this.logger.warn(`Ad account currency not read for org ${organizationId}: ${err?.message || err}`);
    }

    // Ad lead scores (hot / warm / cold) follow the fresh matches; a new hot lead can go out below.
    try {
      await this.adAi?.rescoreRecent(organizationId, { days: 14, limit: 200 });
    } catch (err: any) {
      this.logger.warn(`Ad lead rescore failed for org ${organizationId}: ${err?.message || err}`);
    }

    // New leads are matched and funnel stages are fresh now: report them to Meta (if turned on).
    let capi: unknown = null;
    try {
      capi = await this.capi.sendPending(organizationId, { trigger: 'sync' });
    } catch (err: any) {
      capi = { error: err?.message || String(err) };
      this.logger.warn(`Meta CAPI send failed for org ${organizationId}: ${err?.message || err}`);
    }

    return { ...summary, capi };
  }

  private async resolvePageId(organizationId: string): Promise<string | null> {
    const [inst] = await this.db.db
      .select({ pageId: messengerInstances.pageId })
      .from(messengerInstances)
      .where(eq(messengerInstances.organizationId, organizationId))
      .limit(1);
    return inst?.pageId || null;
  }

  private async resolvePageAccessToken(
    organizationId: string,
    pageId: string,
    marketingToken: string,
  ): Promise<string> {
    // The Page token saved by "Connect Meta" comes first (it carries the scopes the owner granted).
    const unified = await this.tokens?.unified(organizationId).catch(() => null);
    const unifiedPageToken = unified ? unifiedTokenFor(unified, { page: pageId })?.token : null;
    if (unifiedPageToken) return unifiedPageToken;

    // Prefer Page token derived from the Marketing/System User token so newly
    // granted scopes (pages_manage_ads, leads_retrieval) apply to leadgen sync.
    // Messenger page tokens often lack leadgen scopes and caused OAuth #200.
    try {
      return await this.graph.getPageAccessToken(pageId, marketingToken);
    } catch (err: any) {
      this.logger.warn(
        `Could not exchange System User token for Page token: ${err?.message || err}`,
      );
    }

    const [inst] = await this.db.db
      .select({
        pageId: messengerInstances.pageId,
        pageAccessToken: messengerInstances.pageAccessToken,
      })
      .from(messengerInstances)
      .where(eq(messengerInstances.organizationId, organizationId))
      .limit(1);

    if (
      inst?.pageAccessToken &&
      (!inst.pageId || inst.pageId === pageId)
    ) {
      return inst.pageAccessToken;
    }

    throw new Error(
      'Could not obtain Page Access Token. Assign the Page to the System User, include pages_manage_ads + leads_retrieval, generate a fresh token, and paste it in Meta Ads settings.',
    );
  }

  private async syncLeadAds(
    organizationId: string,
    accessToken: string,
    pageId: string,
    lastSyncAt: Date | null,
  ) {
    const forms = await this.graph.listLeadgenForms(pageId, accessToken);
    const sinceUnix = lastSyncAt
      ? Math.floor((lastSyncAt.getTime() - MATCH_WINDOW_MS) / 1000)
      : undefined;

    let fetched = 0;
    let upserted = 0;
    let matched = 0;

    for (const form of forms) {
      if (!form.id) continue;
      // Skip archived forms only when Meta marks them clearly
      if ((form.status || '').toUpperCase() === 'ARCHIVED') continue;

      let formLeads: MetaLeadAdsLead[] = [];
      try {
        formLeads = await this.graph.listFormLeads(
          form.id,
          accessToken,
          sinceUnix,
        );
      } catch (err: any) {
        this.logger.warn(
          `Failed to list leads for form ${form.id}: ${err.message}`,
        );
        continue;
      }

      for (const metaLead of formLeads) {
        fetched += 1;
        const result = await this.upsertLeadAdsAttribution(
          organizationId,
          metaLead,
          form.id,
        );
        if (result.upserted) upserted += 1;
        if (result.matched) matched += 1;
        // Catch-up for a missed leadgen webhook: the meta-leadgen module creates the CRM lead
        // (when the org turned that on). It dedupes on the leadgen id, so nothing is made twice.
        if (!result.ingested && metaLead.id) {
          const event: MetaLeadgenReceivedEvent = {
            leadgenId: metaLead.id,
            source: 'poll',
            organizationId,
            pageId,
            formId: form.id,
          };
          this.events?.emit(META_LEADGEN_RECEIVED, event);
        }
      }
    }

    return { forms: forms.length, fetched, upserted, matched };
  }

  async upsertLeadAdsAttribution(
    organizationId: string,
    metaLead: MetaLeadAdsLead,
    fallbackFormId?: string,
  ): Promise<{ upserted: boolean; matched: boolean; ingested: boolean }> {
    const rawPhone = extractPhoneFromMetaFieldData(metaLead.field_data);
    const phone =
      rawPhone && !isPlatformSenderId(rawPhone)
        ? normalizePhoneNumber(rawPhone)
        : null;

    const formId = metaLead.form_id || fallbackFormId || null;
    const mapping = formId ? await this.formMapping(organizationId, formId) : null;
    const createdTime = metaLead.created_time
      ? new Date(metaLead.created_time)
      : null;

    let leadId: string | null = null;
    if (phone && phone.length >= 10) {
      leadId = await this.findMatchingLeadId(
        organizationId,
        phone,
        createdTime,
      );
    }

    const values = {
      organizationId,
      leadId,
      metaLeadId: metaLead.id,
      formId: metaLead.form_id || fallbackFormId || null,
      adId: metaLead.ad_id || null,
      adName: metaLead.ad_name || null,
      campaignId: metaLead.campaign_id || null,
      campaignName: metaLead.campaign_name || null,
      adsetId: metaLead.adset_id || null,
      adsetName: metaLead.adset_name || null,
      phone,
      source: 'lead_ads' as const,
      createdTime,
      rawPayload: metaLead as any,
      updatedAt: new Date(),
    };

    const [attribution] = await this.db.db
      .insert(metaAdAttributions)
      .values(values)
      .onConflictDoUpdate({
        target: [metaAdAttributions.organizationId, metaAdAttributions.metaLeadId],
        set: {
          ...values,
          ...this.preserveAttributionHierarchy(values),
          // Keep existing lead link if already matched.
          leadId: sql`coalesce(${metaAdAttributions.leadId}, ${leadId})`,
        },
      })
      .returning({ leadId: metaAdAttributions.leadId, ingestStatus: metaAdAttributions.ingestStatus });
    if (attribution?.leadId) {
      await this.applyAdMatchToLead(attribution.leadId, 'meta_form', metaLead.field_data, mapping);
    }
    return {
      upserted: true,
      matched: Boolean(attribution?.leadId),
      // The leadgen pipeline already decided this lead (created / merged / skipped).
      ingested: Boolean(attribution?.ingestStatus),
    };
  }

  /**
   * A lead that came from an ad is credited to the ad (§10br), and the lead-form answers become the
   * lead's standard qualification facts, marked form-sourced (R7). A value a person set is never
   * replaced; an earlier AI value is, and kept as a conflict for the agent.
   */
  /** The owner's question → field mapping for one lead form (Meta Ads → Lead forms). */
  private async formMapping(organizationId: string, formId: string): Promise<MetaFormMapping | null> {
    const [c] = await this.db.db
      .select({ metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const all = ((c?.metadata as any)?.formMapping ?? {}) as Record<string, MetaFormMapping>;
    return all[formId] ?? null;
  }

  async applyAdMatchToLead(
    leadId: string,
    adSource: 'meta_form' | 'meta_ctwa',
    fieldData?: Array<{ name?: string; values?: unknown[] }> | null,
    mapping?: MetaFormMapping | null,
  ): Promise<void> {
    try {
      await this.db.db
        .update(leads)
        .set({
          source: sql`case when ${leads.source} in ('meta_form', 'meta_ctwa') then ${leads.source} else ${adSource} end`,
        })
        .where(eq(leads.id, leadId));

      const facts = metaFormAnswersToFacts(fieldData, mapping);
      if (Object.keys(facts).length === 0) return;
      // R7: the form's keys are marked form-sourced, so AI extraction never overwrites them. A form
      // answer beats a value the AI saved first (that one is kept as a conflict for the agent); a
      // value a person set is never replaced (the form answer becomes the conflict).
      const [state] = await this.db.db
        .select({ facts: leadStates.facts, extractedData: leadStates.extractedData })
        .from(leadStates)
        .where(eq(leadStates.leadId, leadId))
        .limit(1);
      const current = (state?.facts ?? {}) as Record<string, unknown>;
      const personKeys = new Set([
        ...getHumanConfirmedFacts(current),
        ...getHumanConfirmedFacts(state?.extractedData as Record<string, unknown>),
      ]);
      const formKeys = getFormFacts(current);
      const write: Record<string, unknown> = {};
      const conflicts: FieldConflict[] = [];
      const at = new Date().toISOString();
      for (const [k, v] of Object.entries(facts)) {
        const had = current[k];
        const empty = had === undefined || had === null || had === '';
        if (personKeys.has(k)) {
          if (!empty && !sameFieldValue(had, v))
            conflicts.push({ key: k, kept: { value: had, source: 'person' }, proposed: { value: v, source: 'form', storeKey: k }, at });
          continue;
        }
        write[k] = v;
        formKeys.add(k);
        if (!empty && !sameFieldValue(v, had))
          conflicts.push({ key: k, kept: { value: v, source: 'form' }, proposed: { value: had, source: 'chat', storeKey: k }, at });
      }
      const patch = { ...write, [FORM_FACTS_KEY]: [...formKeys] };
      await this.db.db
        .insert(leadStates)
        .values({ leadId, facts: patch })
        .onConflictDoUpdate({
          target: leadStates.leadId,
          set: {
            facts: sql`coalesce(${leadStates.facts}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
            updatedAt: new Date(),
          },
        });
      await saveFieldConflicts(this.db.db, leadId, conflicts);
    } catch (err: any) {
      this.logger.warn(
        `applyAdMatchToLead failed for lead ${leadId}: ${err?.message || err}`,
      );
    }
  }

  async upsertReferralAttribution(params: {
    organizationId: string;
    leadId?: string | null;
    phone?: string | null;
    providerMessageId?: string | null;
    referral: MetaAdsReferralPayload;
    createdTime?: Date | null;
    /**
     * Messenger / Instagram ad chat: the Page (or Instagram account) id and the person's
     * page-scoped id, so Conversions API events can name them (business messaging).
     */
    messaging?: { channel?: string | null; pageId?: string | null; userId?: string | null } | null;
  }): Promise<void> {
    const { organizationId, referral } = params;
    if (!referral.adId && !referral.ref) return;

    const syntheticId = `referral:${params.providerMessageId || `${referral.adId || 'unknown'}:${params.createdTime?.getTime() || Date.now()}`}`;

    let leadId = params.leadId || null;
    const phone =
      params.phone && !isPlatformSenderId(params.phone)
        ? normalizePhoneNumber(params.phone)
        : null;

    if (!leadId && phone && phone.length >= 10) {
      leadId = await this.findMatchingLeadId(
        organizationId,
        phone,
        params.createdTime || null,
      );
    }

    const values = {
      organizationId,
      leadId,
      metaLeadId: syntheticId,
      formId: null as string | null,
      adId: referral.adId || null,
      adName: referral.adTitle || null,
      campaignId: null as string | null,
      campaignName: null as string | null,
      adsetId: null as string | null,
      adsetName: null as string | null,
      phone,
      source: 'referral',
      createdTime: params.createdTime || new Date(),
      rawPayload: referral.raw || (referral as any),
      updatedAt: new Date(),
    };
    const m = params.messaging;
    const messaging =
      m && (m.channel === 'messenger' || m.channel === 'instagram') && m.pageId && m.userId
        ? { channel: m.channel, pageId: String(m.pageId), userId: String(m.userId) }
        : null;
    const metadata = messaging ? { messaging } : {};

    const [attribution] = await this.db.db
      .insert(metaAdAttributions)
      .values({ ...values, metadata })
      .onConflictDoUpdate({
        target: [metaAdAttributions.organizationId, metaAdAttributions.metaLeadId],
        set: {
          ...values,
          ...this.preserveAttributionHierarchy(values),
          leadId: sql`coalesce(${metaAdAttributions.leadId}, ${leadId})`,
          // Only our own keys: lead-quality flags another writer saved stay.
          metadata: sql`coalesce(${metaAdAttributions.metadata}, '{}'::jsonb) || ${JSON.stringify(metadata)}::jsonb`,
        },
      })
      .returning({ leadId: metaAdAttributions.leadId });
    if (attribution?.leadId) {
      await this.applyAdMatchToLead(attribution.leadId, 'meta_ctwa');
      this.signalCapi(organizationId);
    }
  }

  /** The ad lead is known now: send its "lead" event within minutes instead of at the hourly sync. */
  private signalCapi(organizationId: string) {
    const signal: MetaCapiSignalEvent = { organizationId, reason: 'attribution' };
    this.events?.emit(META_CAPI_SIGNAL_EVENT, signal);
  }

  /**
   * Website lead that came from an ad click (site form, catalog link): keep fbc / fbp / fbclid and
   * the UTM tags on the lead's attribution, so Conversions API website events can be matched to the
   * click and revenue to the ad. One row per lead; the first click of a lead is kept.
   */
  async upsertWebsiteAttribution(e: MetaWebClickEvent): Promise<{ leadId: string } | null> {
    const click = cleanMetaWebClick(e.click);
    // Other traffic (Google, direct) is not a Meta ad lead: it stays out of the Meta Ads numbers.
    if (!click || !isMetaAdClick(click) || !e.organizationId) return null;
    let leadId = e.leadId || null;
    const phone = e.phone ? normalizePhoneNumber(e.phone) : null;
    if (!leadId && phone && phone.length >= 10) {
      leadId = await this.findMatchingLeadId(e.organizationId, phone, null);
    }
    if (!leadId) return null;
    const clip = (v: string | null | undefined, n: number) => (v ? String(v).slice(0, n) : null);
    const web = {
      ...click,
      userAgent: clip(e.userAgent, 500),
      ip: clip(e.ip, 64),
      origin: clip(e.origin, 32),
    };
    const now = new Date();
    await this.db.db
      .insert(metaAdAttributions)
      .values({
        organizationId: e.organizationId,
        leadId,
        metaLeadId: `web:${leadId}`,
        adId: click.adId,
        campaignId: click.campaignId,
        campaignName: click.campaignId ? null : clip(click.utmCampaign, 512),
        adsetId: click.adsetId,
        phone,
        source: 'website',
        createdTime: now,
        rawPayload: click as Record<string, any>,
        metadata: { web },
        updatedAt: now,
      })
      // A later visit of the same lead never replaces the first click.
      .onConflictDoNothing({
        target: [metaAdAttributions.organizationId, metaAdAttributions.metaLeadId],
      });
    return { leadId };
  }

  private preserveAttributionHierarchy(
    incoming: Pick<
      typeof metaAdAttributions.$inferInsert,
      'adId' | 'campaignId' | 'campaignName' | 'adsetId' | 'adsetName'
    >,
  ) {
    const sameAd = incoming.adId
      ? eq(metaAdAttributions.adId, incoming.adId)
      : sql`true`;
    const keepCampaign = incoming.campaignId
      ? eq(metaAdAttributions.campaignId, incoming.campaignId)
      : sameAd;
    const keepAdSet = incoming.adsetId
      ? eq(metaAdAttributions.adsetId, incoming.adsetId)
      : sameAd;
    return {
      adId: incoming.adId ?? sql`${metaAdAttributions.adId}`,
      campaignId: incoming.campaignId ?? sql`case when ${sameAd} then ${metaAdAttributions.campaignId} end`,
      campaignName: incoming.campaignName ?? sql`case when ${keepCampaign} then ${metaAdAttributions.campaignName} end`,
      adsetId: incoming.adsetId ?? sql`case when ${sameAd} then ${metaAdAttributions.adsetId} end`,
      adsetName: incoming.adsetName ?? sql`case when ${keepAdSet} then ${metaAdAttributions.adsetName} end`,
    };
  }

  private async findMatchingLeadId(
    organizationId: string,
    normalizedPhone: string,
    createdTime: Date | null,
  ): Promise<string | null> {
    const last10 = normalizedPhone.slice(-10);
    const windowStart = createdTime
      ? new Date(createdTime.getTime() - MATCH_WINDOW_MS)
      : null;
    const windowEnd = createdTime
      ? new Date(createdTime.getTime() + MATCH_WINDOW_MS)
      : null;

    const conditions = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
      sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
    ];

    if (windowStart && windowEnd) {
      conditions.push(
        and(
          gte(leads.createdAt, windowStart),
          lte(leads.createdAt, windowEnd),
        )!,
      );
    }

    const candidates = await this.db.db
      .select({ id: leads.id, createdAt: leads.createdAt, phone: leads.phone })
      .from(leads)
      .where(and(...conditions))
      .orderBy(sql`${leads.createdAt} desc`)
      .limit(20);

    if (candidates.length === 0) {
      // Fallback without time window for historical backfill
      if (!windowStart) return null;
      const loose = await this.db.db
        .select({ id: leads.id, createdAt: leads.createdAt })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
          ),
        )
        .orderBy(
          sql`abs(extract(epoch from (${leads.createdAt} - ${createdTime!.toISOString()}::timestamptz)))`,
        )
        .limit(1);
      return loose[0]?.id || null;
    }

    if (!createdTime) return candidates[0].id;

    let best = candidates[0];
    let bestDelta = Math.abs(
      best.createdAt.getTime() - createdTime.getTime(),
    );
    for (const c of candidates.slice(1)) {
      const delta = Math.abs(c.createdAt.getTime() - createdTime.getTime());
      if (delta < bestDelta) {
        best = c;
        bestDelta = delta;
      }
    }
    return best.id;
  }

  async syncInsights(
    organizationId: string,
    accessToken: string,
    adAccountId: string,
    since: string,
    until: string,
  ) {
    let upserted = 0;
    const verifiedAds = new Map<string, MetaInsightRow>();

    for (const [chunkSince, chunkUntil] of monthChunks(since, until)) {
      for (const level of ['campaign', 'adset', 'ad'] as const) {
        let rows: Awaited<ReturnType<MetaAdsGraphClient['listInsights']>> = [];
        try {
          rows = await this.graph.listInsights(adAccountId, accessToken, {
            level,
            since: chunkSince,
            until: chunkUntil,
          });
        } catch (err: any) {
          this.logger.warn(
            `Insights sync failed for ${level} ${chunkSince}..${chunkUntil}: ${err.message}`,
          );
          continue;
        }

        for (const row of rows) {
          const objectId =
            level === 'ad' ? row.ad_id : level === 'adset' ? row.adset_id : row.campaign_id;
          if (!objectId || !row.date_start) continue;

          if (level === 'ad' && row.campaign_id && row.adset_id) {
            const previous = verifiedAds.get(objectId);
            if (!previous || previous.date_start <= row.date_start) {
              verifiedAds.set(objectId, row);
            }
          }

          const objectName =
            level === 'ad'
              ? row.ad_name || null
              : level === 'adset'
                ? row.adset_name || null
                : row.campaign_name || null;

          const [existingInsight] = await this.db.db
            .select({ id: metaAdInsightsDaily.id })
            .from(metaAdInsightsDaily)
            .where(
              and(
                eq(metaAdInsightsDaily.organizationId, organizationId),
                eq(metaAdInsightsDaily.date, row.date_start),
                eq(metaAdInsightsDaily.level, level),
                eq(metaAdInsightsDaily.objectId, objectId),
              ),
            )
            .limit(1);

          if (existingInsight) {
            await this.db.db
              .update(metaAdInsightsDaily)
              .set({
                objectName,
                spend: row.spend || '0',
                impressions: Number(row.impressions || 0),
                clicks: Number(row.clicks || 0),
                updatedAt: new Date(),
              })
              .where(eq(metaAdInsightsDaily.id, existingInsight.id));
          } else {
            await this.db.db.insert(metaAdInsightsDaily).values({
              organizationId,
              date: row.date_start,
              level,
              objectId,
              objectName,
              spend: row.spend || '0',
              impressions: Number(row.impressions || 0),
              clicks: Number(row.clicks || 0),
              updatedAt: new Date(),
            });
          }
          upserted += 1;
        }
      }
    }

    let attributionsBackfilled = 0;
    // The hierarchy comes from ad-level insights for this org's connected account.
    // Ad IDs are stable across date ranges, so the same join also repairs older rows.
    for (const [adId, row] of verifiedAds) {
      const campaignId = row.campaign_id;
      const adsetId = row.adset_id;
      if (!campaignId || !adsetId) continue;

      const campaignName = row.campaign_name || null;
      const adsetName = row.adset_name || null;
      const updated = await this.db.db
        .update(metaAdAttributions)
        .set({
          campaignId,
          campaignName: sql`coalesce(${metaAdAttributions.campaignName}, ${campaignName})`,
          adsetId,
          adsetName: sql`coalesce(${metaAdAttributions.adsetName}, ${adsetName})`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(metaAdAttributions.organizationId, organizationId),
          eq(metaAdAttributions.adId, adId),
          or(isNull(metaAdAttributions.campaignId), eq(metaAdAttributions.campaignId, campaignId)),
          or(isNull(metaAdAttributions.adsetId), eq(metaAdAttributions.adsetId, adsetId)),
          or(
            isNull(metaAdAttributions.campaignId),
            isNull(metaAdAttributions.adsetId),
            campaignName ? isNull(metaAdAttributions.campaignName) : undefined,
            adsetName ? isNull(metaAdAttributions.adsetName) : undefined,
          ),
        ))
        .returning({ id: metaAdAttributions.id });
      attributionsBackfilled += updated.length;
    }

    return { upserted, attributionsBackfilled };
  }
}

/** Inclusive YYYY-MM-DD ranges split on calendar month boundaries. */
function monthChunks(since: string, until: string): [string, string][] {
  const chunks: [string, string][] = [];
  let cursor = new Date(`${since}T00:00:00.000Z`);
  const end = new Date(`${until}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(end.getTime())) {
    return [[since, until]];
  }

  while (cursor <= end) {
    const chunkStart = cursor.toISOString().slice(0, 10);
    const monthEnd = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0),
    );
    const chunkEndDate = monthEnd < end ? monthEnd : end;
    chunks.push([chunkStart, chunkEndDate.toISOString().slice(0, 10)]);
    cursor = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
    );
  }

  return chunks.length ? chunks : [[since, until]];
}
