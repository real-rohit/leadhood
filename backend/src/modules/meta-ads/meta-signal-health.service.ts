import { BadRequestException, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  metaAdAttributions,
  metaCapiEvents,
} from '../../core/database/schema/meta_ads.js';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';
import { MetaCapiService } from './meta-capi.service.js';
import {
  buildCapiEvent,
  milestoneKind,
  type CapiCandidate,
  type CapiSettings,
} from './meta-capi.util.js';
import { MetaSignalAttributionService } from './meta-signal-attribution.service.js';
import {
  CATCH_UP_MAX_EVENTS,
  matchKeysOf,
  matchStrength,
  signalGrid,
  SIGNAL_REASON_TEXT,
  type MatchStrength,
  type SignalOutcome,
  type SignalReason,
  type SignalStage,
} from './meta-signals.util.js';

type DoneRow = Awaited<ReturnType<MetaCapiService['evaluate']>>['done'][number];

const STAGES: ReadonlySet<string> = new Set([
  'lead',
  'qualified',
  'visit',
  'purchase',
  'checkout',
  'payment',
  'lost',
  'high_intent',
]);

/**
 * Package M0: what Meta was told, per channel and stage, and what it was not told and why.
 * - health: the grid for the Meta settings page (eligible / sent / pending / blocked / not sendable
 *   with the reason), last errors, value sent, estimated match strength per channel, ad chats without
 *   a click id, sales lost to a missing ad click.
 * - forLead: "what Meta knows about this lead" (no phone, no hashes: only kinds of identifiers).
 * - catchUp: owner-started send of everything still inside Meta's 7-day window, capped.
 * Read-only except catchUp (which only calls MetaCapiService.sendPending).
 */
@Injectable()
export class MetaSignalHealthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly capi: MetaCapiService,
    private readonly attribution: MetaSignalAttributionService,
  ) {}

  /** Classifies audit candidates against the dedupe table (shared by health, the lead view, dry runs). */
  classify(
    candidates: CapiCandidate[],
    done: DoneRow[],
    settings: CapiSettings,
    organizationId: string,
  ): Array<
    SignalOutcome & {
      c: CapiCandidate;
      valueChanged?: boolean;
      matchKeys: string[];
    }
  > {
    const byKey = new Map<string, DoneRow>();
    const bySale = new Map<string, DoneRow>();
    for (const r of done) {
      byKey.set(`${r.leadId}:${r.channel}:${r.milestone}`, r);
      if (r.saleId && r.status === 'sent') bySale.set(r.saleId, r);
    }
    const out: Array<
      SignalOutcome & {
        c: CapiCandidate;
        valueChanged?: boolean;
        matchKeys: string[];
      }
    > = [];
    for (const c of candidates) {
      const stage: SignalStage = milestoneKind(c.milestone);
      if (!STAGES.has(stage)) continue;
      const row =
        byKey.get(`${c.leadId}:${c.channel}:${c.milestone}`) ||
        (c.originLeadId
          ? byKey.get(`${c.originLeadId}:${c.channel}:${c.milestone}`)
          : undefined) ||
        (c.saleId ? bySale.get(c.saleId) : undefined);
      const base = {
        channel: c.channel,
        stage,
        c,
        currency: c.currency || settings.currency,
      };
      if (row?.status === 'sent') {
        const sentValue = row.value == null ? null : Number(row.value);
        // A sale cancelled or changed after it went: Meta keeps what it got (no update exists).
        const now = c.notSendable === 'cancelled' ? 0 : c.value;
        const valueChanged =
          !!c.saleId &&
          sentValue != null &&
          now != null &&
          Math.abs(sentValue - now) > 0.009;
        out.push({
          ...base,
          status: 'sent',
          value: sentValue,
          valueChanged,
          matchKeys: row.matchKeys || [],
        });
        continue;
      }
      if (c.notSendable === 'cancelled') continue; // never sent, then cancelled: not an outcome
      if (c.notSendable) {
        out.push({
          ...base,
          status: 'not_sendable',
          reason: this.unsentReason(c, settings),
          matchKeys: [],
        });
        continue;
      }
      const event = buildCapiEvent(c, settings, { organizationId });
      if (!event) {
        const reason: SignalReason =
          c.channel === 'ctwa' && !settings.wabaId ? 'no_waba' : 'no_click_id';
        out.push({ ...base, status: 'not_sendable', reason, matchKeys: [] });
        continue;
      }
      if (row?.status === 'blocked') {
        out.push({
          ...base,
          status: 'blocked',
          reason: 'setup_blocked',
          matchKeys: matchKeysOf(event),
        });
        continue;
      }
      if (row && row.attempts >= 3) {
        out.push({
          ...base,
          status: 'blocked',
          reason: 'failed',
          matchKeys: matchKeysOf(event),
        });
        continue;
      }
      out.push({
        ...base,
        status: 'pending',
        value: c.value,
        matchKeys: matchKeysOf(event),
      });
    }
    return out;
  }

  /** A click-unknown chat looks "too late" in audit mode when the switch is off: say why plainly. */
  private unsentReason(c: CapiCandidate, settings: CapiSettings): SignalReason {
    if (c.ctwaHashed && !settings.ctwaHashedFallback) return 'no_click_id';
    return c.notSendable as SignalReason;
  }

  private async auditSettings(
    organizationId: string,
  ): Promise<{ real: CapiSettings; audit: CapiSettings }> {
    const real = await this.capi.getSettings(organizationId);
    // Audit loads ad chats without a click id too (their switch decides only whether they are sent).
    const audit: CapiSettings = {
      ...real,
      ctwaHashedFallback: true,
      ctwaPageId: real.ctwaPageId || '0',
    };
    return { real, audit };
  }

  async health(organizationId: string, days = 90) {
    const window = Math.max(7, Math.min(180, Math.round(days) || 90));
    const { real, audit } = await this.auditSettings(organizationId);
    await this.attribution
      .refresh(organizationId, {
        personAttribution: real.personAttribution,
        personAttributionDays: real.personAttributionDays,
        days: window,
      })
      .catch(() => undefined);
    const { candidates, done } = await this.capi.evaluate(
      organizationId,
      audit,
      { windowDays: window, audit: true },
    );
    const outcomes = this.classify(
      this.forReal(candidates, real),
      done,
      real,
      organizationId,
    );
    const since = new Date(Date.now() - 30 * 86400_000);
    const lastErrors = await this.db.db
      .select({
        channel: metaCapiEvents.channel,
        eventName: metaCapiEvents.eventName,
        error: metaCapiEvents.error,
        status: metaCapiEvents.status,
        at: metaCapiEvents.updatedAt,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          inArray(metaCapiEvents.status, ['failed', 'blocked']),
        ),
      )
      .orderBy(desc(metaCapiEvents.updatedAt))
      .limit(20);
    const lastErrorByChannel: Record<string, (typeof lastErrors)[number]> = {};
    for (const e of lastErrors)
      if (!lastErrorByChannel[e.channel]) lastErrorByChannel[e.channel] = e;
    const sentKeys = await this.db.db
      .select({
        channel: metaCapiEvents.channel,
        matchKeys: metaCapiEvents.matchKeys,
        n: sql<number>`count(*)::int`,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          eq(metaCapiEvents.status, 'sent'),
          gte(metaCapiEvents.sentAt, since),
        ),
      )
      .groupBy(metaCapiEvents.channel, metaCapiEvents.matchKeys);
    const strength: Record<
      string,
      Record<MatchStrength | 'not_recorded', number>
    > = {};
    const keyCounts: Record<string, Record<string, number>> = {};
    for (const r of sentKeys) {
      const s = (strength[r.channel] ||= {
        strong: 0,
        good: 0,
        fair: 0,
        weak: 0,
        not_recorded: 0,
      });
      const keys = Array.isArray(r.matchKeys) ? r.matchKeys : [];
      if (!keys.length) s.not_recorded += r.n;
      else s[matchStrength(r.channel, keys)] += r.n;
      const kc = (keyCounts[r.channel] ||= {});
      for (const k of keys) kc[k] = (kc[k] || 0) + r.n;
    }
    // What the next sends would carry (pending events), so a switch shows its effect before any send.
    for (const o of outcomes) {
      if (o.status !== 'pending' || !o.matchKeys.length) continue;
      const p = (strength[`${o.channel}:next`] ||= {
        strong: 0,
        good: 0,
        fair: 0,
        weak: 0,
        not_recorded: 0,
      });
      p[matchStrength(o.channel, o.matchKeys)] += 1;
    }
    return {
      windowDays: window,
      settings: {
        enabled: real.enabled,
        salesLedgerPurchases: real.salesLedgerPurchases,
        saleValueMode: real.saleValueMode,
        personAttribution: real.personAttribution,
        personAttributionDays: real.personAttributionDays,
        extraIdentifiers: real.extraIdentifiers,
        ctwaHashedFallback: real.ctwaHashedFallback,
        sendHighIntent: real.sendHighIntent,
      },
      grid: signalGrid(outcomes),
      reasonText: SIGNAL_REASON_TEXT,
      valueChangedAfterSend: outcomes.filter((o) => o.valueChanged).length,
      lastErrorByChannel,
      matchStrength30Days: strength,
      identifierKinds30Days: keyCounts,
      clickUnknown: await this.clickUnknownCounts(organizationId, window),
      missingAttribution: await this.missingAttribution(
        organizationId,
        window,
        real,
      ),
      metaRules: {
        maxEventAgeDays: 7,
        ctwaWithoutClickIdWindowDays: 7,
        dedupeHours: 48,
        valueCorrection: 'none',
      },
    };
  }

  /** Audit loaded click-unknown chats with a placeholder Page id: they are never sendable while the switch is off. */
  private forReal(
    candidates: CapiCandidate[],
    real: CapiSettings,
  ): CapiCandidate[] {
    if (real.ctwaHashedFallback && real.ctwaPageId) return candidates;
    return candidates.map((c) =>
      c.ctwaHashed ? { ...c, notSendable: c.notSendable || 'no_click_id' } : c,
    );
  }

  private async clickUnknownCounts(organizationId: string, days: number) {
    return withOrg(this.db.db as any, organizationId, async (tx) => {
      const [r] = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select count(*)::int as leads,
            count(*) filter (where exists (select 1 from sales s where s.lead_id = m.lead_id
              and s.organization_id = ${organizationId} and s.status <> 'cancelled'))::int as with_sale
          from meta_signal_attribution m
          where m.organization_id = ${organizationId} and m.kind = 'click_unknown'
            and m.click_at > now() - make_interval(days => ${days})`),
      );
      return {
        leads: Number(r?.leads || 0),
        withSale: Number(r?.with_sale || 0),
      };
    });
  }

  /**
   * Sales and won leads in the window on leads that came from Meta (lead source) but have no ad click
   * on the lead or its person: Meta can never hear about these.
   */
  private async missingAttribution(
    organizationId: string,
    days: number,
    settings: CapiSettings,
  ) {
    return withOrg(this.db.db as any, organizationId, async (tx) => {
      const [r] = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          with s as (
            select sl.id, sl.lead_id, sl.value from sales sl
            where sl.organization_id = ${organizationId} and sl.status <> 'cancelled'
              and sl.sale_date > (now() - make_interval(days => ${days}))::date
          ),
          clicked as (
            select distinct a.lead_id from meta_ad_attributions a where a.organization_id = ${organizationId} and a.lead_id is not null
            union
            select m.lead_id from meta_signal_attribution m where m.organization_id = ${organizationId}
              and (m.kind = 'click_unknown' or ${settings.personAttribution})
          )
          select
            count(*) filter (where s.lead_id is null)::int as unlinked_sales,
            count(*) filter (where s.lead_id is not null and s.lead_id not in (select lead_id from clicked)
              and l.source in ('meta_form', 'meta_ctwa'))::int as meta_source_no_click,
            count(*) filter (where s.lead_id is not null and s.lead_id not in (select lead_id from clicked)
              and coalesce(l.source, '') not in ('meta_form', 'meta_ctwa'))::int as not_from_ads
          from s left join leads l on l.id = s.lead_id`),
      );
      return {
        unlinkedSales: Number(r?.unlinked_sales || 0),
        metaSourceWithoutClick: Number(r?.meta_source_no_click || 0),
        notFromAds: Number(r?.not_from_ads || 0),
      };
    });
  }

  /** "What Meta knows about this lead": the click used, every event with its status, what is waiting and why. */
  async forLead(organizationId: string, leadId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(leadId))
      throw new BadRequestException('leadId must be a lead id');
    const { real, audit } = await this.auditSettings(organizationId);
    const own = await this.db.db
      .select({
        source: metaAdAttributions.source,
        adId: metaAdAttributions.adId,
        adName: metaAdAttributions.adName,
        campaignName: metaAdAttributions.campaignName,
        createdTime: metaAdAttributions.createdTime,
        hasLeadgenId: sql<boolean>`${metaAdAttributions.metaLeadId} ~ '^[0-9]{15,17}$'`,
        hasClickId: sql<boolean>`coalesce(${metaAdAttributions.rawPayload}->>'ctwa_clid', '') <> ''`,
        clickIdRecovered: sql<boolean>`${metaAdAttributions.metadata} ? 'clickIdRecovered'`,
      })
      .from(metaAdAttributions)
      .where(
        and(
          eq(metaAdAttributions.organizationId, organizationId),
          eq(metaAdAttributions.leadId, leadId),
        ),
      )
      .orderBy(desc(metaAdAttributions.createdTime))
      .limit(10);
    const link = await this.attribution.forLead(organizationId, leadId);
    const events = await this.db.db
      .select({
        channel: metaCapiEvents.channel,
        milestone: metaCapiEvents.milestone,
        eventName: metaCapiEvents.eventName,
        eventTime: metaCapiEvents.eventTime,
        status: metaCapiEvents.status,
        value: metaCapiEvents.value,
        currency: metaCapiEvents.currency,
        valueStanding: metaCapiEvents.valueStanding,
        saleId: metaCapiEvents.saleId,
        originLeadId: metaCapiEvents.originLeadId,
        matchKeys: metaCapiEvents.matchKeys,
        error: metaCapiEvents.error,
        sentAt: metaCapiEvents.sentAt,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          eq(metaCapiEvents.leadId, leadId),
        ),
      )
      .orderBy(desc(metaCapiEvents.eventTime))
      .limit(100);
    const { candidates, done } = await this.capi.evaluate(
      organizationId,
      audit,
      {
        windowDays: 400,
        leadIds: [leadId],
        audit: true,
      },
    );
    const outcomes = this.classify(
      this.forReal(candidates, real),
      done,
      real,
      organizationId,
    ).filter((o) => o.status !== 'sent');
    return {
      leadId,
      attribution: {
        own,
        kind: own.some((a) => a.hasLeadgenId || a.hasClickId)
          ? 'own'
          : link?.kind || (own.length ? 'click_unknown' : 'none'),
        link: link
          ? {
              kind: link.kind,
              rule: link.rule,
              originLeadId: link.origin_lead_id,
              clickAt: link.click_at,
              adId: link.ad_id,
              reason: link.reason,
            }
          : null,
      },
      sent: events.map((e) => ({
        ...e,
        value: e.value == null ? null : Number(e.value),
        matchStrength: e.matchKeys?.length
          ? matchStrength(e.channel, e.matchKeys)
          : null,
      })),
      waiting: outcomes.map((o) => ({
        channel: o.channel,
        stage: o.stage,
        eventName: o.c.eventName,
        eventTime: o.c.eventTime,
        status: o.status,
        reason: o.reason || null,
        reasonText: o.reason ? SIGNAL_REASON_TEXT[o.reason] : null,
        value: o.c.value,
        currency: o.c.value != null ? o.currency : null,
        saleId: o.c.saleId || null,
        matchKeys: o.matchKeys,
        matchStrength: o.matchKeys.length
          ? matchStrength(o.channel, o.matchKeys)
          : null,
      })),
      reasonText: SIGNAL_REASON_TEXT,
    };
  }

  /**
   * Owner-started catch-up: rebuild links, recover click ids for the last `days`, then send what is
   * still inside Meta's 7-day window (at most CATCH_UP_MAX_EVENTS). Older outcomes cannot be sent;
   * they are counted. dryRun = counts only, nothing sent.
   */
  async catchUp(
    organizationId: string,
    opts: { dryRun?: boolean; days?: number } = {},
  ) {
    const days = Math.max(7, Math.min(180, Math.round(opts.days ?? 90)));
    const settings = await this.capi.getSettings(organizationId);
    await this.attribution.refresh(organizationId, {
      personAttribution: settings.personAttribution,
      personAttributionDays: settings.personAttributionDays,
      days,
    });
    const recovered = opts.dryRun
      ? null
      : await this.attribution.recoverClickIds(
          organizationId,
          Math.min(days, 90),
        );
    const { candidates, done } = await this.capi.evaluate(
      organizationId,
      settings,
      { windowDays: days, audit: true },
    );
    const outcomes = this.classify(candidates, done, settings, organizationId);
    const counts = {
      pending: outcomes.filter((o) => o.status === 'pending').length,
      alreadySent: outcomes.filter((o) => o.status === 'sent').length,
      tooLate: outcomes.filter(
        (o) => o.reason === 'too_late' || o.reason === 'click_too_old',
      ).length,
      notSendable: outcomes.filter((o) => o.status === 'not_sendable').length,
      blocked: outcomes.filter((o) => o.status === 'blocked').length,
    };
    if (opts.dryRun)
      return { dryRun: true, days, cap: CATCH_UP_MAX_EVENTS, ...counts };
    const result = await this.capi.sendPending(organizationId, {
      manual: true,
      trigger: 'catch_up',
      maxEvents: CATCH_UP_MAX_EVENTS,
    });
    return {
      dryRun: false,
      days,
      cap: CATCH_UP_MAX_EVENTS,
      ...counts,
      recovered,
      result,
    };
  }
}
