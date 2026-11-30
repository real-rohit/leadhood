import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { parseTradingOpsPatch, resolveTradingOps } from './trading-ops.util.js';
import { and, desc, eq, gte, inArray, isNotNull, lt, notInArray, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  organizations,
  tradeApprovals,
  tradeComplaints,
  tradeDealEvents,
  tradeDealItems,
  tradeDeals,
  tradeRfqs,
  tradeShipments,
  tradeVendorQuotes,
  type TradeStage,
} from '../../../core/database/schema/index.js';
import { resolveOrgTimezone, zonedDateKey, zonedDayStart, zonedParts } from '../../../shared/utils/org-timezone.util.js';
import { TradingService, dealSideNames } from '../trading.service.js';
import { MONEY_STAGES, TERMINAL_STAGES } from '../trade-state.util.js';
import { stepAutonomy } from '../trading-settings.util.js';
import { suggestPromotions } from './autonomy-promotion.util.js';
import { dailyBriefText, isBriefHour } from './daily-brief.util.js';
import { dealPnl, pnlTotals } from './deal-pnl.util.js';
import { scoreVendor, type VendorScoreInput } from './vendor-scorecard.util.js';
import { TradeAlertsService } from './trade-alerts.service.js';

type Viewer = { userId: string; role: string };
const MANAGER_ROLES = ['owner', 'admin'];
const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

const EARLY: TradeStage[] = ['NEW', 'MATCHING', 'SOURCING', 'QUOTES_IN'];
const NEGOTIATING: TradeStage[] = ['OFFERED', 'NEGOTIATING', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT'];
const QC_DISPATCH: TradeStage[] = ['ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED'];
const WON: TradeStage[] = [...MONEY_STAGES, 'CLOSED'];

/**
 * Control room (spec section 19): SLA watcher, owner's daily brief, today board, deal P&L, vendor
 * scorecard and autonomy promotion suggestions.
 */
@Injectable()
export class TradeControlService {
  private readonly logger = new Logger(TradeControlService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly trading: TradingService,
    private readonly alerts: TradeAlertsService,
  ) {}

  private ownWhere(orgId: string, viewer?: Viewer): SQL[] {
    const w: SQL[] = [eq(tradeDeals.organizationId, orgId)];
    if (viewer && !MANAGER_ROLES.includes(viewer.role)) w.push(eq(tradeDeals.ownerUserId, viewer.userId));
    return w;
  }

  // ---------------------------------------------------------------- SLA watcher

  /** Every 5 min: open deals past slaDueAt → a task for the deal owner (or approvers) + alert, once per due time. */
  async slaSweep(now = new Date()): Promise<number> {
    const due = await this.db.db
      .select()
      .from(tradeDeals)
      .where(
        and(
          isNotNull(tradeDeals.slaDueAt),
          lt(tradeDeals.slaDueAt, now),
          notInArray(tradeDeals.stage, [...TERMINAL_STAGES, 'ON_HOLD']),
          sql`coalesce(${tradeDeals.metadata}->>'slaAlertedFor', '') <> to_char(${tradeDeals.slaDueAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
        ),
      )
      .limit(200);
    for (const d of due) {
      try {
        const key = d.slaDueAt!.toISOString().slice(0, 19);
        const [claimed] = await this.db.db
          .update(tradeDeals)
          .set({ metadata: sql`coalesce(${tradeDeals.metadata}, '{}'::jsonb) || jsonb_build_object('slaAlertedFor', ${key}::text, 'slaAlertedAt', ${now.toISOString()}::text)` })
          .where(and(eq(tradeDeals.id, d.id), sql`coalesce(${tradeDeals.metadata}->>'slaAlertedFor', '') <> ${key}`))
          .returning({ id: tradeDeals.id });
        if (!claimed) continue;
        const assignees = d.ownerUserId ? [d.ownerUserId] : await this.alerts.approvers(d.organizationId);
        const late = Math.max(1, Math.round((now.getTime() - d.slaDueAt!.getTime()) / 60_000));
        await this.alerts.createTask(d.organizationId, {
          title: `Deal #${d.dealNo} is late at ${d.stage}`,
          description: `The time for this step ran out ${late} min ago. Check the deal and move it on.`,
          assignees,
          dealId: d.id,
          leadId: d.customerLeadId,
          taskType: 'trade_sla',
        });
        await this.alerts.notify(d.organizationId, assignees, 'Trading deal is late', `Deal #${d.dealNo} is late at ${d.stage} (${late} min). Please check it.`, { dealId: d.id });
        await this.trading.logEvent(d.organizationId, d.id, { kind: 'note', actor: 'system', reason: 'SLA passed: task created', data: { stage: d.stage, slaDueAt: key } });
      } catch (e) {
        this.logger.warn(`SLA alert for deal ${d.id} failed: ${(e as Error).message}`);
      }
    }
    return due.length;
  }

  // ---------------------------------------------------------------- daily brief

  async buildBrief(orgId: string, from: Date, to: Date, dayKey: string) {
    const inDay = (col: any) => and(gte(col, from), lt(col, to));
    const [enq] = await this.db.db.select({ c: sql<number>`count(*)::int` }).from(tradeDeals).where(and(eq(tradeDeals.organizationId, orgId), inDay(tradeDeals.createdAt)));
    const [rfq] = await this.db.db.select({ c: sql<number>`count(*)::int` }).from(tradeRfqs).where(and(eq(tradeRfqs.organizationId, orgId), inDay(tradeRfqs.sentAt)));
    const [quotes] = await this.db.db.select({ c: sql<number>`count(*)::int` }).from(tradeVendorQuotes).where(and(eq(tradeVendorQuotes.organizationId, orgId), inDay(tradeVendorQuotes.createdAt)));
    const [offers] = await this.db.db
      .select({ c: sql<number>`count(*)::int` })
      .from(tradeDealEvents)
      .where(and(eq(tradeDealEvents.organizationId, orgId), inDay(tradeDealEvents.at), eq(tradeDealEvents.kind, 'stage_change'), eq(tradeDealEvents.toStage, 'OFFERED')));
    const wonIds = await this.wonDealIds(orgId, from, to);
    const won = wonIds.length ? await this.pnlRows(orgId, wonIds) : [];
    const [pending] = await this.db.db.select({ c: sql<number>`count(*)::int` }).from(tradeApprovals).where(and(eq(tradeApprovals.organizationId, orgId), eq(tradeApprovals.status, 'pending')));
    const stuck = await this.stuckDeals(orgId, to, 3);
    return {
      dayKey,
      enquiries: n(enq?.c),
      rfqsSent: n(rfq?.c),
      quotesIn: n(quotes?.c),
      customerQuotes: n(offers?.c),
      dealsWon: won.length,
      margin: pnlTotals(won).margin,
      approvalsPending: n(pending?.c),
      stuck,
    };
  }

  private async stuckDeals(orgId: string, now: Date, limit: number) {
    const rows = await this.db.db
      .select({ dealNo: tradeDeals.dealNo, stage: tradeDeals.stage, updatedAt: tradeDeals.updatedAt, slaDueAt: tradeDeals.slaDueAt })
      .from(tradeDeals)
      .where(and(eq(tradeDeals.organizationId, orgId), notInArray(tradeDeals.stage, TERMINAL_STAGES)))
      .orderBy(sql`${tradeDeals.slaDueAt} asc nulls last`, tradeDeals.updatedAt)
      .limit(limit * 4);
    return rows
      .map((r) => ({ dealNo: r.dealNo, stage: r.stage, hours: (now.getTime() - r.updatedAt.getTime()) / 3600_000, late: !!r.slaDueAt && r.slaDueAt < now }))
      .filter((r) => r.late || r.hours >= 24)
      .sort((a, b) => Number(b.late) - Number(a.late) || b.hours - a.hours)
      .slice(0, limit)
      .map(({ late: _l, ...r }) => r);
  }

  /** Hourly: orgs with trading on, at 09:00 their time, once a day → brief to the owners. */
  async dailyBriefTick(now = new Date()): Promise<number> {
    const orgs = await this.db.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations)
      .where(sql`${organizations.settings}->'trading'->>'enabled' = 'true'`);
    let sent = 0;
    for (const org of orgs) {
      try {
        const tz = resolveOrgTimezone((org.settings as Record<string, any>) ?? {});
        const ops = resolveTradingOps((org.settings as Record<string, any>)?.tradingOps);
        if (!ops.briefEnabled || !isBriefHour(zonedParts(now, tz).hour, ops.briefHour)) continue;
        const today = zonedDateKey(now, tz);
        // Claim the day in SQL so two workers never send it twice.
        const [claimed] = await this.db.db
          .update(organizations)
          .set({
            settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{tradingOps}', coalesce(${organizations.settings}->'tradingOps', '{}'::jsonb) || jsonb_build_object('lastBriefDay', ${today}::text))`,
          })
          .where(and(eq(organizations.id, org.id), sql`coalesce(${organizations.settings}->'tradingOps'->>'lastBriefDay', '') <> ${today}`))
          .returning({ id: organizations.id });
        if (!claimed) continue;
        const from = zonedDayStart(now, tz, -1);
        const to = zonedDayStart(now, tz, 0);
        const brief = await this.buildBrief(org.id, from, to, zonedDateKey(from, tz));
        const owners = await this.alerts.managers(org.id);
        await this.alerts.notify(org.id, owners, 'Trading brief', dailyBriefText(brief), { kind: 'trading_brief' });
        sent++;
      } catch (e) {
        this.logger.warn(`trading brief for org ${org.id} failed: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  // ---------------------------------------------------------------- today

  async today(orgId: string, viewer?: Viewer) {
    const tz = resolveOrgTimezone(await this.orgSettings(orgId));
    const now = new Date();
    const start = zonedDayStart(now, tz, 0);
    const pick = {
      id: tradeDeals.id,
      dealNo: tradeDeals.dealNo,
      stage: tradeDeals.stage,
      requirement: tradeDeals.requirement,
      qty: tradeDeals.qty,
      unit: tradeDeals.unit,
      customerRate: tradeDeals.customerRate,
      currency: tradeDeals.currency,
      customerLeadId: tradeDeals.customerLeadId,
      chosenVendorLeadId: tradeDeals.chosenVendorLeadId,
      ownerUserId: tradeDeals.ownerUserId,
      slaDueAt: tradeDeals.slaDueAt,
      updatedAt: tradeDeals.updatedAt,
    };
    const byStages = (stages: TradeStage[]) =>
      this.db.db
        .select(pick)
        .from(tradeDeals)
        .where(and(...this.ownWhere(orgId, viewer), inArray(tradeDeals.stage, stages)))
        .orderBy(sql`${tradeDeals.slaDueAt} asc nulls last`, desc(tradeDeals.updatedAt))
        .limit(50);
    const [newEnquiries, negotiating, qcDispatch, approvals] = await Promise.all([
      byStages(EARLY),
      byStages(NEGOTIATING),
      byStages(QC_DISPATCH),
      this.db.db
        .select({
          id: tradeApprovals.id,
          dealId: tradeApprovals.dealId,
          dealNo: tradeDeals.dealNo,
          trigger: tradeApprovals.trigger,
          contextLine: tradeApprovals.contextLine,
          payload: tradeApprovals.payload,
          status: tradeApprovals.status,
          createdAt: tradeApprovals.createdAt,
          customerLeadId: tradeDeals.customerLeadId,
          chosenVendorLeadId: tradeDeals.chosenVendorLeadId,
        })
        .from(tradeApprovals)
        .innerJoin(tradeDeals, eq(tradeDeals.id, tradeApprovals.dealId))
        .where(and(...this.ownWhere(orgId, viewer), eq(tradeApprovals.status, 'pending')))
        .orderBy(desc(tradeApprovals.createdAt))
        .limit(50),
    ]);
    const wonToday = await this.wonDealIds(orgId, start, new Date(now.getTime() + 1000), viewer);
    const rows = wonToday.length ? await this.pnlRows(orgId, wonToday) : [];
    const names = await this.trading.leadNames(
      orgId,
      [...newEnquiries, ...negotiating, ...qcDispatch, ...approvals].flatMap((d) => [d.customerLeadId, d.chosenVendorLeadId]),
    );
    const named = <T extends { customerLeadId: string | null; chosenVendorLeadId: string | null }>(list: T[]) => list.map((d) => ({ ...d, ...dealSideNames(d, names) }));
    return {
      newEnquiries: named(newEnquiries),
      negotiating: named(negotiating),
      approvals: named(approvals),
      qcDispatch: named(qcDispatch),
      todayMargin: pnlTotals(rows).margin,
      todayDeals: rows.length,
    };
  }

  // ---------------------------------------------------------------- tradingOps (brief time, transporters)

  /** GET ops-settings: brief on/off + hour, transporters with their names. */
  async getOps(orgId: string) {
    const settings = await this.orgSettings(orgId);
    const ops = resolveTradingOps(settings.tradingOps);
    const names = await this.trading.leadNames(orgId, ops.transporterLeadIds);
    return {
      ...ops,
      timezone: resolveOrgTimezone(settings),
      transporters: ops.transporterLeadIds.map((leadId) => ({ leadId, name: names.get(leadId) ?? null })),
    };
  }

  /** PATCH ops-settings (owner / admin): merges only the sent fields into settings.tradingOps. */
  async updateOps(orgId: string, body: unknown) {
    const patch = parseTradingOpsPatch(body);
    if (patch.transporterLeadIds?.length) {
      const known = await this.trading.leadNames(orgId, patch.transporterLeadIds);
      if (known.size !== patch.transporterLeadIds.length) throw new BadRequestException('One of the transporters is not a contact of this business.');
    }
    if (Object.keys(patch).length) {
      await this.db.db
        .update(organizations)
        .set({
          settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{tradingOps}', coalesce(${organizations.settings}->'tradingOps', '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb)`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
    }
    return this.getOps(orgId);
  }

  private async orgSettings(orgId: string): Promise<Record<string, any>> {
    const [o] = await this.db.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return (o?.settings as Record<string, any>) ?? {};
  }

  // ---------------------------------------------------------------- P&L

  /** Deals that reached ADVANCE_PAID (won) in [from, to). */
  private async wonDealIds(orgId: string, from: Date, to: Date, viewer?: Viewer): Promise<string[]> {
    const rows = await this.db.db
      .selectDistinct({ id: tradeDealEvents.dealId })
      .from(tradeDealEvents)
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeDealEvents.dealId))
      .where(
        and(
          ...this.ownWhere(orgId, viewer),
          eq(tradeDealEvents.kind, 'stage_change'),
          eq(tradeDealEvents.toStage, 'ADVANCE_PAID'),
          gte(tradeDealEvents.at, from),
          lt(tradeDealEvents.at, to),
        ),
      );
    return rows.map((r) => r.id);
  }

  private async pnlRows(orgId: string, dealIds: string[]) {
    const deals = await this.db.db.select().from(tradeDeals).where(and(eq(tradeDeals.organizationId, orgId), inArray(tradeDeals.id, dealIds)));
    const ships = await this.db.db
      .select({ dealId: tradeShipments.dealId, rate: tradeShipments.transportRate })
      .from(tradeShipments)
      .where(and(eq(tradeShipments.organizationId, orgId), inArray(tradeShipments.dealId, dealIds)));
    const transport = new Map<string, number>();
    for (const s of ships) transport.set(s.dealId, (transport.get(s.dealId) ?? 0) + n(s.rate));
    return deals
      .sort((a, b) => a.dealNo - b.dealNo)
      .map((d) =>
        dealPnl({
          dealNo: d.dealNo,
          qty: d.qty,
          customerRate: d.customerRate,
          vendorRate: d.vendorRate,
          freightRate: d.freightRate,
          otherCostRate: d.otherCostRate,
          messageCost: d.messageCost,
          transportTotal: transport.get(d.id) ?? null,
        }),
      );
  }

  /** GET pnl: deals won in the range (default last 30 days). */
  async pnl(orgId: string, q: { from?: string; to?: string }, viewer?: Viewer) {
    const to = q.to && !Number.isNaN(Date.parse(q.to)) ? new Date(q.to) : new Date();
    const from = q.from && !Number.isNaN(Date.parse(q.from)) ? new Date(q.from) : new Date(to.getTime() - 30 * 86400_000);
    const ids = await this.wonDealIds(orgId, from, to, viewer);
    const deals = ids.length ? await this.pnlRows(orgId, ids) : [];
    return { from: from.toISOString(), to: to.toISOString(), deals, totals: pnlTotals(deals) };
  }

  // ---------------------------------------------------------------- vendor scorecard

  async vendorScorecards(orgId: string, vendorLeadId?: string) {
    const since = new Date(Date.now() - 180 * 86400_000);
    const settings = await this.trading.getSettings(orgId);
    const rfqs = await this.db.db
      .select({ vendorLeadId: tradeRfqs.vendorLeadId, sentAt: tradeRfqs.sentAt, repliedAt: tradeRfqs.repliedAt })
      .from(tradeRfqs)
      .where(and(eq(tradeRfqs.organizationId, orgId), isNotNull(tradeRfqs.sentAt), gte(tradeRfqs.sentAt, since), vendorLeadId ? eq(tradeRfqs.vendorLeadId, vendorLeadId) : sql`true`));
    const deals = await this.db.db
      .select()
      .from(tradeDeals)
      .where(and(eq(tradeDeals.organizationId, orgId), isNotNull(tradeDeals.chosenVendorLeadId), gte(tradeDeals.createdAt, since), vendorLeadId ? eq(tradeDeals.chosenVendorLeadId, vendorLeadId) : sql`true`));
    const dealIds = deals.map((d) => d.id);
    const [quotes, ships, complaints, items] = dealIds.length
      ? await Promise.all([
          this.db.db
            .select({ dealId: tradeVendorQuotes.dealId, vendorLeadId: tradeVendorQuotes.vendorLeadId, rate: tradeVendorQuotes.rate, createdAt: tradeVendorQuotes.createdAt })
            .from(tradeVendorQuotes)
            .where(and(eq(tradeVendorQuotes.organizationId, orgId), inArray(tradeVendorQuotes.dealId, dealIds)))
            .orderBy(tradeVendorQuotes.createdAt),
          this.db.db.select().from(tradeShipments).where(and(eq(tradeShipments.organizationId, orgId), inArray(tradeShipments.dealId, dealIds))),
          this.db.db
            .select({ dealId: tradeComplaints.dealId, fault: tradeComplaints.fault })
            .from(tradeComplaints)
            .where(and(eq(tradeComplaints.organizationId, orgId), inArray(tradeComplaints.dealId, dealIds))),
          this.db.db.select({ dealId: tradeDealItems.dealId, spec: tradeDealItems.spec }).from(tradeDealItems).where(inArray(tradeDealItems.dealId, dealIds)),
        ])
      : [[], [], [], []];

    const inputs = new Map<string, VendorScoreInput>();
    const get = (v: string) => {
      let x = inputs.get(v);
      if (!x) {
        x = { vendorLeadId: v, replyMinutes: [], rfqsSent: 0, rateChecks: [], qcResults: [], thickness: [], breakage: [], complaints: 0, deals: 0 };
        inputs.set(v, x);
      }
      return x;
    };
    for (const r of rfqs) {
      const x = get(r.vendorLeadId);
      x.rfqsSent++;
      if (r.repliedAt && r.sentAt) x.replyMinutes.push(Math.max(0, (r.repliedAt.getTime() - r.sentAt.getTime()) / 60_000));
    }
    for (const d of deals) {
      const v = d.chosenVendorLeadId!;
      const x = get(v);
      x.deals++;
      const first = quotes.find((q) => q.dealId === d.id && q.vendorLeadId === v && n(q.rate) > 0);
      if (first && n(d.vendorRate) > 0 && (WON as string[]).includes(d.stage)) x.rateChecks.push({ quoted: n(first.rate), final: n(d.vendorRate) });
      for (const s of ships.filter((s) => s.dealId === d.id)) {
        if (s.qcMatchPct !== null || s.status === 'qc_failed' || s.customerQcOkAt) {
          x.qcResults.push(s.status !== 'qc_failed' && !!s.customerQcOkAt && (s.qcMatchPct ?? 100) >= settings.qcPhotoMatchMin);
        }
        if (s.deliveredAt && n(d.qty) > 0) x.breakage.push({ broken: n(s.breakageQty), qty: n(d.qty) });
      }
      const measured = n((d.metadata as Record<string, unknown>)?.qcThicknessMm);
      const spec = n(items.find((i) => i.dealId === d.id)?.spec?.thicknessMm);
      if (measured > 0 && spec > 0) x.thickness.push({ specMm: spec, measuredMm: measured });
      x.complaints += complaints.filter((c) => c.dealId === d.id && c.fault === 'vendor').length;
    }
    const names = await this.trading.leadNames(orgId, [...inputs.keys()]);
    return [...inputs.values()]
      .map(scoreVendor)
      .map((s) => ({ ...s, vendorName: names.get(s.vendorLeadId) ?? null }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  }

  // ---------------------------------------------------------------- autonomy promotion

  async promotionSuggestions(orgId: string) {
    const settings = await this.trading.getSettings(orgId);
    const rows = await this.db.db
      .select({ trigger: tradeApprovals.trigger, payload: tradeApprovals.payload, status: tradeApprovals.status, counterValue: tradeApprovals.counterValue })
      .from(tradeApprovals)
      .where(and(eq(tradeApprovals.organizationId, orgId), gte(tradeApprovals.createdAt, new Date(Date.now() - 14 * 86400_000))));
    return suggestPromotions(
      rows.map((r) => ({ trigger: r.trigger, payloadKind: typeof r.payload?.kind === 'string' ? r.payload.kind : null, status: r.status, counterValue: r.counterValue })),
      (step) => stepAutonomy(settings, step),
    );
  }

  /** Daily: tell the owners about steps ready for "auto" (only new suggestions). */
  async promotionTick(): Promise<void> {
    const orgs = await this.db.db.select({ id: organizations.id }).from(organizations).where(sql`${organizations.settings}->'trading'->>'enabled' = 'true'`);
    for (const org of orgs) {
      try {
        const list = await this.promotionSuggestions(org.id);
        if (!list.length) continue;
        const owners = await this.alerts.managers(org.id);
        const text = list.map((s) => `${s.step}: ${s.unedited} of ${s.approvals} approvals (${s.uneditedPct}%) were OK without changes in 14 days`).join('\n');
        await this.alerts.notify(org.id, owners, 'Trading: ready for auto', `These steps can run on auto (Trading settings → autonomy):\n${text}`, { kind: 'trading_promotion', steps: list.map((s) => s.step) });
      } catch (e) {
        this.logger.warn(`promotion check for org ${org.id} failed: ${(e as Error).message}`);
      }
    }
  }
}
