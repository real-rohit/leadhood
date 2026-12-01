import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leadActivities,
  leadProducts,
  leads,
  leadStages,
} from '../../../core/database/schema/leads.js';
import { products } from '../../../core/database/schema/products.js';
import { leadLostReasons } from '../../../core/database/schema/followups_v3.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  LOST_REASON_AI_OP,
  LOST_REASON_LABEL,
  LOST_REASONS,
  type LostReasonCode,
  type LostSnapshot,
} from './contracts.js';
import {
  isLostReason,
  LOST_REASON_SCHEMA,
  LOST_REASON_SYSTEM,
  lostReasonFromText,
  lostReasonPrompt,
} from './lost-reasons.util.js';
import { UUID_RE, withOrg } from './followups-v3-db.util.js';
import { FollowupsV3SettingsService } from './followups-v3-settings.service.js';
import { LeadKnowledgeService } from './lead-knowledge.service.js';

export type V3Viewer = { organizationId: string; userId: string; role: string };

/** Leads classified per scheduler tick (prod DB has 2 CPUs; each may cost one Haiku call). */
const LOST_PER_TICK = 10;
/** Only leads marked lost in the last N days are picked up by the job (older ones: backfill script). */
const LOST_SWEEP_DAYS = 3;

/**
 * P14 lost reasons: one reason from a fixed list per lost lead (code first, one cheap model call only when
 * the staff note does not say), with a snapshot of what was true then (prices quoted, what they wanted,
 * city) for win-back. Staff confirm or change it; a staff answer is never overwritten by the job.
 */
@Injectable()
export class LostReasonService {
  private readonly logger = new Logger(LostReasonService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: FollowupsV3SettingsService,
    private readonly knowledge: LeadKnowledgeService,
    private readonly aiCore: AiCoreService,
  ) {}

  /** Newly lost leads without a reason yet (job). */
  async sweep(organizationId: string): Promise<number> {
    if (!(await this.settings.on(organizationId, 'lostReasons'))) return 0;
    const since = new Date(Date.now() - LOST_SWEEP_DAYS * 86_400_000);
    const rows = await this.database.db
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leadStages.kind, 'lost' as any),
          gt(leads.updatedAt, since),
          isNull(leads.deletedAt),
          sql`not exists (select 1 from lead_lost_reasons r where r.lead_id = ${leads.id})`,
        ),
      )
      .orderBy(desc(leads.updatedAt))
      .limit(LOST_PER_TICK);
    let n = 0;
    for (const r of rows) {
      if (
        await this.classify(organizationId, r.id).catch((e) =>
          this.logger.warn(`lost reason ${r.id}: ${e?.message || e}`),
        )
      )
        n++;
    }
    return n;
  }

  /** The staff note written with the move to Lost (stage_change activity), and when. */
  private async lostNote(organizationId: string, leadId: string) {
    const [act] = await this.database.db
      .select({
        id: leadActivities.id,
        description: leadActivities.description,
        createdAt: leadActivities.createdAt,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.type, 'stage_change' as any),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(1);
    const calls = await this.database.db
      .select({ description: leadActivities.description })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.type, 'call' as any),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(3);
    return {
      act,
      callNotes: calls
        .map((c) => c.description)
        .join('\n')
        .slice(0, 1500),
    };
  }

  /** What was true at the loss: prices of the products in play, city. */
  private async snapshot(
    organizationId: string,
    leadId: string,
    k: Awaited<ReturnType<LeadKnowledgeService['load']>>,
    wanted: string | null,
  ): Promise<LostSnapshot> {
    const lp = await this.database.db
      .select({
        id: products.id,
        name: products.name,
        price: products.basePrice,
        categoryId: products.categoryId,
      })
      .from(leadProducts)
      .innerJoin(products, eq(products.id, leadProducts.productId))
      .where(
        and(
          eq(leadProducts.leadId, leadId),
          eq(products.organizationId, organizationId),
        ),
      )
      .limit(10);
    const quoted = new Map<
      string,
      { id: string; name: string; price: number | null; unit?: string | null }
    >();
    for (const p of k?.deal?.strict.lastPrices || []) {
      if (UUID_RE.test(p.productKey))
        quoted.set(p.productKey, {
          id: p.productKey,
          name: p.productName || '',
          price: p.amount,
          unit: p.unit,
        });
    }
    for (const p of lp)
      if (!quoted.has(p.id))
        quoted.set(p.id, {
          id: p.id,
          name: p.name,
          price: p.price != null ? Number(p.price) : null,
        });
    return {
      products: [...quoted.values()].slice(0, 10),
      wanted: wanted || null,
      city: k?.known.city || null,
      categoryIds: [
        ...new Set(lp.map((p) => p.categoryId).filter((x): x is string => !!x)),
      ],
    };
  }

  /** Classify one lost lead (no-op when a staff reason exists). Returns true when a row was written. */
  async classify(organizationId: string, leadId: string): Promise<boolean> {
    const [existing] = await withOrg<any[]>(
      this.database.db,
      organizationId,
      (tx) =>
        tx
          .select()
          .from(leadLostReasons)
          .where(
            and(
              eq(leadLostReasons.organizationId, organizationId),
              eq(leadLostReasons.leadId, leadId),
            ),
          )
          .limit(1),
    );
    if (existing?.source === 'staff') return false;
    const k = await this.knowledge.load(organizationId, leadId);
    if (!k) return false;
    const { act, callNotes } = await this.lostNote(organizationId, leadId);
    const note = act?.description || '';
    let reason: LostReasonCode;
    let detail = '';
    let wanted = '';
    let confidence: 'high' | 'medium' | 'low' = 'medium';
    let model: string | null = null;
    let cost = 0;
    const byCode = lostReasonFromText(note);
    if (byCode?.sure) {
      reason = byCode.code;
      detail = note.slice(0, 200);
      confidence = 'high';
    } else {
      const chat = k.chat
        .slice(-12)
        .map((m) => `${m.role.toUpperCase()}: ${m.text.slice(0, 200)}`)
        .join('\n');
      try {
        const out = await this.aiCore.generateStructured<{
          reason: string;
          detail: string;
          wanted: string;
          confidence: string;
        }>(
          organizationId,
          LOST_REASON_AI_OP,
          lostReasonPrompt({ staffNote: note, chat, callNotes }),
          LOST_REASON_SCHEMA as any,
          LOST_REASON_SYSTEM,
          'low',
        );
        reason = isLostReason(out?.reason)
          ? out.reason
          : byCode?.code || 'other';
        detail = String(out?.detail || '').slice(0, 300);
        wanted = String(out?.wanted || '').slice(0, 120);
        confidence = (['high', 'medium', 'low'] as const).includes(
          out?.confidence as any,
        )
          ? (out.confidence as any)
          : 'low';
        model = 'route:' + LOST_REASON_AI_OP;
        cost = 0.001;
      } catch (err) {
        this.logger.warn(
          `lost reason model call failed for ${leadId}: ${String((err as Error)?.message || err)}`,
        );
        reason = byCode?.code || 'other';
        confidence = 'low';
      }
    }
    const snapshot = await this.snapshot(
      organizationId,
      leadId,
      k,
      wanted ||
        (reason === 'not_stocked' || reason === 'shade_or_design'
          ? k.known.product || null
          : null),
    );
    await this.upsert(organizationId, leadId, {
      reason,
      detail,
      source: 'ai',
      confidence,
      snapshot,
      lostAt: act?.createdAt ?? new Date(),
      sourceRef: act ? `lead_activities:${act.id}` : null,
      model,
      costUsd: cost,
    });
    return true;
  }

  private async upsert(
    organizationId: string,
    leadId: string,
    v: Record<string, any>,
  ) {
    await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .insert(leadLostReasons)
        .values({
          organizationId,
          leadId,
          ...v,
          costUsd: String(v.costUsd ?? 0),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: leadLostReasons.leadId,
          set: { ...v, costUsd: String(v.costUsd ?? 0), updatedAt: new Date() },
          where: sql`${leadLostReasons.organizationId} = ${organizationId}`,
        }),
    );
  }

  private async assertLeadAccess(v: V3Viewer, leadId: string) {
    if (!UUID_RE.test(leadId)) throw new BadRequestException('Invalid lead');
    const [lead] = await this.database.db
      .select({ id: leads.id, assignedUserId: leads.assignedUserId })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, v.organizationId)),
      )
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    if (v.role === 'agent' && lead.assignedUserId !== v.userId)
      throw new ForbiddenException('This lead is not yours');
  }

  /** Staff confirm or change a reason (other needs a text). */
  async set(
    v: V3Viewer,
    leadId: string,
    reason: string,
    detail?: string | null,
  ) {
    await this.assertLeadAccess(v, leadId);
    if (!isLostReason(reason))
      throw new BadRequestException('Unknown lost reason');
    if (reason === 'other' && !String(detail || '').trim())
      throw new BadRequestException('Say what the other reason is');
    const [existing] = await withOrg<any[]>(
      this.database.db,
      v.organizationId,
      (tx) =>
        tx
          .select()
          .from(leadLostReasons)
          .where(
            and(
              eq(leadLostReasons.organizationId, v.organizationId),
              eq(leadLostReasons.leadId, leadId),
            ),
          )
          .limit(1),
    );
    const k = existing
      ? null
      : await this.knowledge.load(v.organizationId, leadId);
    await this.upsert(v.organizationId, leadId, {
      reason,
      detail: String(detail ?? existing?.detail ?? '').slice(0, 300) || null,
      source: 'staff',
      confidence: null,
      // The insert half of the upsert needs every NOT NULL column, also when the row exists.
      snapshot: existing
        ? existing.snapshot
        : await this.snapshot(v.organizationId, leadId, k, null),
      lostAt: existing ? existing.lostAt : new Date(),
      confirmedBy: v.userId,
      confirmedAt: new Date(),
    });
    return this.get(v, leadId);
  }

  async get(v: V3Viewer, leadId: string) {
    await this.assertLeadAccess(v, leadId);
    const [row] = await withOrg<any[]>(
      this.database.db,
      v.organizationId,
      (tx) =>
        tx
          .select()
          .from(leadLostReasons)
          .where(
            and(
              eq(leadLostReasons.organizationId, v.organizationId),
              eq(leadLostReasons.leadId, leadId),
            ),
          )
          .limit(1),
    );
    return row ? this.view(row) : null;
  }

  view(row: any) {
    return {
      leadId: row.leadId,
      reason: row.reason as LostReasonCode,
      label: LOST_REASON_LABEL[row.reason as LostReasonCode] || row.reason,
      detail: row.detail,
      source: row.source,
      confidence: row.confidence,
      confirmed: !!row.confirmedAt,
      lostAt: row.lostAt,
      snapshot: row.snapshot,
    };
  }

  /** Lost leads with their reason (unconfirmed first). Agents see their own leads only. */
  async list(
    v: V3Viewer,
    opts: { unconfirmed?: boolean; reason?: string; limit?: number } = {},
  ) {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    if (opts.reason && !isLostReason(opts.reason))
      throw new BadRequestException('Unknown lost reason');
    const rows = await withOrg(this.database.db, v.organizationId, (tx) =>
      tx
        .select({
          r: leadLostReasons,
          name: leads.name,
          assignedUserId: leads.assignedUserId,
        })
        .from(leadLostReasons)
        .innerJoin(leads, eq(leads.id, leadLostReasons.leadId))
        .where(
          and(
            eq(leadLostReasons.organizationId, v.organizationId),
            eq(leads.organizationId, v.organizationId),
            opts.unconfirmed ? isNull(leadLostReasons.confirmedAt) : undefined,
            opts.reason ? eq(leadLostReasons.reason, opts.reason) : undefined,
            v.role === 'agent' ? eq(leads.assignedUserId, v.userId) : undefined,
          ),
        )
        .orderBy(
          sql`${leadLostReasons.confirmedAt} is not null`,
          desc(leadLostReasons.lostAt),
        )
        .limit(limit),
    );
    const counts = await withOrg(this.database.db, v.organizationId, (tx) =>
      tx
        .select({
          reason: leadLostReasons.reason,
          n: sql<number>`count(*)::int`,
        })
        .from(leadLostReasons)
        .where(eq(leadLostReasons.organizationId, v.organizationId))
        .groupBy(leadLostReasons.reason),
    );
    return {
      reasons: LOST_REASONS.map((r) => ({
        code: r,
        label: LOST_REASON_LABEL[r],
      })),
      counts: Object.fromEntries((counts as any[]).map((c) => [c.reason, c.n])),
      items: (rows as any[]).map((x) => ({
        ...this.view(x.r),
        leadName: x.name,
      })),
    };
  }

  /** Ids of lead ids that belong to this org (bulk confirm guard). */
  async ownLeadIds(organizationId: string, ids: string[]) {
    const ok = ids.filter((i) => UUID_RE.test(i));
    if (!ok.length) return new Set<string>();
    const rows = await this.database.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(eq(leads.organizationId, organizationId), inArray(leads.id, ok)),
      );
    return new Set(rows.map((r) => r.id));
  }
}
