import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { metaAdAttributions, metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import {
  META_CAPI_SIGNAL_EVENT,
  META_WEB_CLICK_EVENT,
  type MetaCapiSignalEvent,
  type MetaWebClickEvent,
} from '../../shared/events/meta-capi.event.js';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { MetaAdsSyncService } from './meta-ads-sync.service.js';
import { capiRealtimeJobId, CAPI_REALTIME_DELAY_MS, readCapiSettings } from './meta-capi.util.js';

/** Job name on the meta-ads-sync queue: one delayed Conversions API send for an org. */
export const CAPI_SEND_JOB = 'capi-org';
const SETTINGS_TTL_MS = 60_000;
/** Outcomes that may belong to an ad-clicking person on another lead (M0 person attribution). */
const PERSON_REASONS: ReadonlySet<string> = new Set(['sale_recorded', 'stage_changed', 'visit_form', 'proforma_accepted', 'payment_added']);

/**
 * Conversions API in real time: CRM moments (new ad lead, stage move, slip linked to the lead, PI sent /
 * accepted, payment) queue ONE delayed send per org and time window, which runs the same
 * `MetaCapiService.sendPending` as the hourly sync (same builders, same dedupe table). So Meta
 * hears about a qualified lead or an order within about a minute, and nothing is sent twice.
 * Never throws into the caller.
 */
@Injectable()
export class MetaCapiRealtimeService {
  private readonly logger = new Logger(MetaCapiRealtimeService.name);
  private readonly on = new Map<string, { at: number; value: boolean; person: boolean }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly sync: MetaAdsSyncService,
    @Optional() @InjectQueue('meta-ads-sync') private readonly queue?: Queue,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  /** CAPI on + "send in real time" on for the org (cached for a minute). */
  private async realtimeOn(organizationId: string): Promise<boolean> {
    return (await this.realtimeState(organizationId)).value;
  }

  /** On / off plus M0 person attribution (a lead without its own click may still report). */
  private async realtimeState(organizationId: string): Promise<{ value: boolean; person: boolean }> {
    const hit = this.on.get(organizationId);
    if (hit && Date.now() - hit.at < SETTINGS_TTL_MS) return hit;
    const [conn] = await this.db.db
      .select({ metadata: metaAdsConnections.metadata, accessToken: metaAdsConnections.accessToken })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const s = readCapiSettings(conn?.metadata as Record<string, any>);
    // Same token rule as MetaCapiService: "Connect Meta" first, the pasted token as fallback.
    const token = conn
      ? ((await this.tokens?.tokenOr(organizationId, 'dataset', conn.accessToken)) ?? conn.accessToken)
      : null;
    const value = !!token && s.enabled && s.realtime && !!s.datasetId;
    const state = { at: Date.now(), value, person: s.personAttribution };
    if (this.on.size > 5000) this.on.clear();
    this.on.set(organizationId, state);
    return state;
  }

  /** Settings changed: the next signal reads them again. */
  forget(organizationId: string) {
    this.on.delete(organizationId);
  }

  private async isAdLead(organizationId: string, leadId: string): Promise<boolean> {
    const [row] = await this.db.db
      .select({ id: metaAdAttributions.id })
      .from(metaAdAttributions)
      .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.leadId, leadId)))
      .limit(1);
    if (row) return true;
    // A lead already linked to its person's click (meta_signal_attribution, row-level security).
    const linked = await withOrg(this.db.db as any, organizationId, (tx) =>
      tx.execute(sql`select 1 from meta_signal_attribution
        where organization_id = ${organizationId} and lead_id = ${leadId} and kind = 'linked' limit 1`),
    ).catch(() => []);
    return rowsOf(linked).length > 0;
  }

  /** Queue one send for the org; signals inside the same window share it (BullMQ drops the repeat id). */
  async signal(e: MetaCapiSignalEvent): Promise<{ queued: boolean; reason?: string }> {
    try {
      if (!e?.organizationId) return { queued: false, reason: 'no_org' };
      if (!this.queue || process.env.DISABLE_BACKGROUND_WORKERS === 'true') {
        return { queued: false, reason: 'workers_off' };
      }
      const state = await this.realtimeState(e.organizationId);
      if (!state.value) return { queued: false, reason: 'off' };
      // M0: a sale or stage on another lead of an ad-clicking person reports with that click; the
      // send rebuilds the person links first, so it is queued even before a link row exists.
      const personOutcome = state.person && PERSON_REASONS.has(e.reason);
      if (e.leadId && !personOutcome && !(await this.isAdLead(e.organizationId, e.leadId))) {
        return { queued: false, reason: 'not_ad_lead' };
      }
      await this.queue.add(
        CAPI_SEND_JOB,
        { organizationId: e.organizationId, reason: e.reason },
        {
          jobId: capiRealtimeJobId(e.organizationId, Date.now()),
          delay: CAPI_REALTIME_DELAY_MS,
          removeOnComplete: true,
          removeOnFail: 50,
        },
      );
      return { queued: true };
    } catch (err: any) {
      this.logger.warn(`Meta CAPI signal (${e?.reason}) not queued: ${err?.message || err}`);
      return { queued: false, reason: 'error' };
    }
  }

  @OnEvent(META_CAPI_SIGNAL_EVENT, { async: true })
  async onSignal(e: MetaCapiSignalEvent) {
    await this.signal(e);
  }

  /** Every lead create path raises 'lead.created'; the ad attribution may land a moment later. */
  @OnEvent('lead.created', { async: true })
  async onLeadCreated(e: { organizationId?: string; leadId?: string }) {
    if (!e?.organizationId || !e.leadId) return;
    await this.signal({ organizationId: e.organizationId, leadId: e.leadId, reason: 'lead_created' });
  }

  /** Site form / catalog visit that came from an ad click: keep the click ids on the lead. */
  @OnEvent(META_WEB_CLICK_EVENT, { async: true })
  async onWebClick(e: MetaWebClickEvent) {
    try {
      const saved = await this.sync.upsertWebsiteAttribution(e);
      if (saved?.leadId) {
        await this.signal({ organizationId: e.organizationId, reason: 'attribution' });
      }
    } catch (err: any) {
      this.logger.warn(`Meta website attribution not saved: ${err?.message || err}`);
    }
  }
}
