import { Optional, BadRequestException, Injectable, Logger } from '@nestjs/common';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  metaAdAttributions,
  metaAdsConnections,
  metaCapiEvents,
} from '../../core/database/schema/meta_ads.js';
import { funnelCte } from '../leads/lead-funnel.service.js';
import { NOT_ON_WHATSAPP_LABEL } from '../followups/utils/not-on-whatsapp.util.js';
import { MetaAdsGraphClient, MetaGraphError } from './meta-ads-graph.client.js';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';
import {
  CLICKLESS_CTWA_SQL,
  MetaSignalAttributionService,
  SENDABLE_ATTRIBUTION_SQL,
} from './meta-signal-attribution.service.js';
import {
  matchKeysOf,
  readPersonAttributionDays,
  SALE_VALUE_MODES,
  saleEventTime,
  PERSON_ATTRIBUTION_DAYS_RANGE,
  type CapiSaleRow,
  type PersonLinkRule,
  type SaleValueMode,
} from './meta-signals.util.js';
import {
  buildCapiCandidates,
  buildCapiEvent,
  CAPI_CHANNELS,
  CAPI_EVENT_NAMES,
  CAPI_NO_REPLY_DAYS_RANGE,
  CAPI_PAYMENT_EVENTS,
  currencyCode,
  capiLeadQuality,
  CAPI_SETUP_ISSUE_TEXT,
  CAPI_WHATSAPP_TOKEN_FIELD,
  capiRequestBody,
  capiRoute,
  capiSetupErrorText,
  classifyCapiError,
  datasetIdFromResponse,
  dropUndoneStageLeads,
  nextSecret,
  readCapiSettings,
  readNoReplyDays,
  readCapiWhatsappToken,
  secretHint,
  setupIssueOfStoredError,
  type CapiCandidate,
  type CapiChannel,
  type CapiLeadRow,
  type CapiOrderRow,
  type CapiPaymentEvent,
  type CapiRoute,
  type CapiSetupIssue,
  type CapiSettings,
} from './meta-capi.util.js';

export interface UpdateMetaCapiSettingsDto {
  enabled?: boolean;
  datasetId?: string | null;
  testEventCode?: string | null;
  wabaId?: string | null;
  currency?: string | null;
  /** WhatsApp Business Account dataset id; null / empty clears (CTWA then uses datasetId). */
  whatsappDatasetId?: string | null;
  /** Write-only token for the WhatsApp dataset; null / empty clears, a masked hint keeps it. */
  whatsappAccessToken?: string | null;
  /** Dataset of the Page / Instagram account for Messenger and Instagram ad chats; empty = datasetId. */
  messagingDatasetId?: string | null;
  /** Send within minutes of the CRM change (default on). */
  realtime?: boolean;
  /** PI sent → InitiateCheckout (default on). */
  sendCheckout?: boolean;
  /** add_payment_info (default) | purchase (each payment is a Purchase) | off. */
  paymentEvent?: CapiPaymentEvent;
  /** Lost leads → Disqualified (default on). */
  sendDisqualified?: boolean;
  /** Skip test leads, no Lead event for duplicates (default on). */
  skipLowQuality?: boolean;
  /** Hot ad leads send the custom event "HighIntent" once (default off). */
  sendHighIntent?: boolean;
  /** Days without a reply before a messaged form lead counts as Disqualified (2–5; 0 / null = off). */
  noReplyDays?: number | null;
  /** M0: each sales-ledger sale of an ad lead is a Purchase with its value (default off). */
  salesLedgerPurchases?: boolean;
  /** M0: exact_and_estimated (default) | exact_only. */
  saleValueMode?: SaleValueMode;
  /** M0: report with the same person's ad click from another lead (default off). */
  personAttribution?: boolean;
  /** M0: how much older than the lead that click may be, 7–365 days (default 90). */
  personAttributionDays?: number;
  /** M0: hashed email, name, person id and country with form and website events (default off). */
  extraIdentifiers?: boolean;
  /** M0: WhatsApp ad chats without a click id report by hashed phone + Page id (default off). */
  ctwaHashedFallback?: boolean;
  /** M0: Facebook Page id of the WhatsApp ads (digits), needed by ctwaHashedFallback. */
  ctwaPageId?: string | null;
}

/** What loadRows reads: the usual 7-day send window, or a longer look-back for health / dry runs. */
export type CapiLoadOptions = { windowDays?: number; leadIds?: string[] };

type CapiConnection = typeof metaAdsConnections.$inferSelect;

const MAX_ATTEMPTS = 3;
/** A CTWA event Meta refused for a setup reason: not retried until settings change or "Resend failed". */
const BLOCKED = 'blocked';
const PERMISSION_HELP =
  'The token needs the whatsapp_business_management and whatsapp_business_manage_events permissions (add them to the System User token in Meta Business Settings, or save a separate WhatsApp token).';
const BATCH = 50;

/**
 * Sends ad leads' funnel milestones (lead → qualified → visit → purchase) back to Meta through the
 * Conversions API, so campaigns can optimise for leads that turn into business. Runs within a
 * minute of the CRM change (MetaCapiRealtimeService queues it), after every Meta Ads sync (hourly
 * catch-up) and from "Send now". Settings live in meta_ads_connections.metadata.capi.
 *
 * Orders: every accepted proforma invoice is its own Purchase with the PI total in the PI's
 * currency (dedupe key = the order), so a repeat order counts again.
 */
@Injectable()
export class MetaCapiService {
  private readonly logger = new Logger(MetaCapiService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly graph: MetaAdsGraphClient,
    @Optional() private readonly tokens?: MetaTokenService,
    @Optional() private readonly signals?: MetaSignalAttributionService,
  ) {}

  /** The Meta Ads row with the token to use: "Connect Meta" first, the pasted token as fallback. */
  private async connection(organizationId: string) {
    const [conn] = await this.db.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    if (!conn) return null;
    const accessToken =
      (await this.tokens?.tokenOr(organizationId, 'dataset', conn.accessToken)) ?? conn.accessToken;
    return { ...conn, accessToken };
  }

  /** Settings with the currency fallback (saved → ad account's → INR). */
  private settingsOf(conn: CapiConnection | null): CapiSettings {
    const metadata = (conn?.metadata || {}) as Record<string, any>;
    return readCapiSettings(metadata, metadata.adAccountCurrency);
  }

  /**
   * Dataset + token a channel's events go to. The ONE place a CAPI token is picked.
   * Main token: MetaTokenService.get(orgId, 'dataset') ("Connect Meta" first, then the token pasted
   * in Meta Ads settings). Click-to-WhatsApp: the WhatsApp token saved for the dataset stays first
   * (the owner set it on purpose), then the "Connect Meta" token of that WhatsApp account, then main.
   */
  private async resolveCapiToken(
    organizationId: string,
    channel: CapiChannel,
    loaded?: CapiConnection | null,
  ): Promise<CapiRoute> {
    const conn = loaded === undefined ? await this.connection(organizationId) : loaded;
    const metadata = (conn?.metadata || {}) as Record<string, any>;
    const settings = this.settingsOf(conn);
    const main =
      (conn ? (await this.tokens?.get(organizationId, 'dataset').catch(() => null))?.token : null) ||
      conn?.accessToken ||
      null;
    let whatsappToken = readCapiWhatsappToken(metadata);
    if (!whatsappToken && channel === 'ctwa' && conn && settings.wabaId) {
      const waba = await this.tokens?.get(organizationId, { waba: settings.wabaId }).catch(() => null);
      // Only the "Connect Meta" token: the number's own saved token was never used for CAPI.
      if (waba?.source === 'unified') whatsappToken = waba.token;
    }
    return capiRoute(channel, settings, main, whatsappToken);
  }

  /** Writes one top-level metadata key without touching the others (sync writes run alongside). */
  private async setMetadataKey(organizationId: string, key: string, value: unknown) {
    await this.db.db
      .update(metaAdsConnections)
      .set({
        metadata: sql`coalesce(${metaAdsConnections.metadata}, '{}'::jsonb) || jsonb_build_object(${key}::text, ${JSON.stringify(value)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(metaAdsConnections.organizationId, organizationId));
  }

  /** Public CAPI settings of the org (no secrets). */
  async getSettings(organizationId: string): Promise<CapiSettings> {
    return this.settingsOf(await this.connection(organizationId));
  }

  async getStatus(organizationId: string) {
    const conn = await this.connection(organizationId);
    const metadata = (conn?.metadata || {}) as Record<string, any>;
    const settings = this.settingsOf(conn);
    const whatsappToken = readCapiWhatsappToken(metadata);
    const route = await this.resolveCapiToken(organizationId, 'ctwa', conn);
    const since = new Date(Date.now() - 30 * 86400000);
    const counts = await this.db.db
      .select({
        channel: metaCapiEvents.channel,
        eventName: metaCapiEvents.eventName,
        status: metaCapiEvents.status,
        n: sql<number>`count(*)::int`,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          gte(metaCapiEvents.createdAt, since),
        ),
      )
      .groupBy(metaCapiEvents.channel, metaCapiEvents.eventName, metaCapiEvents.status);
    const uniqueLeads = await this.db.db
      .select({
        status: metaCapiEvents.status,
        n: sql<number>`count(distinct ${metaCapiEvents.leadId})::int`,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          gte(metaCapiEvents.createdAt, since),
        ),
      )
      .groupBy(metaCapiEvents.status);
    const recentErrors = await this.db.db
      .select({
        leadId: metaCapiEvents.leadId,
        channel: metaCapiEvents.channel,
        eventName: metaCapiEvents.eventName,
        error: metaCapiEvents.error,
        attempts: metaCapiEvents.attempts,
        updatedAt: metaCapiEvents.updatedAt,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          inArray(metaCapiEvents.status, ['failed', BLOCKED]),
        ),
      )
      .orderBy(desc(metaCapiEvents.updatedAt))
      .limit(5);
    const [blocked] = await this.db.db
      .select({ n: sql<number>`count(*)::int`, error: sql<string | null>`max(${metaCapiEvents.error})` })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          eq(metaCapiEvents.status, BLOCKED),
          // Same 7-day window as loadRows: older blocked events can never be sent, so don't warn.
          gte(metaCapiEvents.eventTime, new Date(Date.now() - 7 * 24 * 3600 * 1000)),
        ),
      );
    // How long after the CRM moment Meta got the event (real time = about a minute; hourly = up to an hour).
    const [latency] = await this.db.db
      .select({
        events: sql<number>`count(*)::int`,
        avgSeconds: sql<number | null>`round(avg(extract(epoch from (${metaCapiEvents.sentAt} - ${metaCapiEvents.eventTime}))))::int`,
        medianSeconds: sql<number | null>`round(percentile_cont(0.5) within group (order by extract(epoch from (${metaCapiEvents.sentAt} - ${metaCapiEvents.eventTime}))))::int`,
        within5Minutes: sql<number>`count(*) filter (where ${metaCapiEvents.sentAt} - ${metaCapiEvents.eventTime} <= interval '5 minutes')::int`,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          eq(metaCapiEvents.status, 'sent'),
          gte(metaCapiEvents.sentAt, new Date(Date.now() - 7 * 86400000)),
        ),
      );
    const valueSent = await this.db.db
      .select({
        eventName: metaCapiEvents.eventName,
        currency: metaCapiEvents.currency,
        events: sql<number>`count(*)::int`,
        value: sql<number>`coalesce(sum(${metaCapiEvents.value}), 0)::float8`,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          eq(metaCapiEvents.status, 'sent'),
          gte(metaCapiEvents.createdAt, since),
          sql`${metaCapiEvents.value} is not null`,
        ),
      )
      .groupBy(metaCapiEvents.eventName, metaCapiEvents.currency);
    const byEvent = new Map<string, { eventName: string; sent: number; failed: number; blocked: number }>();
    for (const c of counts) {
      const row = byEvent.get(c.eventName) || { eventName: c.eventName, sent: 0, failed: 0, blocked: 0 };
      if (c.status === 'sent') row.sent += c.n;
      else if (c.status === BLOCKED) row.blocked += c.n;
      else row.failed += c.n;
      byEvent.set(c.eventName, row);
    }
    const issue = blocked?.n ? setupIssueOfStoredError(blocked.error) || 'wa_dataset_missing' : null;
    return {
      ...settings,
      whatsappToken: { saved: !!whatsappToken, hint: secretHint(whatsappToken) },
      ctwaRoute: {
        datasetId: route.datasetId,
        datasetSource: route.datasetSource,
        tokenSource: route.tokenSource,
      },
      ctwaSetupIssue: issue
        ? { reason: issue, message: CAPI_SETUP_ISSUE_TEXT[issue], blockedEvents: blocked!.n }
        : null,
      eventNames: CAPI_EVENT_NAMES,
      lastRun: metadata.capiLastRun || null,
      lastRealtimeRun: metadata.capiLastRealtimeRun || null,
      last30Days: counts,
      perEvent30Days: [...byEvent.values()].sort((a, b) => b.sent - a.sent),
      valueSent30Days: valueSent,
      latency7Days: {
        events: latency?.events || 0,
        avgSeconds: latency?.avgSeconds ?? null,
        medianSeconds: latency?.medianSeconds ?? null,
        within5Minutes: latency?.within5Minutes || 0,
      },
      uniqueLeads30Days: uniqueLeads,
      recentErrors,
    };
  }

  async updateSettings(organizationId: string, dto: UpdateMetaCapiSettingsDto) {
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Save the Meta Ads connection first');
    const metadata = conn.metadata as Record<string, any>;
    const current = this.settingsOf(conn);
    const savedToken = readCapiWhatsappToken(metadata);
    // Start from the saved settings; only fields sent in the request change (never spread the DTO).
    const next: CapiSettings = { ...current };
    const clean = (v: string | null | undefined) => (v && String(v).trim() ? String(v).trim() : null);
    if (dto.datasetId !== undefined) {
      const id = clean(dto.datasetId);
      if (id && !/^\d{6,20}$/.test(id)) {
        throw new BadRequestException('Dataset ID is the number shown in Events Manager (digits only)');
      }
      next.datasetId = id;
    }
    if (dto.whatsappDatasetId !== undefined) {
      const id = clean(dto.whatsappDatasetId);
      if (id && !/^\d{6,20}$/.test(id)) {
        throw new BadRequestException('WhatsApp dataset ID is digits only');
      }
      next.whatsappDatasetId = id;
    }
    if (dto.wabaId !== undefined) {
      const id = clean(dto.wabaId);
      if (id && !/^\d{6,20}$/.test(id)) {
        throw new BadRequestException('WhatsApp Business Account ID is digits only');
      }
      next.wabaId = id;
    }
    if (dto.messagingDatasetId !== undefined) {
      const id = clean(dto.messagingDatasetId);
      if (id && !/^\d{6,20}$/.test(id)) {
        throw new BadRequestException('Messenger / Instagram dataset ID is digits only');
      }
      next.messagingDatasetId = id;
    }
    if (dto.testEventCode !== undefined) next.testEventCode = clean(dto.testEventCode);
    // Empty = no saved currency: the ad account's currency is used (a PI always sends its own).
    let savedCurrency: string | null = currencyCode((metadata?.capi || {}).currency);
    if (dto.currency !== undefined) {
      const raw = clean(dto.currency);
      savedCurrency = raw ? currencyCode(raw) : null;
      if (raw && !savedCurrency) throw new BadRequestException('Currency is a 3-letter code, e.g. INR');
    }
    if (dto.enabled !== undefined) next.enabled = dto.enabled === true;
    if (dto.realtime !== undefined) next.realtime = dto.realtime === true;
    if (dto.sendCheckout !== undefined) next.sendCheckout = dto.sendCheckout === true;
    if (dto.sendDisqualified !== undefined) next.sendDisqualified = dto.sendDisqualified === true;
    if (dto.skipLowQuality !== undefined) next.skipLowQuality = dto.skipLowQuality === true;
    if (dto.sendHighIntent !== undefined) next.sendHighIntent = dto.sendHighIntent === true;
    if (dto.noReplyDays !== undefined) {
      const raw = dto.noReplyDays;
      if (raw !== null && raw !== 0 && !(Number(raw) >= CAPI_NO_REPLY_DAYS_RANGE[0] && Number(raw) <= CAPI_NO_REPLY_DAYS_RANGE[1])) {
        throw new BadRequestException(`noReplyDays is ${CAPI_NO_REPLY_DAYS_RANGE[0]}–${CAPI_NO_REPLY_DAYS_RANGE[1]}, or 0 to switch it off`);
      }
      next.noReplyDays = readNoReplyDays(raw);
    }
    if (dto.paymentEvent !== undefined) {
      if (!CAPI_PAYMENT_EVENTS.includes(dto.paymentEvent)) {
        throw new BadRequestException('paymentEvent is add_payment_info, purchase or off');
      }
      next.paymentEvent = dto.paymentEvent;
    }
    if (dto.salesLedgerPurchases !== undefined) next.salesLedgerPurchases = dto.salesLedgerPurchases === true;
    if (dto.saleValueMode !== undefined) {
      if (!SALE_VALUE_MODES.includes(dto.saleValueMode)) {
        throw new BadRequestException('saleValueMode is exact_and_estimated or exact_only');
      }
      next.saleValueMode = dto.saleValueMode;
    }
    if (dto.personAttribution !== undefined) next.personAttribution = dto.personAttribution === true;
    if (dto.personAttributionDays !== undefined) {
      const n = Number(dto.personAttributionDays);
      if (!(n >= PERSON_ATTRIBUTION_DAYS_RANGE[0] && n <= PERSON_ATTRIBUTION_DAYS_RANGE[1])) {
        throw new BadRequestException('personAttributionDays is 7 to 365');
      }
      next.personAttributionDays = readPersonAttributionDays(n);
    }
    if (dto.extraIdentifiers !== undefined) next.extraIdentifiers = dto.extraIdentifiers === true;
    if (dto.ctwaHashedFallback !== undefined) next.ctwaHashedFallback = dto.ctwaHashedFallback === true;
    if (dto.ctwaPageId !== undefined) {
      const id = clean(dto.ctwaPageId);
      if (id && !/^\d{6,20}$/.test(id)) {
        throw new BadRequestException('Facebook Page ID is digits only');
      }
      next.ctwaPageId = id;
    }
    if (next.ctwaHashedFallback && !next.ctwaPageId) {
      throw new BadRequestException('Add the Facebook Page ID before reporting ad chats without a click id');
    }
    // Only when this request turns it on or changes the dataset: an org that never set CAPI up
    // (enabled reads true by default) can still save its other settings.
    if (next.enabled && !next.datasetId && (dto.enabled === true || dto.datasetId !== undefined)) {
      throw new BadRequestException('Add the Dataset ID before turning on the Conversions API');
    }
    const token = nextSecret(savedToken, dto.whatsappAccessToken);
    await this.setMetadataKey(organizationId, 'capi', {
      ...next,
      currency: savedCurrency,
      ...(token ? { [CAPI_WHATSAPP_TOKEN_FIELD]: token } : {}),
    });
    const ctwaChanged =
      next.datasetId !== current.datasetId ||
      next.messagingDatasetId !== current.messagingDatasetId ||
      next.whatsappDatasetId !== current.whatsappDatasetId ||
      next.wabaId !== current.wabaId ||
      token !== savedToken;
    if (ctwaChanged) await this.unblock(organizationId);
    return this.getStatus(organizationId);
  }

  /**
   * Blocked (setup-error) events become sendable again after a settings change, or after a send on
   * their channel works (the owner fixed it in Meta, nothing changed here). resetFailed also gives
   * plain failed events (gave up after MAX_ATTEMPTS) a fresh set of attempts. channel limits it to
   * one channel's events.
   */
  private async unblock(organizationId: string, resetFailed = false, channel?: CapiChannel) {
    await this.db.db
      .update(metaCapiEvents)
      .set({ status: 'failed', attempts: 0, updatedAt: new Date() })
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          inArray(metaCapiEvents.status, resetFailed ? ['failed', BLOCKED] : [BLOCKED]),
          channel ? eq(metaCapiEvents.channel, channel) : undefined,
        ),
      );
  }

  /**
   * "Find WhatsApp dataset": reads the WABA's dataset (creates it when there is none) with the
   * WhatsApp token, or the main token when no separate one is saved, and saves its id.
   */
  async findWhatsappDataset(organizationId: string) {
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Save the Meta Ads connection first');
    const settings = this.settingsOf(conn);
    if (!settings.wabaId) {
      throw new BadRequestException('Add the WhatsApp Business Account ID first');
    }
    const route = await this.resolveCapiToken(organizationId, 'ctwa', conn);
    const token = route.accessToken;
    if (!token) throw new BadRequestException('Save the access token first');
    const tokenSource = route.tokenSource;

    const call = async (create: boolean) => {
      try {
        return datasetIdFromResponse(await this.graph.wabaDataset(settings.wabaId!, token, create));
      } catch (err: any) {
        const e = err as MetaGraphError;
        if (e?.code === 200 || e?.code === 10 || /permission/i.test(String(e?.message || ''))) {
          throw new BadRequestException(
            `Meta refused access to the WhatsApp Business Account's dataset. ${PERMISSION_HELP} (Meta: ${e.message})`,
          );
        }
        // GET may answer with an error when the WABA has no dataset yet: then try to create one.
        if (!create) return null;
        throw new BadRequestException(`Could not read or create the WhatsApp dataset: ${e?.message || err}`);
      }
    };

    let datasetId = await call(false);
    let created = false;
    if (!datasetId) {
      datasetId = await call(true);
      created = !!datasetId;
    }
    if (!datasetId) throw new BadRequestException('Meta did not return a dataset for this WhatsApp Business Account');

    await this.updateSettings(organizationId, { whatsappDatasetId: datasetId });
    // Same dataset id as before still means the owner fixed something: let blocked events go again.
    await this.unblock(organizationId);
    return { datasetId, created, tokenSource, status: await this.getStatus(organizationId) };
  }

  /**
   * Ad leads with milestones that could still be sent (anything touched in the last 7 days), or, for
   * health and dry runs, touched in the last `windowDays`. With personAttribution on, a lead without
   * its own click reports with its person's click (meta_signal_attribution, kind linked); with
   * ctwaHashedFallback on, a WhatsApp ad chat without a click id reports by hashed phone + Page id.
   */
  private async loadRows(
    organizationId: string,
    settings?: CapiSettings,
    opts: CapiLoadOptions = {},
  ): Promise<CapiLeadRow[]> {
    const windowDays = Math.max(1, Math.min(400, opts.windowDays ?? 7));
    const person = settings?.personAttribution === true;
    const hashed = settings?.ctwaHashedFallback === true && !!settings?.ctwaPageId;
    const ledger = settings?.salesLedgerPurchases === true;
    const onlyLeads = opts.leadIds?.length ? sql`and l.id in ${opts.leadIds}` : sql``;
    const query = sql`
      ${funnelCte(organizationId)},
      att_all as (
        select a.lead_id, 0 as prio, null::uuid as origin_lead_id, null::text as link_rule, false as hashed,
          a.id as att_id, a.source, a.meta_lead_id,
          nullif(a.raw_payload->>'ctwa_clid', '') as ctwa_clid, a.created_time, a.metadata as att_meta,
          a.quality_flags as att_flags, a.organization_id
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.lead_id is not null
          and a.created_time is not null and ${SENDABLE_ATTRIBUTION_SQL}
        ${
          person
            ? sql`union all
        select s.lead_id, 1, s.origin_lead_id, s.rule, ${CLICKLESS_CTWA_SQL},
          a.id, a.source, a.meta_lead_id, nullif(a.raw_payload->>'ctwa_clid', ''), a.created_time, a.metadata,
          a.quality_flags, a.organization_id
        from meta_signal_attribution s join meta_ad_attributions a on a.id = s.origin_attribution_id
        where s.organization_id = ${organizationId} and s.kind = 'linked' and a.organization_id = ${organizationId}
          and a.created_time is not null`
            : sql``
        }
        ${
          hashed
            ? sql`union all
        select a.lead_id, 2, null::uuid, null::text, true,
          a.id, a.source, a.meta_lead_id, null, a.created_time, a.metadata, a.quality_flags, a.organization_id
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.lead_id is not null and a.created_time is not null
          and ${CLICKLESS_CTWA_SQL}`
            : sql``
        }
      ),
      att as (
        select distinct on (a.lead_id) a.lead_id, a.source, a.meta_lead_id, a.ctwa_clid, a.created_time,
          a.att_meta, a.att_flags, a.origin_lead_id, a.link_rule, a.hashed,
          exists (select 1 from meta_ad_attributions o
            where o.organization_id = a.organization_id and o.lead_id = a.lead_id and o.id <> a.att_id
              and o.source = 'lead_ads'
              and coalesce(o.quality_flags->>'duplicate', '') <> 'true') as has_first_form
        from att_all a
        order by a.lead_id, a.prio, a.created_time desc
      ),
      cand as (
        select att.lead_id, att.source, att.meta_lead_id, att.ctwa_clid, att.created_time, att.att_meta,
          att.att_flags, att.has_first_form, att.origin_lead_id, att.link_rule, att.hashed,
          l.phone, l.email, l.name, f.qualified_at, f.first_visit_at, f.won_at, f.sale_value,
          case when cs.kind = 'lost' then coalesce(
            (select max(la.created_at) from lead_activities la
              where la.lead_id = l.id and la.type = 'stage_change'), l.updated_at) end as lost_at,
          (select max(p.updated_at) from proforma_invoices p
            where p.lead_id = l.id and p.organization_id = ${organizationId}
              and p.kind = 'proforma' and p.deleted_at is null) as pi_at,
          ${
            ledger
              ? sql`(select max(greatest(sl.created_at, sl.updated_at)) from sales sl
            where sl.lead_id = l.id and sl.organization_id = ${organizationId})`
              : sql`null::timestamptz`
          } as sale_at,
          (select sc.hot_at from meta_ad_lead_scores sc where sc.lead_id = l.id) as hot_at,
          -- The lead's chat since the ad touch, for "no reply" (auto-replies from the customer side left out).
          case when l.conversation_id is null then null else (
            select count(*) from messages m
            where m.conversation_id = l.conversation_id and m.organization_id = ${organizationId}
              and m.sender_type = 'customer' and m.is_internal = false and m.deleted_at is null
              and coalesce(m.metadata->>'isAutoReply', '') <> 'true'
              and m.created_at >= att.created_time - interval '5 minutes') end as customer_msgs,
          case when l.conversation_id is null then null else (
            select count(*) from messages m
            where m.conversation_id = l.conversation_id and m.organization_id = ${organizationId}
              and m.sender_type in ('ai', 'user') and m.is_internal = false and m.deleted_at is null
              and m.created_at >= att.created_time - interval '5 minutes') end as our_msgs,
          -- Confirmed not on WhatsApp: the tagger's chat label, or WhatsApp's own "does not exist".
          coalesce((
            select exists (select 1 from jsonb_array_elements_text(coalesce(c.labels, '[]'::jsonb)) lbl
                where lower(lbl) = ${NOT_ON_WHATSAPP_LABEL.toLowerCase()})
              or exists (select 1 from messages m
                where m.conversation_id = c.id and m.organization_id = ${organizationId}
                  and m.sender_type <> 'customer' and m.metadata->>'deliveryStatus' = 'failed'
                  and lower(coalesce(m.metadata->>'deliveryError', '')) like '%does not exist on whatsapp%')
            from conversations c where c.id = l.conversation_id), false) as not_on_wa
        from att
        join funnel f on f.lead_id = att.lead_id
        join leads l on l.id = att.lead_id
        left join lead_stages cs on cs.id = l.stage_id
        where true ${onlyLeads}
      )
      select * from cand
      where greatest(created_time, qualified_at, first_visit_at, won_at, lost_at, pi_at, sale_at, hot_at)
        > now() - make_interval(days => ${windowDays})`;
    // meta_signal_attribution and sales have row-level security: read them with the org set.
    const result =
      person || ledger
        ? await withOrg(this.db.db as any, organizationId, (tx) => tx.execute(query))
        : await this.db.db.execute(query);
    const d = (v: unknown) => (v ? new Date(v as string) : null);
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return rowsOf<Record<string, unknown>>(result).map((r) => {
      const meta = (r.att_meta || {}) as Record<string, any>;
      const m = meta.messaging || null;
      const w = meta.web || null;
      const isHashed = r.hashed === true && hashed && !r.ctwa_clid;
      return {
        leadId: String(r.lead_id),
        source: String(r.source),
        metaLeadId: (r.meta_lead_id as string) || null,
        ctwaClid: (r.ctwa_clid as string) || null,
        phone: (r.phone as string) || null,
        email: (r.email as string) || null,
        name: (r.name as string) || null,
        createdTime: d(r.created_time),
        qualifiedAt: d(r.qualified_at),
        firstVisitAt: d(r.first_visit_at),
        wonAt: d(r.won_at),
        lostAt: d(r.lost_at),
        hotAt: d(r.hot_at),
        customerMessages: r.customer_msgs == null ? null : Number(r.customer_msgs),
        ourMessages: r.our_msgs == null ? null : Number(r.our_msgs),
        notOnWhatsapp: r.not_on_wa === true,
        saleValue: r.sale_value == null ? null : Number(r.sale_value),
        messaging:
          m && text(m.pageId) && text(m.userId) && (m.channel === 'messenger' || m.channel === 'instagram')
            ? { channel: m.channel, pageId: text(m.pageId)!, userId: text(m.userId)! }
            : null,
        web: w
          ? {
              fbc: text(w.fbc),
              fbp: text(w.fbp),
              userAgent: text(w.userAgent),
              ip: text(w.ip),
              url: text(w.url),
              // M5: browser pixel Lead id and the page's pixel consent.
              leadEventId: text(w.leadEventId),
              consent: w.consent === 'granted' || w.consent === 'denied' ? w.consent : null,
            }
          : null,
        linked: r.origin_lead_id
          ? { originLeadId: r.origin_lead_id as string, rule: (r.link_rule as PersonLinkRule) || 'same_phone' }
          : null,
        ctwaHashed: isHashed && settings?.ctwaPageId ? { pageId: settings.ctwaPageId } : null,
        // quality_flags = what the lead-form intake saved; has_first_form = the lead has another
        // form submission that was not a repeat, so its Lead event still goes out.
        quality: capiLeadQuality(meta, r.att_flags as Record<string, any> | null, r.has_first_form === true),
      };
    });
  }

  /**
   * Sales-ledger sales of these leads (modules/sales, read inside withOrg). A sale from a proforma
   * carries its PI chain's first id as the order key, so it is the same order as the PI's events.
   */
  private async loadSales(organizationId: string, leadIds: string[]): Promise<CapiSaleRow[]> {
    if (!leadIds.length) return [];
    const rows = await withOrg(this.db.db as any, organizationId, async (tx) =>
      rowsOf<Record<string, any>>(
        await tx.execute(sql`
          with recursive s as (
            select id, lead_id, source, source_id, value, currency, value_standing, status, sale_date, created_at
            from sales where organization_id = ${organizationId} and lead_id in ${leadIds}
          ),
          up as (
            select s.id as sale_id, p.id, p.parent_id, 0 as depth
            from s join proforma_invoices p on s.source = 'proforma' and p.id::text = s.source_id
              and p.organization_id = ${organizationId}
            union all
            select up.sale_id, p.id, p.parent_id, up.depth + 1
            from up join proforma_invoices p on p.id = up.parent_id
            where up.depth < 20
          ),
          root as (select distinct on (sale_id) sale_id, id from up where parent_id is null order by sale_id, depth desc)
          select s.*, root.id as order_key from s left join root on root.sale_id = s.id`),
      ),
    );
    return rows.map((r) => ({
      saleId: String(r.id),
      leadId: String(r.lead_id),
      orderKey: r.order_key ? String(r.order_key) : null,
      value: r.value == null ? null : Number(r.value),
      currency: currencyCode(r.currency),
      standing: (['exact', 'estimated', 'missing'].includes(r.value_standing) ? r.value_standing : 'missing') as CapiSaleRow['standing'],
      status: (r.status || 'booked') as CapiSaleRow['status'],
      at: saleEventTime(
        r.sale_date instanceof Date ? r.sale_date.toISOString().slice(0, 10) : String(r.sale_date),
        new Date(r.created_at),
      ),
    }));
  }

  /**
   * The leads' orders: the newest live version of each proforma invoice chain (a revision keeps
   * the first version's id as the order key, so a revised PI is still the same order), with the
   * first time it was sent, when it became an order (accepted, or fully paid) and its payments.
   */
  private async loadOrders(organizationId: string, leadIds: string[]): Promise<CapiOrderRow[]> {
    if (!leadIds.length) return [];
    const result = await this.db.db.execute(sql`
      with recursive chain as (
        select p.id, p.id as root_id
        from proforma_invoices p
        where p.organization_id = ${organizationId} and p.parent_id is null
          and p.kind = 'proforma' and p.lead_id in ${leadIds}
        union all
        select c.id, ch.root_id
        from proforma_invoices c join chain ch on c.parent_id = ch.id
      ),
      first_sent as (
        select ch.root_id, min(p.sent_at) as sent_at
        from chain ch join proforma_invoices p on p.id = ch.id
        where p.sent_at is not null group by ch.root_id
      ),
      cur as (
        select distinct on (ch.root_id) ch.root_id, p.id, p.lead_id, p.currency, p.grand_total,
          p.received_total, p.accepted_at
        from chain ch join proforma_invoices p on p.id = ch.id
        where p.deleted_at is null and p.lead_id is not null
          and p.status not in ('draft', 'pending_approval', 'cancelled', 'revised', 'rejected')
        order by ch.root_id, p.version desc
      )
      select cur.root_id, cur.lead_id, cur.currency, cur.grand_total, cur.received_total,
        cur.accepted_at, fs.sent_at,
        (select max(pp.created_at) from proforma_payments pp
          where pp.proforma_id = cur.id and pp.deleted_at is null) as last_payment_at,
        (select coalesce(json_agg(json_build_object('id', pp.id, 'amount', pp.amount, 'at', pp.created_at)
            order by pp.created_at), '[]'::json)
          from proforma_payments pp
          where pp.proforma_id = cur.id and pp.deleted_at is null) as payments
      from cur left join first_sent fs on fs.root_id = cur.root_id`);
    const d = (v: unknown) => (v ? new Date(v as string) : null);
    return (result as unknown as Array<Record<string, any>>).map((r) => {
      const grandTotal = Number(r.grand_total || 0);
      const fullyPaid = grandTotal > 0 && Number(r.received_total || 0) >= grandTotal;
      const payments = (typeof r.payments === 'string' ? JSON.parse(r.payments) : r.payments || []) as Array<
        Record<string, any>
      >;
      return {
        leadId: String(r.lead_id),
        orderKey: String(r.root_id),
        currency: currencyCode(r.currency),
        grandTotal,
        sentAt: d(r.sent_at),
        // Paid in full without a recorded accept is an order too.
        orderAt: d(r.accepted_at) || (fullyPaid ? d(r.last_payment_at) : null),
        payments: payments
          .map((p) => ({ id: String(p.id), amount: Number(p.amount || 0), at: new Date(p.at) }))
          .filter((p) => p.amount > 0 && !Number.isNaN(p.at.getTime())),
      };
    });
  }

  /**
   * Candidates minus those already sent (or given up on after MAX_ATTEMPTS), minus leads whose
   * latest stage write is a Brain History `undo` row (the move the funnel saw was reverted; WS-M).
   */
  private async pending(
    organizationId: string,
    settings: CapiSettings,
    opts: CapiLoadOptions & { audit?: boolean } = {},
  ): Promise<CapiCandidate[]> {
    const { candidates, done } = await this.evaluate(organizationId, settings, opts);
    const skip = new Set(
      done
        .filter((r) => r.status === 'sent' || r.status === BLOCKED || r.attempts >= MAX_ATTEMPTS)
        .map((r) => `${r.leadId}:${r.channel}:${r.milestone}`),
    );
    // A ledger sale already sent from any lead (re-linked, merged) is never sent again.
    const sentSales = new Set(done.filter((r) => r.saleId && r.status === 'sent').map((r) => r.saleId as string));
    return candidates.filter(
      (c) =>
        !c.notSendable &&
        !skip.has(`${c.leadId}:${c.channel}:${c.milestone}`) &&
        // A linked lead's stage the clicking lead already reported is the same signal: not again.
        !(c.originLeadId && skip.has(`${c.originLeadId}:${c.channel}:${c.milestone}`)) &&
        !(c.saleId && sentSales.has(c.saleId)),
    );
  }

  /**
   * Every candidate of the window (audit = also those that cannot go, with the reason) and the
   * dedupe rows of their leads, origin leads and sales. Shared by sending, health and dry runs.
   */
  async evaluate(
    organizationId: string,
    settings: CapiSettings,
    opts: CapiLoadOptions & { audit?: boolean } = {},
  ): Promise<{
    rows: CapiLeadRow[];
    candidates: CapiCandidate[];
    sales: CapiSaleRow[];
    done: Array<{
      leadId: string;
      channel: string;
      milestone: string;
      status: string;
      attempts: number;
      saleId: string | null;
      value: string | null;
      error: string | null;
      matchKeys: string[];
      sentAt: Date | null;
    }>;
  }> {
    const rows = await this.loadRows(organizationId, settings, opts);
    if (!rows.length) return { rows, candidates: [], sales: [], done: [] };
    const leadIds = [...new Set(rows.map((r) => r.leadId))];
    const originIds = [...new Set(rows.map((r) => r.linked?.originLeadId).filter(Boolean) as string[])];
    const sales = settings.salesLedgerPurchases ? await this.loadSales(organizationId, leadIds) : [];
    const saleIds = sales.map((x) => x.saleId);
    const done = await this.db.db
      .select({
        leadId: metaCapiEvents.leadId,
        channel: metaCapiEvents.channel,
        milestone: metaCapiEvents.milestone,
        status: metaCapiEvents.status,
        attempts: metaCapiEvents.attempts,
        saleId: metaCapiEvents.saleId,
        value: metaCapiEvents.value,
        error: metaCapiEvents.error,
        matchKeys: metaCapiEvents.matchKeys,
        sentAt: metaCapiEvents.sentAt,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          saleIds.length
            ? sql`(${inArray(metaCapiEvents.leadId, [...leadIds, ...originIds])} or ${inArray(metaCapiEvents.saleId, saleIds)})`
            : inArray(metaCapiEvents.leadId, [...leadIds, ...originIds]),
        ),
      );
    // The once-per-lead won Purchase already went out: the lead's first PI is the same sale.
    const legacyPurchase = new Set(
      done.filter((r) => r.milestone === 'purchase' && r.status === 'sent').map((r) => r.leadId),
    );
    for (const r of rows) r.legacyPurchaseSent = legacyPurchase.has(r.leadId);
    const all = buildCapiCandidates(rows, new Date(), {
      orders: await this.loadOrders(organizationId, leadIds),
      sales,
      toggles: settings,
      audit: opts.audit === true,
    });
    if (!all.length) return { rows, candidates: [], sales, done };
    const candidates = dropUndoneStageLeads(
      all,
      await this.latestStageWriteTypes(organizationId, [...new Set(all.map((c) => c.leadId))]),
    );
    return { rows, candidates, sales, done };
  }

  /** `lead_activities.type` of the newest `stage_change` / `undo` row per lead (missing = never moved). */
  private async latestStageWriteTypes(
    organizationId: string,
    leadIds: string[],
  ): Promise<Map<string, string>> {
    if (!leadIds.length) return new Map();
    const rows = await this.db.db.execute(sql`
      select distinct on (a.lead_id) a.lead_id, a.type
      from lead_activities a
      where a.organization_id = ${organizationId}
        and a.lead_id in ${leadIds}
        and a.type in ('stage_change', 'undo')
      order by a.lead_id, a.created_at desc`);
    return new Map(
      (rows as unknown as Array<{ lead_id: string; type: string }>).map((r) => [String(r.lead_id), String(r.type)]),
    );
  }

  private async record(
    organizationId: string,
    c: CapiCandidate,
    error: string | null,
    blocked = false,
    event?: Record<string, any> | null,
  ) {
    const now = new Date();
    const status = error ? (blocked ? BLOCKED : 'failed') : 'sent';
    const extra = {
      saleId: c.saleId || null,
      originLeadId: c.originLeadId || null,
      eventId: event?.event_id ? String(event.event_id).slice(0, 160) : null,
      valueStanding: c.valueStanding || null,
      matchKeys: matchKeysOf(event),
    };
    await this.db.db
      .insert(metaCapiEvents)
      .values({
        organizationId,
        leadId: c.leadId,
        channel: c.channel,
        milestone: c.milestone,
        eventName: c.eventName,
        eventTime: c.eventTime,
        value: c.value != null ? String(c.value) : null,
        currency: c.value != null ? c.currency || null : null,
        status,
        attempts: 1,
        error,
        sentAt: error ? null : now,
        ...extra,
      })
      .onConflictDoUpdate({
        target: [
          metaCapiEvents.organizationId,
          metaCapiEvents.leadId,
          metaCapiEvents.channel,
          metaCapiEvents.milestone,
        ],
        set: {
          eventName: c.eventName,
          eventTime: c.eventTime,
          value: c.value != null ? String(c.value) : null,
          currency: c.value != null ? c.currency || null : null,
          status,
          attempts: sql`${metaCapiEvents.attempts} + 1`,
          error,
          sentAt: error ? null : now,
          updatedAt: now,
          ...extra,
        },
      });
  }

  /**
   * Send every pending event. A batch Meta rejects is retried one event at a time so one bad lead
   * doesn't block the rest. dryRun returns what would be sent without calling Meta.
   */
  async sendPending(
    organizationId: string,
    opts: {
      dryRun?: boolean;
      manual?: boolean;
      resendFailed?: boolean;
      /** realtime = queued by a CRM change; its summary is kept apart from the hourly run's. */
      trigger?: 'realtime' | 'sync' | 'manual' | 'catch_up';
      /** M0 catch-up: at most this many events in this run (the rest go next run). */
      maxEvents?: number;
    } = {},
  ) {
    const conn = await this.connection(organizationId);
    const settings = this.settingsOf(conn);
    if (!opts.dryRun) {
      if (!settings.enabled && !opts.manual) return { skipped: 'off' as const };
      if (!conn?.accessToken || !settings.datasetId) {
        throw new BadRequestException('Save the access token and Dataset ID first');
      }
      if (opts.resendFailed) await this.unblock(organizationId, true);
    }
    // M0: person links, "ad chat, click unknown" marks and recovered click ids are current before
    // the candidates are read. Never blocks the send.
    if (this.signals) {
      await this.signals
        .refresh(organizationId, {
          personAttribution: settings.personAttribution,
          personAttributionDays: settings.personAttributionDays,
          days: 30,
        })
        .catch((err) => this.logger.warn(`Meta signal links not refreshed: ${err?.message || err}`));
      if (!opts.dryRun) {
        await this.signals
          .recoverClickIds(organizationId, 8)
          .catch((err) => this.logger.warn(`Meta click ids not recovered: ${err?.message || err}`));
      }
    }

    let pending = await this.pending(organizationId, settings);
    if (opts.maxEvents && pending.length > opts.maxEvents) {
      pending = [...pending].sort((a, b) => b.eventTime.getTime() - a.eventTime.getTime()).slice(0, opts.maxEvents);
    }
    const sendable: Array<{ c: CapiCandidate; event: Record<string, any> }> = [];
    let noWaba = 0;
    let notSendable = 0;
    for (const c of pending) {
      // A value without its own currency (won lead without a PI) goes out in the org's currency.
      if (c.value != null && !c.currency) c.currency = settings.currency;
      const event = buildCapiEvent(c, settings, { organizationId });
      if (event) sendable.push({ c, event });
      else if (c.channel === 'ctwa') noWaba += 1;
      else notSendable += 1;
    }

    if (opts.dryRun) {
      return {
        dryRun: true,
        pending: sendable.length,
        skippedNoWabaId: noWaba,
        events: sendable.slice(0, 50).map(({ c }) => ({
          leadId: c.leadId,
          channel: c.channel,
          eventName: c.eventName,
          eventTime: c.eventTime.toISOString(),
          value: c.value,
          currency: c.value != null ? c.currency || settings.currency : null,
        })),
      };
    }

    let sent = 0;
    let failed = 0;
    let blocked = 0;
    let setupIssue: CapiSetupIssue | null = null;
    // Each channel may go to its own dataset with its own token (lead forms, WhatsApp, Page / IG, website).
    for (const channel of CAPI_CHANNELS) {
      const items = sendable.filter((x) => x.c.channel === channel);
      if (!items.length) continue;
      const route = await this.resolveCapiToken(organizationId, channel, conn);
      if (!route.datasetId || !route.accessToken) {
        notSendable += items.length;
        continue;
      }
      const r = await this.sendChannel(organizationId, channel, route.datasetId, route.accessToken, items);
      sent += r.sent;
      failed += r.failed;
      blocked += r.blocked;
      setupIssue = setupIssue || r.setupIssue;
    }

    const summary = {
      at: new Date().toISOString(),
      sent,
      failed,
      blocked,
      setupIssue: setupIssue ? CAPI_SETUP_ISSUE_TEXT[setupIssue] : null,
      skippedNoWabaId: noWaba,
      skippedNotSendable: notSendable,
      trigger: opts.trigger || (opts.manual ? 'manual' : 'sync'),
    };
    // A real-time run with nothing to say doesn't overwrite the last run that did something.
    if (opts.trigger === 'realtime') {
      if (sent || failed || blocked) await this.setMetadataKey(organizationId, 'capiLastRealtimeRun', summary);
    } else {
      await this.setMetadataKey(organizationId, 'capiLastRun', summary);
    }
    if (failed || blocked) {
      this.logger.warn(`Meta CAPI org ${organizationId}: ${sent} sent, ${failed} failed, ${blocked} blocked`);
    }
    return summary;
  }

  /**
   * One channel's events in batches. A batch Meta rejects is retried one event at a time so one
   * bad lead doesn't block the rest. A setup error (no WhatsApp dataset, missing permission) marks
   * the event and the rest of the channel blocked without more calls: every one would fail the same.
   */
  private async sendChannel(
    organizationId: string,
    channel: CapiChannel,
    datasetId: string,
    accessToken: string,
    items: Array<{ c: CapiCandidate; event: Record<string, any> }>,
  ) {
    let sent = 0;
    let failed = 0;
    let blocked = 0;
    let setupIssue: CapiSetupIssue | null = null;
    const text = (err: any) => String(err?.message || err).slice(0, 1000);
    const blockRest = async (from: number) => {
      for (const { c } of items.slice(from)) {
        await this.record(organizationId, c, capiSetupErrorText(setupIssue!, null), true);
        blocked += 1;
      }
    };
    for (let i = 0; i < items.length; i += BATCH) {
      const chunk = items.slice(i, i + BATCH);
      try {
        await this.graph.postCapiEvents(datasetId, accessToken, capiRequestBody(chunk.map((x) => x.event)));
        for (const { c, event } of chunk) await this.record(organizationId, c, null, false, event);
        sent += chunk.length;
        continue;
      } catch (batchErr: any) {
        const issue = classifyCapiError(channel, batchErr);
        if (issue) {
          setupIssue = issue;
          await this.record(organizationId, chunk[0].c, capiSetupErrorText(issue, batchErr?.message), true);
          blocked += 1;
          await blockRest(i + 1);
          return { sent, failed, blocked, setupIssue };
        }
        if (chunk.length === 1) {
          await this.record(organizationId, chunk[0].c, text(batchErr));
          failed += 1;
          continue;
        }
      }
      for (let j = 0; j < chunk.length; j += 1) {
        const { c, event } = chunk[j];
        try {
          await this.graph.postCapiEvents(datasetId, accessToken, capiRequestBody([event]));
          await this.record(organizationId, c, null, false, event);
          sent += 1;
        } catch (err: any) {
          const issue = classifyCapiError(channel, err);
          if (issue) {
            setupIssue = issue;
            await this.record(organizationId, c, capiSetupErrorText(issue, err?.message), true);
            blocked += 1;
            await blockRest(i + j + 1);
            return { sent, failed, blocked, setupIssue };
          }
          await this.record(organizationId, c, text(err));
          failed += 1;
        }
      }
    }
    // A send on this channel worked, so its setup is fine now (e.g. the dataset was linked to the
    // WABA in Events Manager): earlier blocked events of this channel go out on the next run.
    if (sent > 0) await this.unblock(organizationId, false, channel);
    return { sent, failed, blocked, setupIssue };
  }

  /**
   * One "Lead" event for the newest form lead, tagged with the test event code so it shows only
   * under Events Manager → Test events (Meta never uses test events for ads).
   */
  async sendTest(organizationId: string) {
    const conn = await this.connection(organizationId);
    const settings = this.settingsOf(conn);
    const route = await this.resolveCapiToken(organizationId, 'lead_ads', conn);
    if (!conn || !route.accessToken || !route.datasetId) {
      throw new BadRequestException('Save the access token and Dataset ID first');
    }
    if (!settings.testEventCode) {
      throw new BadRequestException('Add the test event code from Events Manager → Test events');
    }
    const [att] = await this.db.db
      .select({
        leadId: metaAdAttributions.leadId,
        metaLeadId: metaAdAttributions.metaLeadId,
        phone: metaAdAttributions.phone,
      })
      .from(metaAdAttributions)
      .where(
        and(
          eq(metaAdAttributions.organizationId, organizationId),
          eq(metaAdAttributions.source, 'lead_ads'),
          sql`${metaAdAttributions.metaLeadId} ~ '^[0-9]{15,17}$'`,
        ),
      )
      .orderBy(desc(metaAdAttributions.createdTime))
      .limit(1);
    if (!att) throw new BadRequestException('No Meta form lead synced yet to test with');
    const event = buildCapiEvent(
      {
        leadId: att.leadId || 'test',
        channel: 'lead_ads',
        milestone: 'lead',
        eventName: CAPI_EVENT_NAMES.lead_ads.lead!,
        eventTime: new Date(),
        metaLeadId: att.metaLeadId,
        ctwaClid: null,
        phone: att.phone,
        value: null,
      },
      settings,
    )!;
    event.event_id = `test:${Date.now()}`;
    const res = await this.graph.postCapiEvents(
      route.datasetId,
      route.accessToken,
      capiRequestBody([event], settings.testEventCode),
    );
    return { ok: true, eventsReceived: res.events_received ?? 0, fbtraceId: res.fbtrace_id || null };
  }
}
