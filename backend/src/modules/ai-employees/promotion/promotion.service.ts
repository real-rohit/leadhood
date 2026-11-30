import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeGrants } from '../../../core/database/schema/ai_employees_v2.js';
import { aiEmployeeRuns } from '../../../core/database/schema/ai_employees.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { HOLD_DEFAULTS, textRef, type ActorKind, type GrantMode, type Tier } from '../contracts.js';
import { EnginePortsRegistry } from '../engine/engine-ports.js';
import { JournalService } from '../journal/journal.service.js';

type Row = Record<string, unknown>;

/** Tiers a promotion may raise to Auto (P3). T3 waits for P5; T4, T6, T7, T8 never. */
export const PROMOTABLE_TIERS: readonly Tier[] = [1, 2];
/** One mode down per demotion (plan §3: three undos or rejects in 7 days demote one mode). */
export const DEMOTE: Record<GrantMode, GrantMode> = { auto: 'ask', ask: 'suggest', suggest: 'off', off: 'off' };

/** Pure: is a promotion due for these hold numbers? (≥ 20 decided, ≥ 90 % approved without an edit.) */
export function promotionDue(input: { decided: number; approvedUnedited: number }): boolean {
  return input.decided >= HOLD_DEFAULTS.promotionMinHolds && input.approvedUnedited / input.decided >= HOLD_DEFAULTS.promotionUneditedShare;
}

/** Pure: is a demotion due? Undos + rejects + "wrong" samples + unknown steps in 7 days. */
export function demotionDue(strikes: number): boolean {
  return strikes >= HOLD_DEFAULTS.demoteAfterUndosIn7Days;
}

/**
 * P3 (plan §3 "Promotion", "weekly sample"): offers the next mode for a tool the employee keeps
 * getting approved without edits; demotes a tool one mode after repeated undos, rejects, wrong
 * samples or unknown steps. Offers are owner decisions (never automatic); demotions are automatic.
 * Offers are `promotion_offer` run rows (the Promotions list reads them).
 */
@Injectable()
export class PromotionService {
  private readonly logger = new Logger(PromotionService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly journal?: JournalService,
    @Optional() private readonly ports?: EnginePortsRegistry,
  ) {}

  private async rows(q: ReturnType<typeof sql>): Promise<Row[]> {
    return (await this.database.db.execute(q)) as unknown as Row[];
  }

  /** The live mode for a tool (tool row wins over its tier row); null = no grant. */
  private async modeOf(employeeId: string, tier: number, tool: string): Promise<GrantMode | null> {
    const [g] = await this.rows(sql`
      SELECT mode FROM ai_employee_grants
      WHERE employee_id = ${employeeId} AND tier = ${tier} AND (tool = ${tool} OR tool IS NULL)
        AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
      ORDER BY (tool IS NULL), created_at DESC LIMIT 1`);
    return (g?.mode as GrantMode) ?? null;
  }

  /** Daily: new promotion offers. */
  async scanPromotions(): Promise<number> {
    const stats = await this.rows(sql`
      SELECT h.organization_id, h.employee_id, h.tool, max(h.tier)::int AS tier,
             count(*) FILTER (WHERE h.status IN ('approved', 'executed', 'rejected'))::int AS decided,
             count(*) FILTER (WHERE h.status IN ('approved', 'executed') AND h.edited_args IS NULL)::int AS unedited,
             e.name AS employee_name
      FROM ai_employee_holds h JOIN ai_employees e ON e.id = h.employee_id
      WHERE h.created_at > now() - interval '30 days' AND e.deleted_at IS NULL AND e.phase = 'live'
        AND COALESCE(e.template, '') <> 'browser_panel'
      GROUP BY h.organization_id, h.employee_id, h.tool, e.name`);
    let n = 0;
    for (const s of stats) {
      const tier = Number(s.tier) as Tier;
      if (!PROMOTABLE_TIERS.includes(tier) || !promotionDue({ decided: Number(s.decided), approvedUnedited: Number(s.unedited) })) continue;
      const employeeId = String(s.employee_id);
      const tool = String(s.tool);
      if ((await this.modeOf(employeeId, tier, tool)) === 'auto') continue;
      const open = await this.rows(sql`
        SELECT 1 FROM ai_employee_runs WHERE employee_id = ${employeeId} AND duty_kind = 'promotion_offer'
          AND outcome ->> 'tool' = ${tool} AND started_at > now() - interval '30 days' LIMIT 1`);
      if (open.length) continue;
      const organizationId = String(s.organization_id);
      await this.database.db.insert(aiEmployeeRuns).values({
        organizationId,
        employeeId,
        dutyKind: 'promotion_offer',
        trigger: 'schedule',
        status: 'done',
        finishedAt: new Date(),
        outcome: { summary: `${s.unedited}/${s.decided} approved without edits`, tool, tier, toMode: 'auto', approved: Number(s.unedited), total: Number(s.decided), status: 'open' } as never,
      });
      const owners = await this.rows(sql`SELECT user_id FROM organization_memberships WHERE organization_id = ${organizationId} AND role = 'owner'`);
      for (const o of owners) {
        await this.ports?.get()?.push({ organizationId, userId: String(o.user_id), employeeId, text: textRef('push.promotion_offer', { employeeName: String(s.employee_name ?? ''), tool }) }).catch(() => undefined);
      }
      n++;
    }
    return n;
  }

  /** The owner accepts (a `promotion` grant: Auto for that tool) or declines an offer. */
  async decidePromotion(organizationId: string, offerId: string, accept: boolean, by: { kind: ActorKind; userId: string; isOwner: boolean }) {
    if ((by.kind !== 'human' && by.kind !== 'super_admin') || !by.isOwner) throw new ForbiddenException('Only the owner accepts a promotion');
    const [offer] = await this.rows(sql`SELECT * FROM ai_employee_runs WHERE organization_id = ${organizationId} AND id = ${offerId}::uuid AND duty_kind = 'promotion_offer'`);
    if (!offer) throw new NotFoundException('Promotion not found');
    const o = (offer.outcome ?? {}) as Row;
    if (o.status !== 'open') throw new BadRequestException(`This promotion is already ${String(o.status)}`);
    const employeeId = String(offer.employee_id);
    if (accept) {
      await this.database.db.insert(aiEmployeeGrants).values({ organizationId, employeeId, tier: Number(o.tier), tool: String(o.tool), mode: 'auto', limits: {}, source: 'promotion', grantedBy: by.userId });
    }
    await this.database.db.execute(sql`
      UPDATE ai_employee_runs SET outcome = outcome || ${JSON.stringify({ status: accept ? 'accepted' : 'declined', decidedBy: by.userId })}::text::jsonb
      WHERE id = ${offerId}::uuid`);
    await this.journal?.write({ organizationId, employeeId, kind: 'grant_change', actorKind: by.kind, actorUserId: by.userId, tool: String(o.tool), after: { promotion: accept ? 'accepted' : 'declined', toMode: 'auto' } }).catch(() => undefined);
    return { offerId, status: accept ? 'accepted' : 'declined' };
  }

  async listPromotions(organizationId: string, employeeId: string) {
    return this.rows(sql`
      SELECT id, outcome, started_at FROM ai_employee_runs
      WHERE organization_id = ${organizationId} AND employee_id = ${employeeId} AND duty_kind = 'promotion_offer'
      ORDER BY started_at DESC LIMIT 50`);
  }

  /** Daily: demote a tool one mode after 3 strikes in 7 days (once per tool per week). */
  async scanDemotions(): Promise<number> {
    const strikes = await this.rows(sql`
      SELECT organization_id, employee_id, tool, count(*)::int AS strikes, max(tier)::int AS tier FROM (
        SELECT j.organization_id, j.employee_id, j.tool, j.tier FROM ai_employee_journal j
        WHERE j.created_at > now() - interval '7 days' AND j.kind IN ('undo', 'unknown_step') AND j.tool IS NOT NULL
        UNION ALL
        SELECT h.organization_id, h.employee_id, h.tool, h.tier FROM ai_employee_holds h
        WHERE h.decided_at > now() - interval '7 days' AND h.status = 'rejected'
      ) x GROUP BY organization_id, employee_id, tool`);
    let n = 0;
    for (const s of strikes) {
      if (!demotionDue(Number(s.strikes))) continue;
      const employeeId = String(s.employee_id);
      const tool = String(s.tool);
      const tier = Number(s.tier ?? 2);
      const mode = await this.modeOf(employeeId, tier, tool);
      if (!mode || mode === 'off') continue;
      const week = Math.floor(Date.now() / (7 * 86_400_000));
      const once = (await this.redis?.setIfNotExists(`aiemp:v2:demote:${employeeId}:${tool}:${week}`, '1', 8 * 86_400).catch(() => true)) ?? true;
      if (!once) continue;
      const organizationId = String(s.organization_id);
      const to = DEMOTE[mode];
      await this.database.db.insert(aiEmployeeGrants).values({ organizationId, employeeId, tier, tool, mode: to, limits: {}, source: 'promotion' });
      await this.journal?.write({ organizationId, employeeId, kind: 'grant_change', actorKind: 'system', tool, tier: tier as Tier, after: { demoted: { from: mode, to }, strikes: Number(s.strikes) }, result: textRef('diary.auto_paused', { cause: `demoted:${tool}` }) }).catch(() => undefined);
      n++;
    }
    return n;
  }

  /** A person marks a weekly-sample action wrong: it counts as an undo (a strike), not a revert. */
  async reviewSample(organizationId: string, journalRowId: string, verdict: 'right' | 'wrong', by: { kind: ActorKind; userId: string }) {
    if (by.kind !== 'human' && by.kind !== 'super_admin') throw new ForbiddenException('Only a person reviews the sample');
    const [row] = await this.rows(sql`SELECT employee_id, tool, tier, lead_id, run_id FROM ai_employee_journal WHERE organization_id = ${organizationId} AND id = ${journalRowId}::uuid`);
    if (!row) throw new NotFoundException('Action not found');
    if (verdict === 'wrong') {
      await this.journal?.write({ organizationId, employeeId: String(row.employee_id), kind: 'undo', actorKind: by.kind, actorUserId: by.userId, tool: (row.tool as string) ?? null, tier: (row.tier as Tier) ?? null, leadId: (row.lead_id as string) ?? null, runId: (row.run_id as string) ?? null, after: { weeklySampleWrong: journalRowId } });
    }
    return { rowId: journalRowId, verdict };
  }
}
