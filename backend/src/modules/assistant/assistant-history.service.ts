import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AssistantUndoService } from './assistant-undo.service.js';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { leadNotes, mcpAuditLogs } from '../../core/database/schema/index.js';
import { FollowupsService } from '../followups/followups.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantMemoryService } from './assistant-memory.service.js';
import { AssistantBrainCache } from './assistant-brain-cache.util.js';
import { writeBrainEvent } from './assistant-brain-events.util.js';
import { assertBrainAccess, brainVisibleSet } from './assistant-brain.guard.js';
import {
  auditOutcome,
  blockOutcome,
  historyCsv,
  historyKindForTool,
  historyTitle,
  isHistoryKind,
  makeCursor,
  parseCursor,
  suggestionOutcome,
  undoStateFor,
  type UndoSource,
} from './assistant-history.util.js';
import { leadDisplayName } from './assistant-contract.util.js';
import { scrubContact } from './assistant-memory.util.js';
import type { AssistantLanguage, HistoryItem, HistoryKind, HistoryOutcome, SourceChip } from './assistant.types.js';
import { tr } from '../task-engine/i18n/translate.js';
import { EnginePortsRegistry } from '../ai-employees/engine/engine-ports.js';
import { withHumanAction } from '../mcp/mcp-call-context.js';
import { JournalService } from '../ai-employees/journal/journal.service.js';
import { DELETE_NOTE, undoPlanFor, type UndoableRow } from '../ai-employees/undo/undo-plan.util.js';

type Viewer = { organizationId: string; userId: string; role: string };
/** How memory_* rows read for this viewer (self sees all; others per ownerSeesMemberMemory). */
type MemoryView = { self: boolean; masked: boolean };

export type HistoryQuery = {
  kinds?: string[];
  outcome?: string | null;
  from?: string | null;
  to?: string | null;
  leadId?: string | null;
  cursor?: string | null;
  limit?: number;
};

type UnionRow = {
  src: string;
  id: string;
  at: Date | string;
  kind: string;
  detail: string | null;
  lead_id: string | null;
  lead_name: string | null;
  conversation_id: string | null;
  task_id: string | null;
  outcome: string | null;
  payload: Record<string, unknown> | null;
  org_level: boolean;
};

const UUID = /^[0-9a-f-]{36}$/i;
const UNDONE_TTL_S = 30 * 24 * 3600;
const MAX_CSV = 5000;

/**
 * Brain History (addendum B3): one timeline of what the member's AI did and what changed in its
 * brain, as a UNION ALL over the audit log, the thread's confirm / draft / autopilot / quote
 * blocks, instruction events, suggestions and the brain event trail. Zero LLM.
 */
@Injectable()
export class AssistantHistoryService {
  private readonly logger = new Logger(AssistantHistoryService.name);
  private readonly cache: AssistantBrainCache;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly memory: AssistantMemoryService,
    private readonly leads: LeadsService,
    private readonly followups: FollowupsService,
    @Optional() private readonly undoWrites?: AssistantUndoService,
    @Optional() private readonly enginePorts?: EnginePortsRegistry,
    @Optional() private readonly employeeJournal?: JournalService,
  ) {
    this.cache = new AssistantBrainCache(redis);
  }

  private get db() {
    return this.database.db;
  }

  private async assertAccess(viewer: Viewer, userId: string) {
    if (!UUID.test(userId)) throw new NotFoundException('Member not found');
    const [members, teams] = await Promise.all([this.context.members(viewer.organizationId), this.context.teams(viewer.organizationId)]);
    assertBrainAccess(viewer, userId, brainVisibleSet(viewer, members, teams));
  }

  /** Any enabled routing rule on stage_changed, or Meta CAPI on → stage undo is blocked until WS-M. */
  private async routingOrCapi(orgId: string): Promise<boolean> {
    const rows = (await this.db.execute(sql`
      SELECT
        EXISTS (SELECT 1 FROM lead_routing_rules r WHERE r.organization_id = ${orgId} AND r.enabled = true AND r.triggers ? 'stage_changed') AS routing,
        EXISTS (SELECT 1 FROM meta_ads_connections c WHERE c.organization_id = ${orgId} AND coalesce(c.metadata -> 'capi' ->> 'enabled', c.metadata ->> 'capiEnabled', 'false') = 'true') AS capi
    `)) as unknown as Array<{ routing: boolean; capi: boolean }>;
    return !!(rows[0]?.routing || rows[0]?.capi);
  }

  private async unionRows(orgId: string, userId: string, q: HistoryQuery): Promise<UnionRow[]> {
    const limit = Math.max(1, Math.min(200, Number(q.limit) || 50));
    const cursor = parseCursor(q.cursor);
    const kinds = (q.kinds || []).filter(isHistoryKind);
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    const leadId = q.leadId && UUID.test(q.leadId) ? q.leadId : null;
    const conds = [sql`TRUE`];
    if (cursor) conds.push(sql`u.at < ${cursor.at.toISOString()}::timestamptz`);
    if (from && !Number.isNaN(from.getTime())) conds.push(sql`u.at >= ${from.toISOString()}::timestamptz`);
    if (to && !Number.isNaN(to.getTime())) conds.push(sql`u.at <= ${to.toISOString()}::timestamptz`);
    if (kinds.length) conds.push(sql`u.kind IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})`);
    if (q.outcome && ['done', 'proposed', 'declined', 'failed', 'undone', 'sent'].includes(q.outcome)) conds.push(sql`u.outcome = ${q.outcome}`);
    if (leadId) conds.push(sql`u.lead_id = ${leadId}::uuid`);
    const where = sql.join(conds, sql` AND `);

    return (await this.db.execute(sql`
      WITH u AS (
        SELECT 'audit' AS src, a.id, a.created_at AS at, a.tool_name AS kind, NULL::text AS detail,
               CASE WHEN (a.arguments ->> 'leadId') ~* '^[0-9a-f-]{36}$' THEN (a.arguments ->> 'leadId')::uuid END AS lead_id,
               NULL::text AS lead_name,
               CASE WHEN (a.arguments ->> 'conversationId') ~* '^[0-9a-f-]{36}$' THEN (a.arguments ->> 'conversationId')::uuid END AS conversation_id,
               CASE WHEN (a.arguments ->> 'taskId') ~* '^[0-9a-f-]{36}$' THEN (a.arguments ->> 'taskId')::uuid END AS task_id,
               CASE WHEN a.success THEN 'done' ELSE 'failed' END AS outcome,
               jsonb_build_object('arguments', a.arguments - '_via' - '_userId', 'success', a.success, 'error', a.error_message, 'tool', a.tool_name) AS payload,
               false AS org_level
        FROM mcp_audit_logs a
        WHERE a.organization_id = ${orgId} AND (a.arguments ->> '_via') = 'assistant' AND (a.arguments ->> '_userId') = ${userId}
        UNION ALL
        SELECT 'block', m.id, m.created_at, b ->> 'type', coalesce(b ->> 'summary', b ->> 'why', ''),
               CASE WHEN (b -> 'lead' ->> 'id') ~* '^[0-9a-f-]{36}$' THEN (b -> 'lead' ->> 'id')::uuid END,
               b -> 'lead' ->> 'name',
               CASE WHEN (b -> 'lead' ->> 'conversationId') ~* '^[0-9a-f-]{36}$' THEN (b -> 'lead' ->> 'conversationId')::uuid END,
               NULL::uuid,
               coalesce(b ->> 'resolved', ''),
               jsonb_build_object('type', b ->> 'type', 'resolved', b ->> 'resolved', 'tool', b ->> 'tool', 'items', jsonb_array_length(coalesce(b -> 'items', '[]'::jsonb))),
               false
        FROM assistant_messages m, jsonb_array_elements(m.blocks) b
        WHERE m.organization_id = ${orgId} AND m.user_id = ${userId} AND (b ->> 'type') IN ('confirm', 'draft', 'autopilot', 'quote')
        UNION ALL
        SELECT 'directive', e.id, e.created_at, 'directive', e.note, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid, e.kind,
               jsonb_build_object('directiveId', e.directive_id, 'eventKind', e.kind, 'actor', e.actor, 'data', e.data), false
        FROM assistant_directive_events e
        WHERE e.organization_id = ${orgId} AND e.user_id = ${userId} AND e.kind IN ('done', 'progress', 'note')
        UNION ALL
        SELECT 'suggestion', s.id, s.shown_at, 'suggestion', s.kind, s.lead_id, NULL::text, s.conversation_id, NULL::uuid, s.result,
               jsonb_build_object('suggestionKind', s.kind, 'surface', s.surface, 'result', s.result, 'urgency', s.urgency), false
        FROM assistant_suggestions s
        WHERE s.organization_id = ${orgId} AND s.user_id = ${userId}
        UNION ALL
        SELECT 'brain', be.id, be.created_at, be.kind, NULL::text, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid, 'done',
               jsonb_build_object('ref', be.ref, 'before', be.before, 'after', be.after, 'byUserId', be.by_user_id), be.user_id IS NULL
        FROM assistant_brain_events be
        WHERE be.organization_id = ${orgId} AND (be.user_id = ${userId} OR be.user_id IS NULL)
      )
      SELECT * FROM u WHERE ${where} ORDER BY u.at DESC LIMIT ${limit + 1}
    `)) as unknown as UnionRow[];
  }

  private kindOf(r: UnionRow): HistoryKind | null {
    if (r.src === 'audit') return historyKindForTool(r.kind);
    if (r.src === 'block') return isHistoryKind(r.kind) ? r.kind : 'other';
    if (r.src === 'directive') return 'directive';
    if (r.src === 'suggestion') return 'suggestion';
    return isHistoryKind(r.kind) ? r.kind : 'other';
  }

  private outcomeOf(r: UnionRow, kind: HistoryKind): HistoryOutcome {
    if (r.src === 'audit') return auditOutcome(kind, r.outcome !== 'failed');
    if (r.src === 'block') return blockOutcome(r.kind, r.outcome || null);
    if (r.src === 'suggestion') return suggestionOutcome(r.outcome);
    if (r.src === 'brain') return r.kind === 'undo' ? 'undone' : 'done';
    return 'done';
  }

  private detailOf(r: UnionRow, kind: HistoryKind, lang: AssistantLanguage, names: Map<string, string>, memoryView: MemoryView): string | null {
    const p = r.payload || {};
    if (r.src === 'audit') {
      const args = (p.arguments || {}) as Record<string, unknown>;
      const bits: string[] = [];
      if (typeof args.content === 'string') bits.push(String(args.content).slice(0, 120));
      if (typeof args.subject === 'string') bits.push(String(args.subject).slice(0, 120));
      if (typeof args.summary === 'string') bits.push(String(args.summary).slice(0, 120));
      if (typeof args.outcome === 'string') bits.push(String(args.outcome));
      if (typeof args.stageId === 'string' || typeof args.stage === 'string') bits.push(String(args.stage || args.stageId));
      if (kind === 'other') bits.unshift(String(p.tool || r.kind));
      if (typeof p.error === 'string' && p.error) bits.push(p.error.slice(0, 120));
      return bits.join(' · ') || null;
    }
    if (r.src === 'brain') {
      const ref = (p.ref || {}) as Record<string, unknown>;
      const after = (p.after || {}) as Record<string, unknown>;
      const before = (p.before || {}) as Record<string, unknown>;
      if (kind.startsWith('memory_')) {
        const raw = typeof after.text === 'string' ? after.text : typeof before.text === 'string' ? before.text : '';
        // Same privacy as Brain → Memory: hidden when the org turned ownerSeesMemberMemory off, and
        // never a phone number / email for another viewer.
        const text = memoryView.self ? raw : memoryView.masked ? tr(lang, 'assistant.brain.masked') : scrubContact(raw, lang);
        const who = typeof p.byUserId === 'string' ? names.get(p.byUserId) : null;
        return [text.slice(0, 140), who ? `— ${who}` : ''].filter(Boolean).join(' ') || null;
      }
      if (kind === 'setting_changed' || kind === 'schedule_toggled') {
        const key = typeof ref.key === 'string' ? ref.key : '';
        const who = typeof p.byUserId === 'string' ? names.get(p.byUserId) : null;
        return [key, p.before !== undefined && p.before !== null ? `${JSON.stringify(p.before)} → ${JSON.stringify(p.after)}` : '', who ? `— ${who}` : ''].filter(Boolean).join(' · ').slice(0, 200) || null;
      }
      if (kind === 'undo') return typeof ref.historyId === 'string' ? ref.historyId : null;
    }
    if (r.src === 'suggestion') {
      const kindLabel = typeof p.suggestionKind === 'string' ? p.suggestionKind : '';
      return [kindLabel, p.result && p.result !== 'shown' ? String(p.result) : ''].filter(Boolean).join(' · ') || null;
    }
    if (r.src === 'block' && r.kind === 'autopilot') return `${p.items ?? 0} items`;
    return r.detail ? String(r.detail).slice(0, 200) : null;
  }

  private sourcesOf(r: UnionRow, kind: HistoryKind): SourceChip[] {
    const at = r.at instanceof Date ? r.at.toISOString() : String(r.at);
    if (r.src === 'block') return [{ type: 'message', id: r.id, at, state: 'link' }];
    if (r.src === 'directive') return [{ type: 'directive', id: String((r.payload || {}).directiveId || ''), at, state: 'link' }];
    if (kind === 'note_added') return [{ type: 'note', at, state: 'unavailable' }];
    if (kind === 'task_done' && r.task_id) return [{ type: 'task', id: r.task_id, at, state: 'link' }];
    if (kind === 'call_logged') return [{ type: 'call', at, state: 'unavailable' }];
    if (kind.startsWith('memory_')) return [{ type: 'rule', at, state: 'unavailable' }];
    return [];
  }

  /** GET /assistant/brain/:userId/history */
  async list(viewer: Viewer, userId: string, q: HistoryQuery = {}): Promise<{ items: HistoryItem[]; nextCursor: string | null }> {
    await this.assertAccess(viewer, userId);
    const memoryView = await this.memoryView(viewer, userId);
    const query = { ...q, limit: Math.max(1, Math.min(200, Number(q.limit) || 50)), lang: await this.context.languageOf(viewer.organizationId, viewer.userId), memoryView };
    const cached = await this.cache.get<{ items: HistoryItem[]; nextCursor: string | null }>('history', viewer.organizationId, userId, query);
    if (cached) return cached;
    const out = await this.build(viewer.organizationId, userId, query, query.lang, memoryView);
    await this.cache.set('history', viewer.organizationId, userId, query, out);
    return out;
  }

  private async memoryView(viewer: Viewer, userId: string): Promise<MemoryView> {
    if (viewer.userId === userId) return { self: true, masked: false };
    const org = await this.memory.orgSettings(viewer.organizationId).catch(() => null);
    return { self: false, masked: !org || !org.ownerSeesMemberMemory };
  }

  private async build(orgId: string, userId: string, q: HistoryQuery, lang: AssistantLanguage, memoryView: MemoryView) {
    const limit = q.limit || 50;
    const [rows, guard] = await Promise.all([this.unionRows(orgId, userId, q), this.routingOrCapi(orgId)]);
    const page = rows.slice(0, limit);
    const names = await this.context.userNames(page.map((r) => String((r.payload || {}).byUserId || '')).filter(Boolean));
    const leadIds = [...new Set(page.map((r) => r.lead_id).filter((x): x is string => !!x && UUID.test(x)))];
    const leadNames = await this.leadNames(orgId, leadIds, lang);
    const undoneFlags = await Promise.all(page.map((r) => this.redis.get(`assistant:undone:${r.src}:${r.id}`).catch(() => null)));
    const now = new Date();
    const items: HistoryItem[] = [];
    page.forEach((r, i) => {
      const kind = this.kindOf(r);
      if (!kind) return;
      const at = r.at instanceof Date ? r.at : new Date(r.at);
      const undone = !!undoneFlags[i];
      const src: UndoSource = { source: r.src, rowId: r.id, kind, at, payload: r.payload || {} };
      const outcome = undone ? 'undone' : this.outcomeOf(r, kind);
      items.push({
        id: `${r.src}:${r.id}`,
        at: at.toISOString(),
        kind,
        title: historyTitle(kind, lang),
        detail: this.detailOf(r, kind, lang, names, memoryView),
        leadId: r.lead_id,
        leadName: r.lead_name || (r.lead_id ? leadNames.get(r.lead_id) ?? null : null),
        conversationId: r.conversation_id,
        taskId: r.task_id,
        outcome,
        undo: undoStateFor(src, { now, lang, routingOrCapi: guard, undone }),
        orgLevel: r.org_level === true,
        sources: this.sourcesOf(r, kind),
      });
    });
    const nextCursor = rows.length > limit && items.length ? makeCursor(items[items.length - 1]) : null;
    return { items, nextCursor };
  }

  private async leadNames(orgId: string, ids: string[], lang: AssistantLanguage): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const idList = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const rows = (await this.db.execute(sql`SELECT id, name FROM leads WHERE organization_id = ${orgId} AND id IN (${idList})`)) as unknown as Array<{ id: string; name: string | null }>;
    return new Map(rows.map((r) => [String(r.id), leadDisplayName({ name: r.name }, lang)]));
  }

  /** GET /assistant/brain/:userId/history.csv */
  async csv(viewer: Viewer, userId: string, q: HistoryQuery = {}): Promise<string> {
    await this.assertAccess(viewer, userId);
    const lang = await this.context.languageOf(viewer.organizationId, viewer.userId);
    const memoryView = await this.memoryView(viewer, userId);
    const all: HistoryItem[] = [];
    let cursor: string | null = q.cursor ?? null;
    while (all.length < MAX_CSV) {
      const page = await this.build(viewer.organizationId, userId, { ...q, cursor, limit: 200 }, lang, memoryView);
      all.push(...page.items);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return historyCsv(all.slice(0, MAX_CSV));
  }

  // ---- undo -----------------------------------------------------------------------------

  private async rowById(orgId: string, userId: string, historyId: string): Promise<UnionRow | null> {
    const [src, id] = historyId.split(':');
    if (!src || !id || !UUID.test(id)) return null;
    const rows = await this.unionRows(orgId, userId, { limit: 200 });
    // The page query is capped; fall back to a point lookup for older rows of the two undoable sources.
    const hit = rows.find((r) => r.src === src && r.id === id);
    if (hit) return hit;
    if (src === 'audit') {
      const r = (await this.db.execute(sql`
        SELECT 'audit' AS src, a.id, a.created_at AS at, a.tool_name AS kind, NULL::text AS detail,
               CASE WHEN (a.arguments ->> 'leadId') ~* '^[0-9a-f-]{36}$' THEN (a.arguments ->> 'leadId')::uuid END AS lead_id,
               NULL::text AS lead_name, NULL::uuid AS conversation_id, NULL::uuid AS task_id,
               CASE WHEN a.success THEN 'done' ELSE 'failed' END AS outcome,
               jsonb_build_object('arguments', a.arguments - '_via' - '_userId', 'success', a.success, 'tool', a.tool_name) AS payload, false AS org_level
        FROM mcp_audit_logs a WHERE a.organization_id = ${orgId} AND a.id = ${id}::uuid AND (a.arguments ->> '_userId') = ${userId}
      `)) as unknown as UnionRow[];
      return r[0] ?? null;
    }
    if (src === 'brain') {
      const r = (await this.db.execute(sql`
        SELECT 'brain' AS src, be.id, be.created_at AS at, be.kind, NULL::text AS detail, NULL::uuid AS lead_id, NULL::text AS lead_name,
               NULL::uuid AS conversation_id, NULL::uuid AS task_id, 'done' AS outcome,
               jsonb_build_object('ref', be.ref, 'before', be.before, 'after', be.after, 'byUserId', be.by_user_id) AS payload, be.user_id IS NULL AS org_level
        FROM assistant_brain_events be WHERE be.organization_id = ${orgId} AND be.id = ${id}::uuid AND be.user_id = ${userId}
      `)) as unknown as UnionRow[];
      return r[0] ?? null;
    }
    return null;
  }

  /**
   * POST /assistant/brain/:userId/history/:id/undo — 24 h window, actor = viewer, audit row
   * `_via:'assistant_undo'`, brain event `undo`, Redis `assistant:undone:<id>` for 30 days.
   */
  async undo(viewer: Viewer, userId: string, historyId: string): Promise<{ ok: true; item: HistoryItem | null }> {
    await this.assertAccess(viewer, userId);
    const orgId = viewer.organizationId;
    const lang = await this.context.languageOf(orgId, viewer.userId);
    const row = await this.rowById(orgId, userId, historyId);
    if (!row) throw new NotFoundException('History row not found');
    const kind = this.kindOf(row);
    if (!kind) throw new BadRequestException('Nothing to undo');
    const at = row.at instanceof Date ? row.at : new Date(row.at);
    const undone = !!(await this.redis.get(`assistant:undone:${row.src}:${row.id}`).catch(() => null));
    const state = undoStateFor({ source: row.src, rowId: row.id, kind, at, payload: row.payload || {} }, { now: new Date(), lang, routingOrCapi: await this.routingOrCapi(orgId), undone });
    if (!state) throw new BadRequestException('This action cannot be undone');
    if (!state.able) throw new BadRequestException(state.reason || 'This action cannot be undone');

    const payload = row.payload || {};
    const args = (payload.arguments || {}) as Record<string, unknown>;
    const scope = { userId: viewer.userId, role: viewer.role };
    const actor = { organizationId: orgId, userId: viewer.userId, role: viewer.role };
    let before: unknown = null;
    switch (kind) {
      case 'followup_created': {
        const f = (await this.db.execute(sql`
          SELECT id, status FROM lead_followups
          WHERE organization_id = ${orgId} AND lead_id = ${String(args.leadId || '')}::uuid
            AND created_at BETWEEN ${at.toISOString()}::timestamptz - interval '2 minutes' AND ${at.toISOString()}::timestamptz + interval '2 minutes'
          ORDER BY abs(extract(epoch from created_at - ${at.toISOString()}::timestamptz)) ASC LIMIT 1
        `)) as unknown as Array<{ id: string; status: string }>;
        if (!f[0] || f[0].status !== 'scheduled') throw new BadRequestException(tr(lang, 'assistant.brain.undo.alreadySent'));
        before = { followupId: f[0].id, status: f[0].status };
        await this.followups.deleteFollowup(orgId, f[0].id, scope);
        break;
      }
      case 'note_added': {
        const n = (await this.db.execute(sql`
          SELECT id, content FROM lead_notes
          WHERE organization_id = ${orgId} AND lead_id = ${String(args.leadId || '')}::uuid AND created_by_id = ${userId}
            AND created_at BETWEEN ${at.toISOString()}::timestamptz - interval '2 minutes' AND ${at.toISOString()}::timestamptz + interval '2 minutes'
          ORDER BY abs(extract(epoch from created_at - ${at.toISOString()}::timestamptz)) ASC LIMIT 1
        `)) as unknown as Array<{ id: string; content: string }>;
        if (!n[0]) throw new BadRequestException(tr(lang, 'assistant.brain.undo.noPrevious'));
        before = { noteId: n[0].id, content: n[0].content };
        await this.db.delete(leadNotes).where(and(eq(leadNotes.organizationId, orgId), eq(leadNotes.id, n[0].id)));
        break;
      }
      case 'lead_updated': {
        const leadId = String(args.leadId || '');
        const stageId = typeof args.stageId === 'string' && UUID.test(args.stageId) ? args.stageId : null;
        // The AI's own move: the audited target stage, done as the member (or marked _via assistant),
        // closest in time — never a person's or the stage bot's move in the same 2 minutes.
        const act = (await this.db.execute(sql`
          SELECT id, metadata FROM lead_activities
          WHERE organization_id = ${orgId} AND lead_id = ${leadId}::uuid AND type = 'stage_change'
            AND created_at BETWEEN ${at.toISOString()}::timestamptz - interval '2 minutes' AND ${at.toISOString()}::timestamptz + interval '2 minutes'
            AND (performed_by_id = ${userId}::uuid OR metadata ->> '_via' = 'assistant')
            ${stageId ? sql`AND metadata ->> 'toStageId' = ${stageId}` : sql``}
          ORDER BY abs(extract(epoch from created_at - ${at.toISOString()}::timestamptz)) ASC LIMIT 1
        `)) as unknown as Array<{ id: string; metadata: Record<string, unknown> | null }>;
        const fromStageId = act[0]?.metadata?.fromStageId;
        if (typeof fromStageId !== 'string' || !UUID.test(fromStageId)) throw new BadRequestException(tr(lang, 'assistant.brain.undo.noPrevious'));
        const toStageId = typeof act[0]?.metadata?.toStageId === 'string' ? (act[0]!.metadata!.toStageId as string) : undefined;
        before = { fromStageId, toStageId: toStageId ?? null };
        if (this.undoWrites) {
          // source 'undo' (WS-M): no routing re-run, no won/lost side effects, CAPI drops the milestone.
          const r = await this.undoWrites.revertStage(actor, { leadId, fromStageId, toStageId, activityId: act[0]?.id });
          if (!r.ok) throw new BadRequestException(tr(lang, r.reason));
        } else {
          await this.leads.update(orgId, viewer.userId, leadId, { stageId: fromStageId } as never, scope, { stageChangeMetadata: { undo: true, _via: 'assistant_undo' }, source: 'undo' });
        }
        break;
      }
      case 'task_done': {
        const taskId = String(args.taskId || '');
        if (!this.undoWrites || !UUID.test(taskId)) throw new BadRequestException(tr(lang, 'assistant.brain.undo.noPrevious'));
        const r = await this.undoWrites.reopenTask(actor, taskId);
        if (!r.ok) throw new BadRequestException(tr(lang, r.reason));
        before = { taskId, status: 'done' };
        break;
      }
      case 'memory_added':
      case 'memory_restored': {
        const memoryId = String(((payload.ref || {}) as Record<string, unknown>).memoryId || '');
        before = payload.after ?? null;
        if (!(await this.memory.removeById(orgId, userId, memoryId, viewer.userId))) throw new BadRequestException(tr(lang, 'assistant.brain.undo.noPrevious'));
        break;
      }
      case 'memory_deleted':
      case 'memory_evicted': {
        const memoryId = String(((payload.ref || {}) as Record<string, unknown>).memoryId || '');
        before = payload.before ?? null;
        if (!(await this.memory.restoreById(orgId, userId, memoryId, viewer.userId))) throw new BadRequestException(tr(lang, 'assistant.brain.undo.noPrevious'));
        break;
      }
      case 'memory_edited': {
        const memoryId = String(((payload.ref || {}) as Record<string, unknown>).memoryId || '');
        const prev = (payload.before || {}) as { text?: string; kind?: string; pinned?: boolean };
        before = payload.after ?? null;
        if (!(await this.memory.revertText(orgId, userId, memoryId, prev, viewer.userId))) throw new BadRequestException(tr(lang, 'assistant.brain.undo.noPrevious'));
        break;
      }
      default:
        throw new BadRequestException('This action cannot be undone');
    }

    await this.redis.set(`assistant:undone:${row.src}:${row.id}`, viewer.userId, UNDONE_TTL_S).catch(() => undefined);
    await writeBrainEvent(this.db, { organizationId: orgId, userId, kind: 'undo', byUserId: viewer.userId, ref: { historyId, kind }, before, after: null });
    await this.db
      .insert(mcpAuditLogs)
      .values({
        organizationId: orgId,
        apiKeyId: null,
        toolName: 'undo_agent_action',
        arguments: { historyId, kind, targetUserId: userId, _via: 'assistant_undo', _userId: viewer.userId },
        success: true,
      })
      .catch((err) => this.logger.warn(`undo audit row failed: ${String(err)}`));
    await this.cache.bumpMember(orgId, userId);
    const fresh = await this.build(orgId, userId, { limit: 50 }, lang, await this.memoryView(viewer, userId));
    return { ok: true, item: fresh.items.find((i) => i.id === historyId) ?? null };
  }

  // ---- AI employee undo (v2, plan §4 "Undo") -------------------------------------------

  private async employeeRows(orgId: string, where: ReturnType<typeof sql>): Promise<UndoableRow[]> {
    const rows = (await this.db.execute(sql`
      SELECT id, kind, tool, lead_id, before, after, undo, created_at, erased_at, employee_id, run_id FROM ai_employee_journal
      WHERE organization_id = ${orgId} AND ${where} ORDER BY seq DESC LIMIT 100`)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      kind: String(r.kind),
      tool: (r.tool as string) ?? null,
      leadId: (r.lead_id as string) ?? null,
      before: (r.before as Record<string, unknown>) ?? null,
      after: (r.after as Record<string, unknown>) ?? null,
      undo: (r.undo as Record<string, unknown>) ?? null,
      createdAt: new Date(String(r.created_at)),
      erasedAt: r.erased_at ? new Date(String(r.erased_at)) : null,
      employeeId: String(r.employee_id),
      runId: (r.run_id as string) ?? null,
    })) as UndoableRow[];
  }

  /**
   * Undo what an AI employee did, for 7 days: one journal row, or every write of one run (newest
   * first). Runs as the person pressing Undo (their own permissions); each revert is journaled.
   * Only the owner, an admin or one of the employee's bosses.
   */
  async undoEmployee(viewer: Viewer, target: { rowId?: string | null; runId?: string | null }): Promise<{ undone: string[]; skipped: Array<{ rowId: string; reason: string }> }> {
    const orgId = viewer.organizationId;
    const id = target.rowId ?? target.runId ?? '';
    if (!UUID.test(id)) throw new NotFoundException('Nothing to undo');
    const rows = target.rowId ? await this.employeeRows(orgId, sql`id = ${id}::uuid`) : await this.employeeRows(orgId, sql`run_id = ${id}::uuid AND kind = 'write'`);
    if (!rows.length) throw new NotFoundException('Nothing to undo');
    const employeeId = (rows[0] as UndoableRow & { employeeId: string }).employeeId;
    const emp = (await this.db.execute(sql`SELECT reports_to FROM ai_employees WHERE organization_id = ${orgId} AND id = ${employeeId}::uuid`)) as unknown as Array<{ reports_to: string[] | null }>;
    const boss = (emp[0]?.reports_to ?? []).includes(viewer.userId);
    if (!boss && !['owner', 'admin'].includes(viewer.role)) throw new ForbiddenException('Only the owner, an admin or its bosses can undo its work');
    const ports = this.enginePorts?.get();
    const undone: string[] = [];
    const skipped: Array<{ rowId: string; reason: string }> = [];
    for (const row of rows) {
      const marked = !!(await this.redis.get(`aiemp:undone:${row.id}`).catch(() => null));
      const journaled = marked ? [] : ((await this.db.execute(sql`SELECT 1 FROM ai_employee_journal WHERE organization_id = ${orgId} AND kind = 'undo' AND after ->> 'undoneRowId' = ${row.id} LIMIT 1`)) as unknown as unknown[]);
      const already = marked || journaled.length > 0;
      const plan = undoPlanFor(row, new Date(), already);
      if (!plan.ok) {
        skipped.push({ rowId: row.id, reason: plan.reason });
        continue;
      }
      let ok = true;
      if (plan.tool === DELETE_NOTE) {
        const res = (await this.db.execute(sql`DELETE FROM lead_notes WHERE organization_id = ${orgId} AND id = ${String(plan.args.noteId)}::uuid RETURNING id`)) as unknown as unknown[];
        ok = res.length > 0;
      } else if (ports) {
        // Undo is the person's own tap (WS1: confirm needs the human-action marker).
        const res = await withHumanAction(viewer.userId, () => ports.callTool({ actor: { organizationId: orgId, userId: viewer.userId, role: viewer.role, scopes: ['*'], kind: 'human' }, tool: plan.tool, args: { ...plan.args, confirm: true } }));
        ok = !res.isError;
      } else ok = false;
      if (!ok) {
        skipped.push({ rowId: row.id, reason: 'revert_failed' });
        continue;
      }
      await this.redis.set(`aiemp:undone:${row.id}`, viewer.userId, 8 * 86_400).catch(() => undefined);
      await this.employeeJournal
        ?.write({ organizationId: orgId, employeeId, kind: 'undo', actorKind: 'human', actorUserId: viewer.userId, tool: row.tool, leadId: row.leadId, before: row.after, after: { undoneRowId: row.id, via: plan.tool }, result: { kind: 'diary.undone', params: { tool: row.tool ?? '', byName: '' } } })
        .catch((err) => this.logger.warn(`employee undo journal failed: ${String(err)}`));
      undone.push(row.id);
    }
    return { undone, skipped };
  }

  /** Guard the viewer may act for the member (used by MCP before dispatch). */
  async assertViewerFor(viewer: Viewer, userId: string): Promise<void> {
    if (viewer.userId === userId) return;
    await this.assertAccess(viewer, userId).catch(() => {
      throw new ForbiddenException('You cannot open this member\'s AI Brain');
    });
  }
}
