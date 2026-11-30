import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  META_AD_PLAYBOOK_LEVELS,
  metaAdAttributions,
  metaAdLeadScores,
  metaAdPlaybooks,
  metaAdsConnections,
  type MetaAdLeadBand,
  type MetaAdPlaybookLevel,
} from '../../../core/database/schema/meta_ads.js';
import {
  META_AD_LEAD_HOT_EVENT,
  META_AD_LEAD_TOUCHED_EVENT,
  type MetaAdLeadHotEvent,
  type MetaAdLeadTouchedEvent,
} from '../../../shared/events/meta-ad-ai.event.js';
import { META_CAPI_SIGNAL_EVENT, type MetaCapiSignalEvent } from '../../../shared/events/meta-capi.event.js';
import { funnelCte } from '../../leads/lead-funnel.service.js';
import { isVisitFormSql } from '../../operations/forms/form-lead-link.util.js';
import {
  mergeAdAiSettings,
  readAdAiSettings,
  type AdAiSettings,
  type AdAiSettingsPatch,
} from './ad-ai-settings.util.js';
import { loadLeadAdContext } from './ad-context.loader.js';
import { adChannelOf, buildAdContextBlock, extractAdFacts } from './ad-context.util.js';
import {
  knownBuyingFacts,
  looksLikePriceAsk,
  medianCustomerReplySeconds,
  scoreAdLead,
  type AdLeadScore,
  type AdLeadSignals,
} from './ad-lead-score.util.js';
import { foldSpeed, foldSpeedSummary, type SpeedLeadRow } from './ad-speed.util.js';

export type SaveAdPlaybookInput = {
  level?: string;
  objectId?: string;
  objectName?: string | null;
  product?: string | null;
  offer?: string | null;
  priceRange?: string | null;
  playbook?: string | null;
  enabled?: boolean;
};

const PLAYBOOK_LIMITS = { product: 300, offer: 1000, priceRange: 300, playbook: 3000 } as const;
/** A chat turn fires several signals: score once, after the reply has gone out. */
const SCORE_DELAY_MS = 20_000;
const RESCORE_CONCURRENCY = 4;

/**
 * Meta 360 C7 — ad AI: settings, per-ad playbooks, ad lead scores and the speed-to-lead report.
 * The reply prompt reads the ad context through `loadLeadAdContext` (no injection needed there).
 */
@Injectable()
export class MetaAdAiService {
  private readonly logger = new Logger(MetaAdAiService.name);
  private readonly pending = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // ───────────────────────── settings ─────────────────────────

  async getSettings(organizationId: string): Promise<AdAiSettings> {
    const [conn] = await this.db.db
      .select({ metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    return readAdAiSettings(conn?.metadata as Record<string, any>);
  }

  async updateSettings(organizationId: string, patch: AdAiSettingsPatch): Promise<AdAiSettings> {
    const saved = await this.getSettings(organizationId);
    let next: AdAiSettings;
    try {
      next = mergeAdAiSettings(saved, patch || {});
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Invalid settings');
    }
    const value = JSON.stringify(next);
    // Click-to-chat ad leads exist without a saved ad account: the settings row is made on demand.
    await this.db.db
      .insert(metaAdsConnections)
      .values({ organizationId, enabled: false, status: 'disconnected', metadata: { adAi: next } })
      .onConflictDoUpdate({
        target: metaAdsConnections.organizationId,
        set: {
          metadata: sql`coalesce(${metaAdsConnections.metadata}, '{}'::jsonb) || jsonb_build_object('adAi', ${value}::jsonb)`,
          updatedAt: new Date(),
        },
      });
    return next;
  }

  // ───────────────────────── playbooks ─────────────────────────

  async listPlaybooks(organizationId: string) {
    const playbooks = await this.db.db
      .select()
      .from(metaAdPlaybooks)
      .where(eq(metaAdPlaybooks.organizationId, organizationId))
      .orderBy(desc(metaAdPlaybooks.updatedAt));
    return {
      playbooks,
      targets: await this.playbookTargets(organizationId),
      note:
        'A lead uses the playbook of its ad; without one, its ad set\'s; without one, its campaign\'s. ' +
        'The AI reads it only for leads that came from that ad, and the rules, banned words and reply checks still apply.',
    };
  }

  /** Campaigns / ad sets / ads seen in the last 90 days (spend sync or ad leads), for the picker. */
  private async playbookTargets(organizationId: string) {
    const result = await this.db.db.execute(sql`
      select level, object_id, max(object_name) as object_name, sum(leads)::int as leads from (
        select i.level, i.object_id, max(i.object_name) as object_name, 0 as leads
        from meta_ad_insights_daily i
        where i.organization_id = ${organizationId} and i.date >= (now() - interval '90 days')::date
          and i.level in ('campaign', 'adset', 'ad')
        group by 1, 2
        union all
        select 'campaign', a.campaign_id, max(a.campaign_name), count(*)::int
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.campaign_id is not null
          and a.created_time >= now() - interval '90 days'
        group by 1, 2
        union all
        select 'adset', a.adset_id, max(a.adset_name), count(*)::int
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.adset_id is not null
          and a.created_time >= now() - interval '90 days'
        group by 1, 2
        union all
        select 'ad', a.ad_id, max(a.ad_name), count(*)::int
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.ad_id is not null
          and a.created_time >= now() - interval '90 days'
        group by 1, 2
      ) t
      group by level, object_id
      order by leads desc, object_name asc nulls last
      limit 300`);
    return (result as unknown as Array<Record<string, any>>).map((r) => ({
      level: String(r.level) as MetaAdPlaybookLevel,
      objectId: String(r.object_id),
      objectName: (r.object_name as string) || null,
      leads: Number(r.leads || 0),
    }));
  }

  async savePlaybook(organizationId: string, userId: string | null, input: SaveAdPlaybookInput) {
    const level = String(input.level || '').toLowerCase() as MetaAdPlaybookLevel;
    if (!META_AD_PLAYBOOK_LEVELS.includes(level)) {
      throw new BadRequestException('level must be campaign, adset or ad');
    }
    const objectId = String(input.objectId || '').trim();
    if (!/^[A-Za-z0-9_:.-]{1,64}$/.test(objectId)) {
      throw new BadRequestException('objectId is the Meta campaign, ad set or ad id');
    }
    const [existing] = await this.db.db
      .select()
      .from(metaAdPlaybooks)
      .where(
        and(
          eq(metaAdPlaybooks.organizationId, organizationId),
          eq(metaAdPlaybooks.level, level),
          eq(metaAdPlaybooks.objectId, objectId),
        ),
      )
      .limit(1);
    // Only fields that were sent change; null or '' clears a text.
    const text = (key: keyof typeof PLAYBOOK_LIMITS): string | null => {
      const v = input[key];
      if (v === undefined) return existing ? existing[key] : null;
      const s = v === null ? '' : String(v).trim();
      if (s.length > PLAYBOOK_LIMITS[key]) {
        throw new BadRequestException(`${key} is too long (max ${PLAYBOOK_LIMITS[key]} characters)`);
      }
      return s || null;
    };
    const values = {
      product: text('product'),
      offer: text('offer'),
      priceRange: text('priceRange'),
      playbook: text('playbook'),
      objectName:
        input.objectName !== undefined
          ? (input.objectName ? String(input.objectName).trim().slice(0, 512) : null)
          : existing?.objectName ?? (await this.objectName(organizationId, level, objectId)),
      enabled: typeof input.enabled === 'boolean' ? input.enabled : existing?.enabled ?? true,
      updatedAt: new Date(),
    };
    if (!values.product && !values.offer && !values.priceRange && !values.playbook) {
      throw new BadRequestException('Write at least the product, the offer, the price range or the playbook');
    }
    if (existing) {
      const [row] = await this.db.db
        .update(metaAdPlaybooks)
        .set(values)
        .where(eq(metaAdPlaybooks.id, existing.id))
        .returning();
      return row;
    }
    const [row] = await this.db.db
      .insert(metaAdPlaybooks)
      .values({ organizationId, level, objectId, createdById: userId, ...values })
      .returning();
    return row;
  }

  async deletePlaybook(organizationId: string, id: string) {
    const [row] = await this.db.db
      .delete(metaAdPlaybooks)
      .where(and(eq(metaAdPlaybooks.organizationId, organizationId), eq(metaAdPlaybooks.id, id)))
      .returning({ id: metaAdPlaybooks.id });
    if (!row) throw new NotFoundException('Playbook not found');
    return { deleted: true, id: row.id };
  }

  private async objectName(organizationId: string, level: MetaAdPlaybookLevel, objectId: string) {
    const col =
      level === 'campaign'
        ? { id: metaAdAttributions.campaignId, name: metaAdAttributions.campaignName }
        : level === 'adset'
          ? { id: metaAdAttributions.adsetId, name: metaAdAttributions.adsetName }
          : { id: metaAdAttributions.adId, name: metaAdAttributions.adName };
    const [a] = await this.db.db
      .select({ name: col.name })
      .from(metaAdAttributions)
      .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(col.id, objectId), sql`${col.name} is not null`))
      .limit(1);
    if (a?.name) return a.name;
    const result = await this.db.db.execute(sql`
      select max(object_name) as name from meta_ad_insights_daily
      where organization_id = ${organizationId} and level = ${level} and object_id = ${objectId}`);
    return ((result as unknown as Array<{ name: string | null }>)[0]?.name as string) || null;
  }

  // ───────────────────────── what the AI sees ─────────────────────────

  /** The ad facts, playbook, prompt block and score of one lead (for the lead page and MCP). */
  async leadContext(organizationId: string, leadId: string) {
    const ctx = await loadLeadAdContext(this.db.db, organizationId, leadId);
    const [score] = await this.db.db
      .select()
      .from(metaAdLeadScores)
      .where(and(eq(metaAdLeadScores.organizationId, organizationId), eq(metaAdLeadScores.leadId, leadId)))
      .limit(1);
    if (!ctx) return { fromAd: false as const, score: score || null };
    return {
      fromAd: true as const,
      settings: ctx.settings,
      ad: ctx.facts,
      playbook: ctx.playbook,
      promptBlock: ctx.settings.adContextInReplies
        ? buildAdContextBlock({ facts: ctx.facts, playbook: ctx.playbook })
        : '',
      score: score || null,
    };
  }

  // ───────────────────────── scoring ─────────────────────────

  @OnEvent(META_AD_LEAD_TOUCHED_EVENT, { async: true })
  onLeadTouched(e: MetaAdLeadTouchedEvent) {
    if (e?.organizationId && e.leadId) this.scoreSoon(e.organizationId, e.leadId);
  }

  /** Stage moves, visits, proformas and payments of an ad lead change its score too. */
  @OnEvent(META_CAPI_SIGNAL_EVENT, { async: true })
  onFunnelSignal(e: MetaCapiSignalEvent) {
    if (e?.organizationId && e.leadId && e.reason !== 'high_intent') this.scoreSoon(e.organizationId, e.leadId);
  }

  private scoreSoon(organizationId: string, leadId: string) {
    if (this.pending.has(leadId)) return;
    if (this.pending.size > 2000) return; // a flood: the hourly rescore catches the rest
    const timer = setTimeout(() => {
      this.pending.delete(leadId);
      void this.scoreLead(organizationId, leadId).catch((err) =>
        this.logger.warn(`Ad lead score failed for ${leadId}: ${err?.message || err}`),
      );
    }, SCORE_DELAY_MS);
    timer.unref?.();
    this.pending.set(leadId, timer);
  }

  /** Works the score out again and saves it. Null = not an ad lead, or scoring is off. */
  async scoreLead(
    organizationId: string,
    leadId: string,
    settingsIn?: AdAiSettings,
  ): Promise<(AdLeadScore & { leadId: string; becameHot: boolean }) | null> {
    const settings = settingsIn || (await this.getSettings(organizationId));
    if (!settings.scoring) return null;
    const signals = await this.loadSignals(organizationId, leadId);
    if (!signals) return null;
    const now = new Date();
    const result = scoreAdLead(signals, { hot: settings.hotThreshold, warm: settings.warmThreshold }, now);

    const [prev] = await this.db.db
      .select({ hotAt: metaAdLeadScores.hotAt })
      .from(metaAdLeadScores)
      .where(eq(metaAdLeadScores.leadId, leadId))
      .limit(1);
    const becameHot = result.band === 'hot' && !prev?.hotAt;
    const stored = {
      score: result.score,
      band: result.band,
      reasons: result.reasons,
      signals: {
        ...signals,
        leadAt: signals.leadAt?.toISOString() || null,
        lastCustomerMessageAt: signals.lastCustomerMessageAt?.toISOString() || null,
      } as Record<string, any>,
      computedAt: now,
      updatedAt: now,
    };
    await this.db.db
      .insert(metaAdLeadScores)
      .values({ organizationId, leadId, ...stored, hotAt: result.band === 'hot' ? now : null })
      .onConflictDoUpdate({
        target: metaAdLeadScores.leadId,
        set: { ...stored, ...(becameHot ? { hotAt: now } : {}) },
      });

    if (becameHot && !signals.won) {
      const hot: MetaAdLeadHotEvent = {
        organizationId,
        leadId,
        score: result.score,
        reasons: result.reasons.filter((r) => r.points > 0).slice(0, 4).map((r) => r.text),
      };
      this.events?.emit(META_AD_LEAD_HOT_EVENT, hot);
      // The optional "HighIntent" Conversions API event goes out with the next real-time send.
      const signal: MetaCapiSignalEvent = { organizationId, leadId, reason: 'high_intent' };
      this.events?.emit(META_CAPI_SIGNAL_EVENT, signal);
    }
    return { leadId, ...result, becameHot };
  }

  /** Scores the ad leads of the last `days` days again (newest first). Used by the hourly sync and "Refresh". */
  async rescoreRecent(organizationId: string, opts: { days?: number; limit?: number } = {}) {
    const settings = await this.getSettings(organizationId);
    if (!settings.scoring) return { scoringOn: false, scored: 0, hot: 0, warm: 0, cold: 0, becameHot: 0 };
    const days = Math.min(Math.max(Math.round(Number(opts.days) || 14), 1), 90);
    const limit = Math.min(Math.max(Math.round(Number(opts.limit) || 200), 1), 500);
    const result = await this.db.db.execute(sql`
      select a.lead_id, max(a.created_time) as at
      from meta_ad_attributions a
      join leads l on l.id = a.lead_id and l.deleted_at is null
      where a.organization_id = ${organizationId} and a.lead_id is not null
        and a.created_time >= now() - make_interval(days => ${days})
      group by a.lead_id
      order by at desc
      limit ${limit}`);
    const ids = (result as unknown as Array<{ lead_id: string }>).map((r) => String(r.lead_id));
    const out = { scoringOn: true, scored: 0, hot: 0, warm: 0, cold: 0, becameHot: 0 };
    for (let i = 0; i < ids.length; i += RESCORE_CONCURRENCY) {
      const batch = await Promise.all(
        ids.slice(i, i + RESCORE_CONCURRENCY).map((id) =>
          this.scoreLead(organizationId, id, settings).catch((err) => {
            this.logger.warn(`Ad lead score failed for ${id}: ${err?.message || err}`);
            return null;
          }),
        ),
      );
      for (const r of batch) {
        if (!r) continue;
        out.scored += 1;
        out[r.band] += 1;
        if (r.becameHot) out.becameHot += 1;
      }
    }
    return out;
  }

  /** Scored ad leads, hottest first, with the reasons and the ad they came from. */
  async listScores(
    organizationId: string,
    opts: { band?: string; limit?: number; from?: Date; to?: Date; campaignId?: string; adId?: string } = {},
  ) {
    const band = ['hot', 'warm', 'cold'].includes(String(opts.band)) ? (opts.band as MetaAdLeadBand) : null;
    const limit = Math.min(Math.max(Math.round(Number(opts.limit) || 25), 1), 100);
    const from = opts.from ? sql`and a.created_time >= ${opts.from.toISOString()}::timestamptz` : sql``;
    const to = opts.to ? sql`and a.created_time <= ${opts.to.toISOString()}::timestamptz` : sql``;
    const campaign = opts.campaignId ? sql`and a.campaign_id = ${opts.campaignId}` : sql``;
    const ad = opts.adId ? sql`and a.ad_id = ${opts.adId}` : sql``;
    const result = await this.db.db.execute(sql`
      with att as (
        select distinct on (a.lead_id) a.lead_id, a.campaign_id, a.campaign_name, a.ad_id, a.ad_name,
          a.source, a.created_time
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.lead_id is not null ${from} ${to} ${campaign} ${ad}
        order by a.lead_id, a.created_time desc
      )
      select s.lead_id, s.score, s.band, s.reasons, s.hot_at, s.computed_at,
        l.name, l.phone, l.conversation_id, l.assigned_user_id, u.name as owner_name,
        st.name as stage_name, att.campaign_id, att.campaign_name, att.ad_id, att.ad_name,
        att.source, att.created_time,
        count(*) over ()::int as total
      from meta_ad_lead_scores s
      join att on att.lead_id = s.lead_id
      join leads l on l.id = s.lead_id and l.deleted_at is null
      left join lead_stages st on st.id = l.stage_id
      left join users u on u.id = l.assigned_user_id
      where s.organization_id = ${organizationId}
        ${band ? sql`and s.band = ${band}` : sql``}
      order by s.score desc, att.created_time desc
      limit ${limit}`);
    const rows = result as unknown as Array<Record<string, any>>;
    const counts = await this.db.db.execute(sql`
      select s.band, count(*)::int as n
      from meta_ad_lead_scores s
      where s.organization_id = ${organizationId}
        and exists (select 1 from meta_ad_attributions a
          where a.organization_id = ${organizationId} and a.lead_id = s.lead_id ${from} ${to} ${campaign} ${ad})
      group by s.band`);
    const byBand = { hot: 0, warm: 0, cold: 0 };
    for (const c of counts as unknown as Array<{ band: MetaAdLeadBand; n: number }>) {
      if (c.band in byBand) byBand[c.band] = Number(c.n || 0);
    }
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
      settings: await this.getSettings(organizationId),
      counts: byBand,
      total: Number(rows[0]?.total || 0),
      leads: rows.map((r) => ({
        leadId: String(r.lead_id),
        name: (r.name as string) || null,
        phone: (r.phone as string) || null,
        conversationId: (r.conversation_id as string) || null,
        ownerId: (r.assigned_user_id as string) || null,
        ownerName: (r.owner_name as string) || null,
        stageName: (r.stage_name as string) || null,
        score: Number(r.score || 0),
        band: r.band as MetaAdLeadBand,
        reasons: (typeof r.reasons === 'string' ? JSON.parse(r.reasons) : r.reasons) || [],
        hotAt: iso(r.hot_at),
        computedAt: iso(r.computed_at),
        campaignId: (r.campaign_id as string) || null,
        campaignName: (r.campaign_name as string) || null,
        adId: (r.ad_id as string) || null,
        adName: (r.ad_name as string) || null,
        source: (r.source as string) || null,
        leadAt: iso(r.created_time),
      })),
    };
  }

  private async loadSignals(organizationId: string, leadId: string): Promise<AdLeadSignals | null> {
    const atts = await this.db.db
      .select({
        source: metaAdAttributions.source,
        createdTime: metaAdAttributions.createdTime,
        rawPayload: metaAdAttributions.rawPayload,
        qualityFlags: metaAdAttributions.qualityFlags,
        metadata: metaAdAttributions.metadata,
      })
      .from(metaAdAttributions)
      .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.leadId, leadId)))
      .orderBy(metaAdAttributions.createdTime)
      .limit(10);
    if (!atts.length) return null;

    const leadRows = await this.db.db.execute(sql`
      select l.phone, l.conversation_id, l.customer_data, l.ai_memory->>'buying_signals' as buying_signals,
        st.kind as stage_kind, st.counts_as_qualified,
        ls.facts, ls.extracted_data,
        exists (select 1 from proforma_invoices p
          where p.lead_id = l.id and p.organization_id = ${organizationId} and p.kind = 'proforma'
            and p.deleted_at is null
            and p.status not in ('draft', 'pending_approval', 'cancelled', 'revised', 'rejected')) as has_pi,
        exists (select 1 from ops_form_submissions s join ops_forms f on f.id = s.form_id
          where s.lead_id = l.id and s.organization_id = ${organizationId}
            and s.deleted_at is null and f.deleted_at is null and ${isVisitFormSql}) as visited
      from leads l
      left join lead_stages st on st.id = l.stage_id
      left join lead_states ls on ls.lead_id = l.id
      where l.id = ${leadId} and l.organization_id = ${organizationId} and l.deleted_at is null
      limit 1`);
    const lead = (leadRows as unknown as Array<Record<string, any>>)[0];
    if (!lead) return null;

    const leadAt = atts.map((a) => a.createdTime).find((d): d is Date => !!d) || null;
    const formBags: Array<Record<string, unknown>> = [];
    let formAnswers = 0;
    const quality: AdLeadSignals['quality'] = {};
    let chatStarted = false;
    for (const a of atts) {
      const facts = extractAdFacts(a);
      if (facts.formAnswers.length) {
        formAnswers = Math.max(formAnswers, facts.formAnswers.length);
        formBags.push(Object.fromEntries(facts.formAnswers.map((f) => [f.question, f.answer])));
      }
      const channel = adChannelOf(a);
      if (channel !== 'lead_form' && channel !== 'website_ad') chatStarted = true;
      const flags = (a.qualityFlags || {}) as Record<string, boolean>;
      const q = ((a.metadata || {}) as Record<string, any>).quality || {};
      if (flags.test || q.test) quality.test = true;
      if (q.spam) quality.spam = true;
      if (flags.duplicate || q.duplicate) quality.duplicate = true;
      if (flags.invalidPhone || flags.noContact) quality.invalidPhone = true;
    }

    let customerMessages = 0;
    let lastCustomerMessageAt: Date | null = null;
    let askedPrice = false;
    let median: number | null = null;
    if (lead.conversation_id) {
      const since = leadAt ? new Date(leadAt.getTime() - 5 * 60_000) : new Date(Date.now() - 90 * 86400000);
      const msgRows = await this.db.db.execute(sql`
        select m.sender_type, m.created_at, left(m.content, 300) as content,
          coalesce(m.metadata->>'isAutoReply', '') as auto
        from messages m
        where m.conversation_id = ${lead.conversation_id} and m.organization_id = ${organizationId}
          and m.is_internal = false and m.deleted_at is null
          and m.sender_type in ('customer', 'ai', 'user')
          and m.created_at >= ${since.toISOString()}::timestamptz
        order by m.created_at asc
        limit 300`);
      const msgs = (msgRows as unknown as Array<Record<string, any>>)
        .filter((m) => !(m.sender_type === 'customer' && m.auto === 'true'))
        .map((m) => ({
          fromCustomer: m.sender_type === 'customer',
          at: new Date(m.created_at as string),
          content: String(m.content || ''),
        }));
      const mine = msgs.filter((m) => m.fromCustomer);
      // A click-to-chat ad opens with the ad's own prefilled message: that one is the lead, not a reply.
      customerMessages = Math.max(0, mine.length - (chatStarted ? 1 : 0));
      lastCustomerMessageAt = mine.length ? mine[mine.length - 1].at : null;
      askedPrice = mine.some((m) => looksLikePriceAsk(m.content));
      median = medianCustomerReplySeconds(msgs);
    }

    const known = knownBuyingFacts([
      ...formBags,
      lead.facts as Record<string, unknown>,
      lead.extracted_data as Record<string, unknown>,
      lead.customer_data as Record<string, unknown>,
    ]);
    const bs = lead.buying_signals == null || lead.buying_signals === '' ? null : Number(lead.buying_signals);
    const won = lead.stage_kind === 'won';
    const visited = lead.visited === true;
    return {
      leadAt,
      formAnswers,
      ...known,
      hasPhone: String(lead.phone || '').replace(/\D/g, '').length >= 8,
      customerMessages,
      medianCustomerReplySeconds: median,
      lastCustomerMessageAt,
      buyingSignals: Number.isFinite(bs as number) ? (bs as number) : null,
      askedPrice,
      qualified: lead.counts_as_qualified === true || visited || won,
      visited,
      hasProforma: lead.has_pi === true,
      won,
      lost: lead.stage_kind === 'lost',
      quality,
    };
  }

  // ───────────────────────── speed to lead ─────────────────────────

  /**
   * Time from the ad lead to the first reply (AI or a person), to qualified, to a visit and to an
   * order, for the ad leads of the period — whole account and per campaign / ad set / ad.
   */
  async speedReport(organizationId: string, from: Date, to: Date) {
    const result = await this.db.db.execute(sql`
      ${funnelCte(organizationId)},
      att as (
        select a.lead_id,
          coalesce(a.campaign_id, 'unknown') as campaign_id, max(a.campaign_name) as campaign_name,
          coalesce(a.adset_id, 'unknown') as adset_id, max(a.adset_name) as adset_name,
          coalesce(a.ad_id, 'unknown') as ad_id, max(a.ad_name) as ad_name,
          min(a.created_time) as lead_at
        from meta_ad_attributions a
        where a.organization_id = ${organizationId} and a.lead_id is not null
          and a.created_time >= ${from.toISOString()}::timestamptz
          and a.created_time <= ${to.toISOString()}::timestamptz
        group by a.lead_id, coalesce(a.campaign_id, 'unknown'), coalesce(a.adset_id, 'unknown'),
          coalesce(a.ad_id, 'unknown')
      )
      select att.*, fr.at as first_reply_at, fr.sender_type as first_reply_by,
        f.qualified_at, f.first_visit_at, least(o.at, f.won_at) as order_at, sc.band
      from att
      join leads l on l.id = att.lead_id
      join funnel f on f.lead_id = att.lead_id
      left join meta_ad_lead_scores sc on sc.lead_id = att.lead_id
      left join lateral (
        select m.created_at as at, m.sender_type
        from messages m
        where m.conversation_id = l.conversation_id and m.organization_id = ${organizationId}
          and m.sender_type in ('ai', 'user') and m.is_internal = false and m.deleted_at is null
          and m.created_at >= att.lead_at
        order by m.created_at asc
        limit 1
      ) fr on true
      left join lateral (
        select min(coalesce(p.accepted_at, (select min(pp.created_at) from proforma_payments pp
          where pp.proforma_id = p.id and pp.deleted_at is null))) as at
        from proforma_invoices p
        where p.organization_id = ${organizationId} and p.lead_id = att.lead_id and p.kind = 'proforma'
          and p.deleted_at is null
          and p.status not in ('draft', 'pending_approval', 'cancelled', 'revised', 'rejected')
          and (p.accepted_at is not null or p.received_total > 0)
      ) o on true`);
    const d = (v: unknown) => (v ? new Date(v as string) : null);
    const rows: SpeedLeadRow[] = (result as unknown as Array<Record<string, any>>)
      .map((r) => ({
        leadId: String(r.lead_id),
        campaignId: String(r.campaign_id),
        campaignName: (r.campaign_name as string) || null,
        adsetId: String(r.adset_id),
        adsetName: (r.adset_name as string) || null,
        adId: String(r.ad_id),
        adName: (r.ad_name as string) || null,
        leadAt: d(r.lead_at)!,
        firstReplyAt: d(r.first_reply_at),
        firstReplyBy: (r.first_reply_by as string) || null,
        qualifiedAt: d(r.qualified_at),
        firstVisitAt: d(r.first_visit_at),
        orderAt: d(r.order_at),
        band: (r.band as MetaAdLeadBand) || null,
      }))
      .filter((r) => r.leadAt && !Number.isNaN(r.leadAt.getTime()));
    const now = new Date();
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      summary: foldSpeedSummary(rows, now),
      byCampaign: foldSpeed(rows, 'campaign', now),
      byAdset: foldSpeed(rows, 'adset', now),
      byAd: foldSpeed(rows, 'ad', now),
      note:
        'First reply = the first message the AI or a team member sent after the ad lead (form fill or first ad chat message). ' +
        'waiting = leads older than 15 minutes with no reply yet. Times to qualified / visit / order are averages over the leads that reached that step.',
    };
  }
}
