import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { loadBusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.query.js';
import { leadFollowups, leads } from '../../../core/database/schema/leads.js';
import { products } from '../../../core/database/schema/products.js';
import {
  leadLostReasons,
  winbackMarketChanges,
  winbackProposals,
} from '../../../core/database/schema/followups_v3.js';
import { FollowupsService } from '../followups.service.js';
import {
  WINBACK_LOOKBACK_DAYS,
  WINBACK_PROPOSAL_EXPIRY_DAYS,
  WINBACK_REASONS,
  featureOn,
  type LostReasonCode,
  type LostSnapshot,
} from './contracts.js';
import {
  dayKey,
  detectWinbackChange,
  wantedTerms,
  type CurrentProduct,
} from './winback.util.js';
import { UUID_RE, withOrg } from './followups-v3-db.util.js';
import { FollowupsV3SettingsService } from './followups-v3-settings.service.js';
import { FollowupContextDrafterService } from './followup-context-drafter.service.js';
import type { V3Viewer } from './lost-reason.service.js';

/** Marker on the follow-up row a win-back becomes (the worker lets it through the "lost" stop). */
export const WINBACK_RATIONALE_PREFIX = 'winback:';
export function isWinbackFollowup(
  f: { aiRationale?: string | null } | null | undefined,
): boolean {
  return String(f?.aiRationale || '').startsWith(WINBACK_RATIONALE_PREFIX);
}

/** Lost leads checked per scan. */
const SCAN_LEADS = 300;

/**
 * P14 win-back (docs/ai/top-seller-agent-deep-dive-2026-11.md §4.9). When the reason a lead was lost has
 * changed, ONE proposal per lead with the true reason; the owner or the lead's agent approves in bulk; an
 * approved proposal becomes a normal follow-up row, so every don't-disturb, opt-out, send-hour, rate, window
 * and template rule of the worker applies. Capped per day; nothing is sent without an approval.
 */
@Injectable()
export class WinbackService {
  private readonly logger = new Logger(WinbackService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: FollowupsV3SettingsService,
    private readonly drafter: FollowupContextDrafterService,
    private readonly moduleRef: ModuleRef,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followups: FollowupsService,
  ) {}

  private async catalogStillNotStocked(
    organizationId: string,
    wanted: string | null | undefined,
  ): Promise<boolean> {
    if (!wanted) return false;
    try {
      const { CatalogKnowledgeLookupService } =
        await import('../../products/catalog-knowledge/catalog-knowledge-lookup.service.js');
      const svc = this.moduleRef.get(CatalogKnowledgeLookupService, {
        strict: false,
      });
      const r = await svc.lookup(organizationId, wanted);
      return r.kind === 'not_stocked';
    } catch {
      return false;
    }
  }

  private async todayCount(
    organizationId: string,
    day: string,
    statuses?: string[],
  ) {
    const [row] = await withOrg<any[]>(this.database.db, organizationId, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(winbackProposals)
        .where(
          and(
            eq(winbackProposals.organizationId, organizationId),
            statuses
              ? inArray(winbackProposals.status, statuses)
              : eq(winbackProposals.dayKey, day),
            statuses
              ? sql`${winbackProposals.decidedAt} >= now() - interval '1 day'`
              : undefined,
          ),
        ),
    );
    return Number(row?.n || 0);
  }

  /**
   * Find lost leads whose reason changed and make proposals (within the daily cap). `dryRun` only lists
   * what would be proposed and spends nothing.
   */
  async scan(organizationId: string, opts: { dryRun?: boolean } = {}) {
    const s = await this.settings.get(organizationId);
    if (!featureOn(s, 'winBack'))
      return {
        proposed: 0,
        candidates: [] as any[],
        reason: 'win-back is off',
      };
    const day = dayKey(new Date());
    let room = s.winBackDailyCap - (await this.todayCount(organizationId, day));
    if (room <= 0 && !opts.dryRun)
      return { proposed: 0, candidates: [], reason: 'daily cap reached' };
    const since = new Date(Date.now() - WINBACK_LOOKBACK_DAYS * 86_400_000);
    const cooldown = new Date(Date.now() - s.winBackCooldownDays * 86_400_000);
    const lost = (await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .select({
          r: leadLostReasons,
          conversationId: leads.conversationId,
          stageId: leads.stageId,
        })
        .from(leadLostReasons)
        .innerJoin(leads, eq(leads.id, leadLostReasons.leadId))
        .where(
          and(
            eq(leadLostReasons.organizationId, organizationId),
            eq(leads.organizationId, organizationId),
            inArray(leadLostReasons.reason, [...WINBACK_REASONS]),
            gt(leadLostReasons.lostAt, since),
            sql`${leads.deletedAt} is null`,
            sql`not exists (select 1 from winback_proposals p where p.lead_id = ${leads.id}
                 and (p.status in ('proposed','approved','queued') or (p.status = 'sent' and p.updated_at > ${cooldown.toISOString()}::timestamptz)
                      or (p.status = 'rejected' and p.updated_at > ${cooldown.toISOString()}::timestamptz)))`,
          ),
        )
        .orderBy(desc(leadLostReasons.lostAt))
        .limit(SCAN_LEADS),
    )) as any[];
    if (!lost.length)
      return {
        proposed: 0,
        candidates: [],
        reason: 'no lost leads with a reason that can change',
      };

    // Current catalog: the products in the snapshots + products added after the oldest loss.
    const ids = [
      ...new Set(
        lost
          .flatMap((x) =>
            ((x.r.snapshot as LostSnapshot).products || []).map((p) => p.id),
          )
          .filter((i) => UUID_RE.test(i)),
      ),
    ];
    const oldest = lost.reduce(
      (m, x) => (x.r.lostAt < m ? x.r.lostAt : m),
      new Date(),
    );
    const rows = await this.database.db
      .select({
        id: products.id,
        name: products.name,
        price: products.basePrice,
        isActive: products.isActive,
        createdAt: products.createdAt,
        categoryId: products.categoryId,
        text: sql<string>`coalesce(${products.description}, '')`,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          sql`${products.deletedAt} is null`,
          or(
            ids.length ? inArray(products.id, ids) : sql`false`,
            gt(products.createdAt, oldest),
          ),
        ),
      )
      .limit(3000);
    const current: CurrentProduct[] = rows.map((p) => ({
      ...p,
      price: p.price != null ? Number(p.price) : null,
      text: String(p.text || '').slice(0, 400),
    }));
    const freight = (await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .select()
        .from(winbackMarketChanges)
        .where(
          and(
            eq(winbackMarketChanges.organizationId, organizationId),
            gt(winbackMarketChanges.createdAt, oldest),
          ),
        ),
    )) as any[];

    const kindWords = (await loadBusinessVocabulary(this.database, organizationId)).kindWords;
    const candidates: any[] = [];
    let proposed = 0;
    for (const x of lost) {
      const snap = (x.r.snapshot || {}) as LostSnapshot;
      const stillNotStocked =
        (x.r.reason === 'not_stocked' || x.r.reason === 'shade_or_design') &&
        wantedTerms(snap.wanted, kindWords).length
          ? await this.catalogStillNotStocked(organizationId, snap.wanted)
          : false;
      const ev = detectWinbackChange({
        reason: x.r.reason as LostReasonCode,
        snapshot: snap,
        lostAt: new Date(x.r.lostAt),
        products: current,
        stillNotStocked,
        freightChanges: freight.map((f) => ({
          id: f.id,
          city: f.city,
          note: f.note,
          createdAt: new Date(f.createdAt),
        })),
        minDropPercent: s.winBackMinPriceDropPercent,
        kindWords,
      });
      if (!ev) continue;
      candidates.push({
        leadId: x.r.leadId,
        reason: x.r.reason,
        change: ev.kind,
        text: ev.reason,
      });
      if (opts.dryRun) continue;
      if (room <= 0) break;
      const draft = x.conversationId
        ? await this.drafter.draftForLead(
            organizationId,
            x.r.leadId,
            x.conversationId,
            { trueReason: ev.reason, productName: ev.productName ?? null },
          )
        : ({ ok: false, reason: 'no chat' } as const);
      if (!draft.ok || draft.draft.hits.length) {
        this.logger.log(
          `win-back for ${x.r.leadId} not proposed: ${draft.ok ? draft.draft.hits.map((h) => h.kind).join(',') : draft.reason}`,
        );
        continue;
      }
      const inserted = await withOrg(this.database.db, organizationId, (tx) =>
        tx
          .insert(winbackProposals)
          .values({
            organizationId,
            leadId: x.r.leadId,
            conversationId: x.conversationId,
            lostReason: x.r.reason,
            changeKind: ev.kind,
            reasonText: ev.reason,
            evidence: {
              productId: ev.productId ?? null,
              productName: ev.productName ?? null,
              oldPrice: ev.oldPrice ?? null,
              newPrice: ev.newPrice ?? null,
              freightChangeId: ev.freightChangeId ?? null,
            },
            message: draft.draft.message,
            dayKey: day,
            costUsd: String(draft.draft.costUsd),
          })
          .onConflictDoNothing()
          .returning({ id: winbackProposals.id }),
      );
      if ((inserted as any[]).length) {
        proposed++;
        room--;
      }
    }
    return { proposed, candidates, reason: null };
  }

  async list(v: V3Viewer, opts: { status?: string; limit?: number } = {}) {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 100));
    const rows = (await withOrg(this.database.db, v.organizationId, (tx) =>
      tx
        .select({
          p: winbackProposals,
          leadName: leads.name,
          assignedUserId: leads.assignedUserId,
        })
        .from(winbackProposals)
        .innerJoin(leads, eq(leads.id, winbackProposals.leadId))
        .where(
          and(
            eq(winbackProposals.organizationId, v.organizationId),
            eq(leads.organizationId, v.organizationId),
            opts.status ? eq(winbackProposals.status, opts.status) : undefined,
            v.role === 'agent' ? eq(leads.assignedUserId, v.userId) : undefined,
          ),
        )
        .orderBy(desc(winbackProposals.createdAt))
        .limit(limit),
    )) as any[];
    const s = await this.settings.get(v.organizationId);
    return {
      enabled: featureOn(s, 'winBack'),
      dailyCap: s.winBackDailyCap,
      queuedToday: await this.todayCount(v.organizationId, dayKey(new Date()), [
        'queued',
        'sent',
        'approved',
      ]),
      items: rows.map((r) => ({
        id: r.p.id,
        leadId: r.p.leadId,
        leadName: r.leadName,
        lostReason: r.p.lostReason,
        changeKind: r.p.changeKind,
        reasonText: r.p.reasonText,
        evidence: r.p.evidence,
        message: r.p.message,
        status: r.p.status,
        skipReason: r.p.skipReason,
        createdAt: r.p.createdAt,
        decidedAt: r.p.decidedAt,
      })),
    };
  }

  /** Approve or reject in bulk. Approved ones become follow-ups now, within the daily cap; the rest wait. */
  async decide(
    v: V3Viewer,
    ids: string[],
    action: 'approve' | 'reject',
    editedMessage?: Record<string, string>,
  ) {
    if (!['approve', 'reject'].includes(action))
      throw new BadRequestException('Action must be approve or reject');
    const clean = [...new Set(ids)]
      .filter((i) => UUID_RE.test(i))
      .slice(0, 200);
    if (!clean.length)
      throw new BadRequestException('Pick at least one proposal');
    const s = await this.settings.get(v.organizationId);
    if (action === 'approve' && !featureOn(s, 'winBack'))
      throw new BadRequestException('Win-back is switched off');
    const rows = (await withOrg(this.database.db, v.organizationId, (tx) =>
      tx
        .select({ p: winbackProposals, assignedUserId: leads.assignedUserId })
        .from(winbackProposals)
        .innerJoin(leads, eq(leads.id, winbackProposals.leadId))
        .where(
          and(
            eq(winbackProposals.organizationId, v.organizationId),
            inArray(winbackProposals.id, clean),
            eq(winbackProposals.status, 'proposed'),
          ),
        ),
    )) as any[];
    if (v.role === 'agent' && rows.some((r) => r.assignedUserId !== v.userId)) {
      throw new ForbiddenException('You can decide only on your own leads');
    }
    let room =
      s.winBackDailyCap -
      (await this.todayCount(v.organizationId, dayKey(new Date()), [
        'queued',
        'sent',
        'approved',
      ]));
    const out = { approved: 0, queued: 0, rejected: 0, waitingForCap: 0 };
    for (const r of rows) {
      const p = r.p;
      if (action === 'reject') {
        await this.setStatus(v.organizationId, p.id, {
          status: 'rejected',
          decidedBy: v.userId,
          decidedAt: new Date(),
        });
        out.rejected++;
        continue;
      }
      const message =
        String(editedMessage?.[p.id] ?? p.message)
          .trim()
          .slice(0, 1000) || p.message;
      out.approved++;
      if (room <= 0 || !p.conversationId) {
        await this.setStatus(v.organizationId, p.id, {
          status: 'approved',
          message,
          decidedBy: v.userId,
          decidedAt: new Date(),
        });
        out.waitingForCap++;
        continue;
      }
      const followupId = await this.queue(v.organizationId, p, message);
      await this.setStatus(v.organizationId, p.id, {
        status: 'queued',
        message,
        followupId,
        decidedBy: v.userId,
        decidedAt: new Date(),
      });
      room--;
      out.queued++;
    }
    return out;
  }

  /** Approved proposal → a scheduled follow-up row due now (the worker sends it with every guard). */
  private async queue(
    organizationId: string,
    p: any,
    message: string,
  ): Promise<string> {
    const [row] = await this.database.db
      .insert(leadFollowups)
      .values({
        organizationId,
        leadId: p.leadId,
        conversationId: p.conversationId,
        type: 'ai_initiated',
        status: 'scheduled',
        subject: `Win-back: ${String(p.changeKind).replace(/_/g, ' ')}`,
        plannedMessage: message,
        aiRationale: `${WINBACK_RATIONALE_PREFIX}${p.id} ${p.reasonText}`.slice(
          0,
          1000,
        ),
        dueAt: new Date(),
      } as any)
      .returning({ id: leadFollowups.id });
    await this.followups.deferFollowup(
      organizationId,
      row.id,
      new Date(Date.now() + 5_000),
      'win-back approved',
    );
    return row.id;
  }

  private async setStatus(
    organizationId: string,
    id: string,
    set: Record<string, unknown>,
  ) {
    await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .update(winbackProposals)
        .set({ ...set, updatedAt: new Date() })
        .where(
          and(
            eq(winbackProposals.id, id),
            eq(winbackProposals.organizationId, organizationId),
          ),
        ),
    );
  }

  /** Job: queue approved ones the cap held back, mirror follow-up results, expire stale proposals. */
  async housekeeping(organizationId: string) {
    const s = await this.settings.get(organizationId);
    const expiry = new Date(
      Date.now() - WINBACK_PROPOSAL_EXPIRY_DAYS * 86_400_000,
    );
    await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .update(winbackProposals)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(
          and(
            eq(winbackProposals.organizationId, organizationId),
            eq(winbackProposals.status, 'proposed'),
            lt(winbackProposals.createdAt, expiry),
          ),
        ),
    );
    const queued = (await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .select()
        .from(winbackProposals)
        .where(
          and(
            eq(winbackProposals.organizationId, organizationId),
            eq(winbackProposals.status, 'queued'),
          ),
        )
        .limit(200),
    )) as any[];
    for (const p of queued) {
      if (!p.followupId) continue;
      const [f] = await this.database.db
        .select({
          status: leadFollowups.status,
          outcome: leadFollowups.outcome,
        })
        .from(leadFollowups)
        .where(
          and(
            eq(leadFollowups.id, p.followupId),
            eq(leadFollowups.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!f || f.status === 'scheduled') continue;
      await this.setStatus(
        organizationId,
        p.id,
        f.status === 'completed' &&
          !/^deferred|cancel|skip/i.test(String(f.outcome || ''))
          ? { status: 'sent' }
          : {
              status: 'skipped',
              skipReason: String(f.outcome || f.status).slice(0, 200),
            },
      );
    }
    if (!featureOn(s, 'winBack')) return;
    let room =
      s.winBackDailyCap -
      (await this.todayCount(organizationId, dayKey(new Date()), [
        'queued',
        'sent',
        'approved',
      ]));
    if (room <= 0) return;
    const waiting = (await withOrg(this.database.db, organizationId, (tx) =>
      tx
        .select()
        .from(winbackProposals)
        .where(
          and(
            eq(winbackProposals.organizationId, organizationId),
            eq(winbackProposals.status, 'approved'),
          ),
        )
        .orderBy(winbackProposals.decidedAt)
        .limit(room),
    )) as any[];
    for (const p of waiting) {
      if (room-- <= 0 || !p.conversationId) break;
      const followupId = await this.queue(organizationId, p, p.message);
      await this.setStatus(organizationId, p.id, {
        status: 'queued',
        followupId,
      });
    }
  }

  async addMarketChange(v: V3Viewer, city: string, note: string) {
    if (!['owner', 'admin', 'manager', 'super_admin'].includes(v.role))
      throw new ForbiddenException(
        'Only an owner, admin or manager can record this',
      );
    const c = String(city || '')
      .trim()
      .slice(0, 120);
    const n = String(note || '')
      .trim()
      .slice(0, 500);
    if (!c || !n)
      throw new BadRequestException('Give the city and what changed');
    const [row] = await withOrg<any[]>(
      this.database.db,
      v.organizationId,
      (tx) =>
        tx
          .insert(winbackMarketChanges)
          .values({
            organizationId: v.organizationId,
            kind: 'freight_changed',
            city: c,
            note: n,
            createdBy: v.userId,
          })
          .returning(),
    );
    return row;
  }

  async listMarketChanges(v: V3Viewer) {
    return withOrg(this.database.db, v.organizationId, (tx) =>
      tx
        .select()
        .from(winbackMarketChanges)
        .where(eq(winbackMarketChanges.organizationId, v.organizationId))
        .orderBy(desc(winbackMarketChanges.createdAt))
        .limit(100),
    );
  }
}
