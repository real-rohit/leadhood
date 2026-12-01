import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { DqProposalKind } from '../../../core/database/schema/data_quality.js';
import { phoneMatchKey } from '../../../shared/utils/phone.util.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { LeadsService } from '../../leads/leads.service.js';
import { SalesService } from '../../sales/sales.service.js';
import {
  DQ_PROPOSAL_CONFIRMED_EVENT,
  type DataQualitySettings,
  type DqViewer,
} from '../contracts.js';
import {
  assertDqAdmin,
  isUuid,
  pgArray,
  rowsOf,
  withOrg,
} from '../dq-db.util.js';
import { realPhoneKeySql } from '../checks/data-health.service.js';
import { DqSettingsService } from '../dq-settings.service.js';
import {
  draftsFromAnswers,
  signalKinds,
  STRUCTURE_OP,
  STRUCTURE_SCHEMA,
  STRUCTURE_SYSTEM,
  structurePrompt,
  TEXTS_PER_CALL,
  type ProposalDraft,
  type SourceText,
  type StructureAnswer,
} from './structuring.util.js';

const PHOTO_OP = 'data_quality_photo';
const PHOTO_SCHEMA = {
  type: 'object',
  properties: {
    isBill: {
      type: 'boolean',
      description:
        'True for a bill, invoice, receipt, payment screenshot or delivery slip',
    },
    text: {
      type: 'string',
      description:
        'What the document says in one or two English lines: who, what, how much, date',
    },
  },
  required: ['isBill', 'text'],
} as const;
const MAX_PHOTOS = 40;

export interface StructuringRunResult {
  runId: string | null;
  dryRun: boolean;
  counts: Record<string, number>;
  byKind: Record<string, number>;
  costUsd: number;
  sample?: Array<{ kind: string; sourceType: string; confidence: number }>;
}

/**
 * S4 structuring job: reads recent free text and proposes structured items for a person to confirm in
 * one tap. Never applies anything itself; `confirm` runs the proper service (S1 sales for a sale, the
 * lead's notes for the rest). Off by default (settings.dataQuality.structuringJob).
 */
@Injectable()
export class StructuringService {
  private readonly logger = new Logger(StructuringService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: DqSettingsService,
    @Optional() private readonly sales?: SalesService,
    @Optional() private readonly leads?: LeadsService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private db() {
    return this.database.db;
  }

  /** Reached at call time (like P7): the AI module is not imported here, so no import cycle. */
  private get ai(): AiCoreService | null {
    try {
      return this.moduleRef?.get(AiCoreService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** Texts from the window, by source. Groups count only when they have no group action. */
  async gatherSources(
    organizationId: string,
    s: DataQualitySettings,
    since: Date,
    until: Date = new Date(),
  ): Promise<SourceText[]> {
    const out: SourceText[] = [];
    const src = s.structuringSources;
    const org = organizationId;
    const win = (col: SQL) =>
      sql`${col} >= ${since.toISOString()}::timestamptz AND ${col} < ${until.toISOString()}::timestamptz`;
    const actionless = sql`(g.action_config IS NULL OR g.action_config = '{}'::jsonb OR NOT (g.action_config ? 'mode'))`;
    if (src.leadNotes)
      for (const r of rowsOf<any>(
        await this.db()
          .execute(sql`SELECT n.id, n.lead_id, n.content AS text, n.created_at, l.phone FROM lead_notes n JOIN leads l ON l.id = n.lead_id AND l.deleted_at IS NULL
          WHERE n.organization_id = ${org} AND ${win(sql`n.created_at`)}`),
      ))
        out.push({
          sourceType: 'lead_note',
          sourceRef: String(r.id),
          text: String(r.text ?? ''),
          leadId: r.lead_id,
          phone: r.phone,
          at: new Date(r.created_at).toISOString(),
        });
    if (src.callSummaries)
      for (const r of rowsOf<any>(
        await this.db()
          .execute(sql`SELECT a.id, a.lead_id, a.metadata->>'summary' AS text, a.created_at, l.phone FROM lead_activities a JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
          WHERE a.organization_id = ${org} AND a.type = 'call' AND coalesce(a.metadata->>'summary', '') <> '' AND ${win(sql`a.created_at`)}`),
      ))
        out.push({
          sourceType: 'call_summary',
          sourceRef: String(r.id),
          text: String(r.text ?? ''),
          leadId: r.lead_id,
          phone: r.phone,
          at: new Date(r.created_at).toISOString(),
        });
    if (src.groupMessages || src.voiceNotes) {
      const types = [
        ...(src.groupMessages ? ['text'] : []),
        ...(src.voiceNotes ? ['audio'] : []),
      ];
      for (const r of rowsOf<any>(
        await this.db()
          .execute(sql`SELECT m.id, m.message_type, CASE WHEN m.message_type = 'audio' THEN m.metadata->>'transcript' ELSE m.content END AS text,
            m.created_at, m.sender_phone FROM whatsapp_group_messages m JOIN whatsapp_groups g ON g.id = m.group_id
          WHERE m.organization_id = ${org} AND g.organization_id = ${org} AND ${actionless} AND m.message_type = ANY(${pgArray(types)}) AND ${win(sql`m.created_at`)}`),
      )) {
        const text = String(r.text ?? '');
        if (!text.trim()) continue;
        out.push({
          sourceType:
            r.message_type === 'audio' ? 'voice_note' : 'group_message',
          sourceRef: String(r.id),
          text,
          leadId: null,
          phone: r.sender_phone,
          at: new Date(r.created_at).toISOString(),
        });
      }
    }
    return out;
  }

  /** Image messages of action-less groups in the window (photos of bills), newest first. */
  private async photoRows(org: string, since: Date, until: Date) {
    return rowsOf<any>(
      await this.db()
        .execute(sql`SELECT m.id, m.group_id, m.content, m.created_at FROM whatsapp_group_messages m JOIN whatsapp_groups g ON g.id = m.group_id
        WHERE m.organization_id = ${org} AND g.organization_id = ${org}
          AND (g.action_config IS NULL OR g.action_config = '{}'::jsonb OR NOT (g.action_config ? 'mode'))
          AND m.message_type = 'image' AND m.created_at >= ${since.toISOString()}::timestamptz AND m.created_at < ${until.toISOString()}::timestamptz
        ORDER BY m.created_at DESC LIMIT ${MAX_PHOTOS}`),
    );
  }

  /** Read photos with the existing photo model (one call each) into texts. Only when photos are switched on. */
  private async photoTexts(
    org: string,
    since: Date,
    until: Date,
  ): Promise<SourceText[]> {
    const ai = this.ai;
    if (!ai) return [];
    let groups: any = null;
    try {
      // Loaded lazily: the evolution module is large and must not be imported at boot from here.
      const { WhatsappGroupsService } =
        await import('../../evolution/services/whatsapp-groups.service.js');
      groups =
        this.moduleRef?.get(WhatsappGroupsService, { strict: false }) ?? null;
    } catch {
      groups = null;
    }
    if (!groups?.getMessageImage) return [];
    const out: SourceText[] = [];
    for (const r of await this.photoRows(org, since, until)) {
      try {
        const { image } = await groups.getMessageImage(org, r.group_id, r.id);
        const { data } = await ai.generateJsonFromMedia<{
          isBill: boolean;
          text: string;
        }>(
          org,
          PHOTO_OP,
          'Is this a bill, invoice, receipt, payment screenshot or delivery slip? If yes, say what it shows.',
          [image],
          PHOTO_SCHEMA,
        );
        if (data?.isBill && data.text?.trim())
          out.push({
            sourceType: 'photo',
            sourceRef: String(r.id),
            text: `Photo of a document: ${data.text}${r.content ? ` (caption: ${r.content})` : ''}`,
            leadId: null,
            at: new Date(r.created_at).toISOString(),
          });
      } catch (err) {
        this.logger.debug(
          `Photo ${r.id} not read: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return out;
  }

  /** Lead of a text: its own lead, else the live lead with the phone the model or the sender gave. */
  private async matchLead(
    org: string,
    draft: ProposalDraft,
    sourcePhone?: string | null,
  ): Promise<string | null> {
    if (draft.leadId) return draft.leadId;
    for (const raw of [draft.payload.customerPhone, sourcePhone]) {
      const key = phoneMatchKey(raw ?? null, 'answer');
      if (!key || key.length < 10) continue;
      const [row] = rowsOf<any>(
        await this.db()
          .execute(sql`SELECT l.id FROM leads l WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
          AND ${realPhoneKeySql(sql`l.phone`)} = ${key} ORDER BY l.is_open DESC, l.updated_at DESC LIMIT 1`),
      );
      if (row) return String(row.id);
      // The sender of a group message is usually staff, so only the customer's phone may match a lead.
      break;
    }
    return null;
  }

  /**
   * One run. `dryRun` (default) writes nothing; with `callModel` it still calls the model so the counts
   * show what would be proposed (that costs money; the dry run of the S4 doc used it once).
   */
  async run(
    organizationId: string,
    opts: {
      dryRun?: boolean;
      callModel?: boolean;
      since?: Date;
      until?: Date;
      actorId?: string | null;
      force?: boolean;
    } = {},
  ): Promise<StructuringRunResult> {
    const s = await this.settings.get(organizationId);
    const dryRun = opts.dryRun !== false;
    if (!dryRun && !s.structuringJob && !opts.force)
      throw new BadRequestException(
        'Switch on the structuring job in data health settings first',
      );
    const until = opts.until ?? new Date();
    const since =
      opts.since ??
      new Date(until.getTime() - s.structuringLookbackDays * 86_400_000);
    const texts = await this.gatherSources(organizationId, s, since, until);
    const counts: Record<string, number> = { texts: texts.length };
    for (const t of texts)
      counts[`texts_${t.sourceType}`] =
        (counts[`texts_${t.sourceType}`] ?? 0) + 1;

    const already = new Set(
      rowsOf<any>(
        await withOrg(this.db(), organizationId, (tx) =>
          tx.execute(
            sql`SELECT source_type || ':' || source_ref AS k FROM dq_proposals WHERE organization_id = ${organizationId} AND created_at >= ${since.toISOString()}::timestamptz - interval '1 day'`,
          ),
        ),
      ).map((r) => String(r.k)),
    );
    const candidates = texts
      .filter(
        (t) =>
          !already.has(`${t.sourceType}:${t.sourceRef}`) &&
          signalKinds(t.text).length > 0,
      )
      .slice(0, s.structuringMaxItems);
    counts.candidates = candidates.length;
    const callModel = !!this.ai && (dryRun ? !!opts.callModel : true);
    if (callModel && s.structuringSources.photos) {
      const photos = await this.photoTexts(organizationId, since, until);
      counts.photosRead = photos.length;
      candidates.push(...photos);
    }

    const drafts: Array<ProposalDraft & { sourcePhone?: string | null }> = [];
    let calls = 0;
    if (callModel)
      for (let i = 0; i < candidates.length; i += TEXTS_PER_CALL) {
        const chunk = candidates.slice(i, i + TEXTS_PER_CALL);
        calls++;
        try {
          const out = await this.ai.generateStructured<{
            items: StructureAnswer[];
          }>(
            organizationId,
            STRUCTURE_OP,
            structurePrompt(chunk),
            STRUCTURE_SCHEMA,
            STRUCTURE_SYSTEM,
            'low',
          );
          for (const d of draftsFromAnswers(
            chunk,
            Array.isArray(out?.items) ? out.items : [],
          ))
            drafts.push({
              ...d,
              sourcePhone:
                chunk.find((c) => c.sourceRef === d.sourceRef)?.phone ?? null,
            });
        } catch (err) {
          this.logger.warn(
            `Structuring call failed for ${organizationId}: ${err instanceof Error ? err.message : String(err)}`,
          );
          counts.failedCalls = (counts.failedCalls ?? 0) + 1;
          if ((counts.failedCalls ?? 0) >= 3) break;
        }
      }
    counts.modelCalls = calls;
    const byKind: Record<string, number> = {};
    for (const d of drafts) {
      d.leadId = await this.matchLead(organizationId, d, d.sourcePhone);
      byKind[d.kind] = (byKind[d.kind] ?? 0) + 1;
    }
    counts.proposals = drafts.length;
    counts.withLead = drafts.filter((d) => d.leadId).length;
    const costUsd = calls ? await this.spend(organizationId, calls) : 0;

    if (dryRun)
      return {
        runId: null,
        dryRun,
        counts,
        byKind,
        costUsd,
        sample: drafts.slice(0, 20).map((d) => ({
          kind: d.kind,
          sourceType: d.sourceType,
          confidence: d.confidence,
        })),
      };

    const runId = await withOrg(this.db(), organizationId, async (tx) => {
      const [run] = rowsOf<any>(
        await tx.execute(sql`INSERT INTO dq_runs (organization_id, job, dry_run, status, counts, cost_usd, started_by)
          VALUES (${organizationId}, 'structuring', false, 'running', ${JSON.stringify(counts)}::jsonb, ${costUsd}, ${opts.actorId ?? null}) RETURNING id`),
      );
      let written = 0;
      for (const d of drafts) {
        const res = rowsOf(
          await tx.execute(sql`INSERT INTO dq_proposals (organization_id, kind, status, lead_id, customer_name, source_type, source_ref, summary, evidence, payload, confidence, run_id)
            VALUES (${organizationId}, ${d.kind}, 'pending', ${d.leadId}, ${d.customerName}, ${d.sourceType}, ${d.sourceRef}, ${d.summary}, ${d.evidence}, ${JSON.stringify(d.payload)}::jsonb, ${d.confidence}, ${run.id})
            ON CONFLICT (organization_id, source_type, source_ref, kind) DO NOTHING RETURNING id`),
        );
        written += res.length;
      }
      await tx.execute(
        sql`UPDATE dq_runs SET status = 'done', finished_at = now(), counts = counts || ${JSON.stringify({ written })}::jsonb WHERE id = ${run.id}`,
      );
      return String(run.id);
    });
    return { runId, dryRun, counts, byKind, costUsd };
  }

  private async spend(org: string, calls: number): Promise<number> {
    try {
      const rows = rowsOf<any>(
        await this.db()
          .execute(sql`SELECT coalesce(sum(nullif(regexp_replace(cost_estimate, '[^0-9.]', '', 'g'), '')::numeric), 0)::float AS usd FROM (
          SELECT cost_estimate FROM ai_usage_logs WHERE organization_id = ${org} AND operation_type IN (${STRUCTURE_OP}, ${PHOTO_OP})
          ORDER BY created_at DESC LIMIT ${calls + MAX_PHOTOS}) x`),
      );
      return Number(rows[0]?.usd ?? 0);
    } catch {
      return 0;
    }
  }

  async list(
    v: DqViewer,
    f: { status?: string; kind?: string; limit?: number; offset?: number } = {},
  ) {
    assertDqAdmin(v);
    const status =
      f.status &&
      ['pending', 'confirmed', 'rejected', 'failed'].includes(f.status)
        ? f.status
        : 'pending';
    const kind =
      f.kind &&
      ['sale', 'payment', 'dispatch', 'visit', 'complaint'].includes(f.kind)
        ? f.kind
        : null;
    const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
    const offset = Math.max(Number(f.offset) || 0, 0);
    return withOrg(this.db(), v.organizationId, async (tx) => {
      const rows = rowsOf<any>(
        await tx.execute(sql`SELECT p.id, p.kind, p.status, p.lead_id AS "leadId", l.name AS "leadName", p.customer_name AS "customerName",
            p.source_type AS "sourceType", p.summary, p.evidence, p.payload, p.confidence, p.created_at AS "createdAt",
            p.decided_at AS "decidedAt", p.result
          FROM dq_proposals p LEFT JOIN leads l ON l.id = p.lead_id
          WHERE p.organization_id = ${v.organizationId} AND p.status = ${status} ${kind ? sql`AND p.kind = ${kind}` : sql``}
          ORDER BY p.created_at DESC LIMIT ${limit} OFFSET ${offset}`),
      );
      const [c] = rowsOf<any>(
        await tx.execute(
          sql`SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending FROM dq_proposals WHERE organization_id = ${v.organizationId}`,
        ),
      );
      return { rows, pending: Number(c?.pending ?? 0) };
    });
  }

  private async getPending(org: string, id: string) {
    if (!isUuid(id)) throw new NotFoundException('Proposal not found');
    const [p] = rowsOf<any>(
      await withOrg(this.db(), org, (tx) =>
        tx.execute(
          sql`SELECT * FROM dq_proposals WHERE id = ${id} AND organization_id = ${org}`,
        ),
      ),
    );
    if (!p) throw new NotFoundException('Proposal not found');
    if (p.status !== 'pending')
      throw new BadRequestException('This proposal was already decided');
    return p;
  }

  async reject(v: DqViewer, id: string) {
    assertDqAdmin(v);
    await this.getPending(v.organizationId, id);
    await withOrg(this.db(), v.organizationId, (tx) =>
      tx.execute(
        sql`UPDATE dq_proposals SET status = 'rejected', decided_by = ${v.userId}, decided_at = now() WHERE id = ${id} AND organization_id = ${v.organizationId} AND status = 'pending'`,
      ),
    );
    return { id, status: 'rejected' as const };
  }

  /**
   * A person confirms (with optional edits). Sale → S1 sales ledger (manual sale, linked to the lead).
   * Dispatch / payment with a chosen sale → that sale's status through S1. Everything else → a note on the
   * lead through the leads service. The proposal stores what was done.
   */
  async confirm(
    v: DqViewer,
    id: string,
    edits: {
      leadId?: string | null;
      amount?: number | null;
      customerName?: string | null;
      saleId?: string | null;
      note?: string | null;
    } = {},
  ) {
    assertDqAdmin(v);
    const p = await this.getPending(v.organizationId, id);
    const kind = p.kind as DqProposalKind;
    const payload = (p.payload ?? {}) as Record<string, any>;
    const leadId = edits.leadId !== undefined ? edits.leadId : p.lead_id;
    if (leadId && !isUuid(leadId))
      throw new BadRequestException('Lead not found');
    const amount =
      edits.amount !== undefined ? edits.amount : (payload.amount ?? null);
    let result: Record<string, unknown>;
    try {
      if (kind === 'sale') {
        if (!this.sales)
          throw new BadRequestException('The sales ledger is not available');
        const sale = await this.sales.createManual(v, {
          leadId: leadId ?? null,
          saleDate: String(payload.at ?? '').slice(0, 10) || undefined,
          value: amount ?? null,
          currency: payload.currency,
          items: payload.product
            ? [
                {
                  name: payload.product,
                  quantity: payload.quantity ?? null,
                  unit: payload.unit ?? null,
                },
              ]
            : undefined,
          customerName: edits.customerName ?? p.customer_name ?? null,
          customerPhone: payload.customerPhone ?? null,
          notes: `From ${String(p.source_type).replace('_', ' ')}: ${p.summary}`,
        });
        result = {
          applied: 'sale',
          saleId: (sale as { id?: string }).id ?? null,
        };
      } else if ((kind === 'dispatch' || kind === 'payment') && edits.saleId) {
        if (!this.sales)
          throw new BadRequestException('The sales ledger is not available');
        if (!isUuid(edits.saleId))
          throw new BadRequestException('Sale not found');
        await this.sales.updateSale(v, edits.saleId, {
          status: kind === 'dispatch' ? 'dispatched' : 'paid',
        });
        result = {
          applied: 'sale_status',
          saleId: edits.saleId,
          status: kind === 'dispatch' ? 'dispatched' : 'paid',
        };
      } else {
        if (!leadId)
          throw new BadRequestException('Pick the lead this belongs to');
        if (!this.leads)
          throw new BadRequestException('Leads are not available');
        const label = {
          sale: 'Sale',
          payment: 'Payment',
          dispatch: 'Dispatch',
          visit: 'Visit',
          complaint: 'Complaint',
        }[kind];
        const content = `${label}: ${edits.note?.trim() || p.summary}${amount ? ` (amount ${amount}${payload.currency ? ` ${payload.currency}` : ''})` : ''}`;
        await this.leads.addNote(v.organizationId, v.userId, leadId, {
          content,
        });
        result = { applied: 'lead_note', leadId };
      }
    } catch (err) {
      await withOrg(this.db(), v.organizationId, (tx) =>
        tx.execute(
          sql`UPDATE dq_proposals SET result = ${JSON.stringify({ error: err instanceof Error ? err.message : String(err) })}::jsonb WHERE id = ${id} AND organization_id = ${v.organizationId}`,
        ),
      );
      throw err;
    }
    await withOrg(this.db(), v.organizationId, (tx) =>
      tx.execute(sql`UPDATE dq_proposals SET status = 'confirmed', lead_id = ${leadId ?? null}, decided_by = ${v.userId}, decided_at = now(), result = ${JSON.stringify(result)}::jsonb
        WHERE id = ${id} AND organization_id = ${v.organizationId}`),
    );
    this.events?.emit(DQ_PROPOSAL_CONFIRMED_EVENT, {
      organizationId: v.organizationId,
      proposalId: id,
      kind,
      leadId,
      result,
    });
    return { id, status: 'confirmed' as const, result };
  }

  async runs(v: DqViewer) {
    assertDqAdmin(v);
    return rowsOf<any>(
      await withOrg(this.db(), v.organizationId, (tx) =>
        tx.execute(sql`SELECT id, job, dry_run AS "dryRun", status, counts, cost_usd AS "costUsd", started_at AS "startedAt", finished_at AS "finishedAt"
          FROM dq_runs WHERE organization_id = ${v.organizationId} ORDER BY started_at DESC LIMIT 30`),
      ),
    );
  }
}
