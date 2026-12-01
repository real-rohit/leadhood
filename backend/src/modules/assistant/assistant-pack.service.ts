/**
 * Lead context pack (CONTRACT §13, spec §3.2): ONE loader for everything the companion cards, the
 * panel and the model need about a lead. SQL only; cached in Redis under a version key made from
 * `conversations.last_message_at || leads.updated_at || latest lead_notes.created_at` plus a
 * per-lead epoch that `invalidate(leadId)` bumps (member send, inbound save, the agent's own writes).
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { isCustomerCommitmentTask } from '../ai/services/orchestration-v2/open-commitments.loader.js';
import { resolveExportPricing, toExportPrice } from '../products/export-price.util.js';
import { LEAD_CONTEXT_CHANGED, type LeadContextChangedEvent } from '../ai/constants/lead-context-events.js';
import { AssistantContextService } from './assistant-context.service.js';
import { ASSISTANT_PACK_INVALIDATE_EVENT, type AssistantPackInvalidateEvent } from './assistant-events.js';
import { AssistantDirectivesService } from './assistant-directives.service.js';
import { chip, clip, PACK_LIMITS, packCacheKey, packMessage, packVersion, type PackDepth, type RawMessageRow } from './assistant-pack.util.js';
import { mergeObserved, observedFromMessages, observedFromProformas, type ProformaLine } from './assistant-price.util.js';
import { customerLanguage, detectSignals } from './assistant-signals.util.js';
import { visibleLeadIdsFor, type ScopeViewer, UUID_RE } from './assistant-scope.util.js';
import type { LeadCard, LeadPack, LeadPackHandoff, ObservedRate, SourceChip } from './assistant.types.js';

const PACK_TTL = 10 * 60;
const EPOCH_TTL = 7 * 24 * 3600;

type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => (r as Row[]) || [];
const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export type PackLoadOptions = { depth?: PackDepth; now?: Date };

/** The cached pack keeps every recent performer; each read lists the others (never the viewer). */
const COLLEAGUE_REFS = '_colleagueRefs';
type CachedPack = LeadPack & { [COLLEAGUE_REFS]?: Array<{ id: string; name: string }> };
export function forViewer(pack: CachedPack, viewerUserId: string): LeadPack {
  const { [COLLEAGUE_REFS]: refs, ...rest } = pack;
  if (!refs) return rest;
  return { ...rest, colleagues: refs.filter((r) => r.id !== viewerUserId).map((r) => r.name).slice(0, 3) };
}

@Injectable()
export class AssistantPackService {
  private readonly logger = new Logger(AssistantPackService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Leads the viewer may see (scope + boss-instruction leads; owner / admin: all). */
  visibleLeadIds(viewer: ScopeViewer, ids: string[]): Promise<Set<string>> {
    return visibleLeadIdsFor(this.db, this.context, this.directives, viewer, ids);
  }

  /** 404 unless the lead exists in the org and the viewer may see it. */
  async assertVisible(viewer: ScopeViewer, leadId: string): Promise<void> {
    if (!UUID_RE.test(leadId || '')) throw new NotFoundException({ message: 'Lead not found' });
    const ok = await this.visibleLeadIds(viewer, [leadId]);
    if (!ok.has(leadId)) throw new NotFoundException({ message: 'Lead not found' });
  }

  private epochKey(leadId: string) {
    return `assistant:pack:epoch:${leadId}`;
  }

  /** The cache version for a lead: one cheap SELECT + the invalidation epoch. */
  async version(orgId: string, leadId: string): Promise<string> {
    const [r] = rows(
      await this.db.execute(sql`
        SELECT l.updated_at,
               (SELECT c.last_message_at FROM conversations c WHERE c.id = l.conversation_id) AS last_message_at,
               (SELECT max(n.created_at) FROM lead_notes n WHERE n.lead_id = l.id) AS last_note_at,
               GREATEST(
                 (SELECT max(t.updated_at) FROM tasks t WHERE t.lead_id = l.id),
                 (SELECT max(f.updated_at) FROM lead_followups f WHERE f.lead_id = l.id),
                 (SELECT max(p.updated_at) FROM proforma_invoices p WHERE p.lead_id = l.id)
               ) AS work_at
        FROM leads l WHERE l.organization_id = ${orgId} AND l.id = ${leadId}::uuid LIMIT 1`),
    );
    const epoch = (await this.redis.get(this.epochKey(leadId)).catch(() => null)) || '0';
    return `${packVersion({ lastMessageAt: r?.last_message_at, leadUpdatedAt: r?.updated_at, lastNoteAt: r?.last_note_at, workAt: r?.work_at })}${epoch === '0' ? '' : `-${epoch}`}`;
  }

  /** Forget every cached pack / panel of the lead (new message, note, call, follow-up, quote…). */
  async invalidate(leadId: string): Promise<void> {
    if (!UUID_RE.test(leadId || '')) return;
    try {
      const client = this.redis.getClient();
      await client.incr(this.epochKey(leadId));
      await client.expire(this.epochKey(leadId), EPOCH_TTL);
    } catch (err) {
      this.logger.debug(`pack invalidate skipped: ${String((err as Error)?.message || err)}`);
    }
  }

  /** Member send, inbound save, notes, calls, task remarks (inbox / resolver / leads / call reports). */
  @OnEvent(ASSISTANT_PACK_INVALIDATE_EVENT, { async: true })
  async onPackInvalidate(evt: AssistantPackInvalidateEvent): Promise<void> {
    await this.invalidateFor(evt?.organizationId, evt?.leadId ?? null, evt?.conversationId ?? null);
  }

  @OnEvent(LEAD_CONTEXT_CHANGED, { async: true })
  async onLeadContextChanged(evt: LeadContextChangedEvent): Promise<void> {
    await this.invalidateFor(evt?.organizationId, null, evt?.conversationId ?? null);
  }

  /** Invalidates by lead, or every lead of the conversation when only the chat is known. */
  private async invalidateFor(orgId: string | undefined, leadId: string | null, conversationId: string | null): Promise<void> {
    if (leadId && UUID_RE.test(leadId)) return this.invalidate(leadId);
    if (!orgId || !conversationId || !UUID_RE.test(conversationId)) return;
    try {
      const found = rows(
        await this.db.execute(sql`
          SELECT id::text AS id FROM leads WHERE organization_id = ${orgId} AND conversation_id = ${conversationId}::uuid AND deleted_at IS NULL LIMIT 5`),
      );
      for (const r of found) await this.invalidate(String(r.id));
    } catch (err) {
      this.logger.debug(`pack invalidate lookup skipped: ${String((err as Error)?.message || err)}`);
    }
  }

  /** The pack, from cache when the version matches. Throws NotFound when the viewer may not see the lead. */
  async load(orgId: string, leadId: string, viewer: ScopeViewer, opts: PackLoadOptions = {}): Promise<LeadPack> {
    const depth: PackDepth = opts.depth ?? 'brief';
    await this.assertVisible(viewer, leadId);
    const v = await this.version(orgId, leadId);
    const key = packCacheKey(orgId, leadId, depth, v);
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return forViewer(JSON.parse(cached) as CachedPack, viewer.userId);
      } catch {
        /* rebuild */
      }
    }
    const pack = await this.build(orgId, leadId, viewer, depth, opts.now ?? new Date());
    await this.redis.set(key, JSON.stringify(pack), PACK_TTL).catch(() => undefined);
    return forViewer(pack, viewer.userId);
  }

  /** Same pack for several leads (cards only), e.g. the today line. */
  async cards(orgId: string, leadIds: string[], viewer: ScopeViewer): Promise<LeadCard[]> {
    const ok = await this.visibleLeadIds(viewer, leadIds);
    const ids = leadIds.filter((id) => ok.has(id));
    if (!ids.length) return [];
    const base = await this.context.leadCards(orgId, ids);
    const extra = await this.cardExtras(orgId, ids);
    return base.map((c) => ({ ...c, ...(extra.get(c.id) ?? {}) }));
  }

  /** aiStatus / aiAutoResumeAt / open quote / promise / last call / open task count per lead. */
  private async cardExtras(orgId: string, ids: string[]): Promise<Map<string, Partial<LeadCard>>> {
    const idList = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const r = rows(
      await this.db.execute(sql`
        SELECT l.id,
               c.ai_status, c.ai_auto_resume_at,
               (SELECT row_to_json(q) FROM (SELECT p.id, p.number, p.grand_total AS total, p.currency, p.sent_at
                  FROM proforma_invoices p WHERE p.lead_id = l.id AND p.deleted_at IS NULL AND p.kind = 'proforma'
                    AND p.status IN ('sent','viewed') ORDER BY p.sent_at DESC NULLS LAST LIMIT 1) q) AS open_quote,
               (SELECT count(*)::int FROM tasks t WHERE t.lead_id = l.id AND t.deleted_at IS NULL
                  AND t.status IN ('todo','in_progress','blocked') AND COALESCE(t.task_type,'') NOT IN ('fms','help_slip')) AS open_tasks,
               (SELECT max(e.called_at) FROM agent_phone_call_events e WHERE e.lead_id = l.id) AS last_call_at,
               (SELECT t.metadata->>'reason' FROM tasks t WHERE t.lead_id = l.id AND t.deleted_at IS NULL
                  AND t.status IN ('todo','in_progress','blocked') AND COALESCE(t.task_type,'') LIKE 'escalation%'
                  ORDER BY t.created_at DESC LIMIT 1) AS handoff_reason
        FROM leads l
        LEFT JOIN conversations c ON c.id = l.conversation_id
        WHERE l.organization_id = ${orgId} AND l.id IN (${idList})`),
    );
    const out = new Map<string, Partial<LeadCard>>();
    for (const x of r) {
      const q = obj(x.open_quote);
      out.set(String(x.id), {
        aiStatus: (x.ai_status as LeadCard['aiStatus']) ?? null,
        aiAutoResumeAt: iso(x.ai_auto_resume_at),
        openQuote: x.open_quote ? { id: String(q.id), number: (q.number as string) ?? null, total: num(q.total), currency: (q.currency as string) ?? null, sentAt: iso(q.sent_at) } : null,
        openTasks: Number(x.open_tasks || 0),
        lastCallAt: iso(x.last_call_at),
        handoffReason: (x.handoff_reason as string) ?? null,
      });
    }
    return out;
  }

  private async build(orgId: string, leadId: string, viewer: ScopeViewer, depth: PackDepth, now: Date): Promise<LeadPack> {
    const [card] = await this.context.leadCards(orgId, [leadId]);
    if (!card) throw new NotFoundException({ message: 'Lead not found' });
    const extras = (await this.cardExtras(orgId, [leadId])).get(leadId) ?? {};
    Object.assign(card, extras);
    const sources: SourceChip[] = [];
    const empty: LeadPack = {
      card,
      handoff: null,
      memory: { summary: '', internal: '', facts: [] },
      wants: { products: [], productInterest: card.productInterest ?? null, qtyText: null, budgetText: null, city: card.city ?? null, timeline: null },
      openTasks: [],
      followups: [],
      quotes: [],
      commitments: [],
      calls: [],
      notes: [],
      lastMessages: [],
      pricing: { listed: [], rules: [], authority: null, observed: [] },
      signals: [],
      bestWindow: null,
      language: 'other',
      colleagues: [],
      sources,
      loadedAt: now.toISOString(),
    };

    const msgLimit = depth === 'card' ? 3 : PACK_LIMITS.messages;
    const [leadRow, msgRows, taskRows, fuRows, quoteRows, callRows, noteRows, productRows, ruleRows, authRow, compRows, colleagueRows, orgRow] = await Promise.all([
      this.db.execute(sql`SELECT ai_memory, customer_data, phone, assigned_user_id FROM leads WHERE organization_id = ${orgId} AND id = ${leadId}::uuid LIMIT 1`),
      card.conversationId
        ? this.db.execute(sql`
            SELECT m.id, m.sender_type, m.content, m.metadata, m.created_at FROM messages m
            WHERE m.conversation_id = ${card.conversationId}::uuid AND m.deleted_at IS NULL AND COALESCE(m.is_internal, false) = false
            ORDER BY m.created_at DESC LIMIT ${msgLimit}`)
        : Promise.resolve([]),
      this.db.execute(sql`
        SELECT t.id, t.title, t.due_at, t.task_type, t.metadata, t.created_at FROM tasks t
        WHERE t.organization_id = ${orgId} AND t.lead_id = ${leadId}::uuid AND t.deleted_at IS NULL
          AND t.status IN ('todo','in_progress','blocked') AND COALESCE(t.task_type,'') NOT IN ('fms','help_slip')
        ORDER BY (t.due_at IS NULL), t.due_at ASC LIMIT 12`),
      this.db.execute(sql`
        SELECT id, due_at, subject FROM lead_followups WHERE lead_id = ${leadId}::uuid AND status IN ('scheduled','snoozed')
        ORDER BY due_at ASC LIMIT 3`),
      this.db.execute(sql`
        SELECT id, number, status, grand_total, currency, sent_at, pdf_key, data FROM proforma_invoices
        WHERE organization_id = ${orgId} AND lead_id = ${leadId}::uuid AND deleted_at IS NULL AND kind = 'proforma'
        ORDER BY created_at DESC LIMIT ${PACK_LIMITS.quotes}`).catch(() => []),
      this.db.execute(sql`
        SELECT a.id, a.created_at, a.description, a.metadata, u.name AS by_name,
               (SELECT m.metadata->>'transcript' FROM messages m WHERE m.id = NULLIF(a.metadata->>'noteId','')::uuid LIMIT 1) AS transcript
        FROM lead_activities a LEFT JOIN users u ON u.id = a.performed_by_id
        WHERE a.organization_id = ${orgId} AND a.lead_id = ${leadId}::uuid AND a.type = 'call'
        ORDER BY a.created_at DESC LIMIT ${PACK_LIMITS.calls}`).catch(() => []),
      this.db.execute(sql`
        SELECT n.created_at, n.content, u.name AS by_name FROM lead_notes n LEFT JOIN users u ON u.id = n.created_by_id
        WHERE n.lead_id = ${leadId}::uuid ORDER BY n.created_at DESC LIMIT ${PACK_LIMITS.notes}`),
      this.db.execute(sql`
        SELECT p.id, p.name, p.unit, p.base_price, p.currency, lp.quantity FROM lead_products lp JOIN products p ON p.id = lp.product_id
        WHERE lp.organization_id = ${orgId} AND lp.lead_id = ${leadId}::uuid AND p.deleted_at IS NULL ORDER BY lp.created_at DESC LIMIT 6`).catch(() => []),
      this.db.execute(sql`
        SELECT product_id, rule_type, minimum_price, discount_percentage, condition FROM pricing_rules
        WHERE organization_id = ${orgId} AND is_active = true LIMIT 50`).catch(() => []),
      this.db.execute(sql`SELECT max_discount_percent, auto_approval_discount_percent, approval_required_amount FROM negotiation_rules WHERE organization_id = ${orgId} LIMIT 1`).catch(() => []),
      this.db.execute(sql`SELECT competitor_name FROM competitor_battlecards WHERE organization_id = ${orgId} AND approved = true LIMIT 30`).catch(() => []),
      this.db.execute(sql`
        SELECT DISTINCT u.id::text AS id, u.name FROM lead_activities a JOIN users u ON u.id = a.performed_by_id
        WHERE a.organization_id = ${orgId} AND a.lead_id = ${leadId}::uuid
          AND a.created_at > now() - interval '60 days' LIMIT 4`).catch(() => []),
      this.db.execute(sql`SELECT settings FROM organizations WHERE id = ${orgId} LIMIT 1`).catch(() => []),
    ]);

    const lead = rows(leadRow)[0] ?? {};
    const memory = obj(lead.ai_memory);
    const customerData = obj(lead.customer_data);
    const facts = Array.isArray(memory.facts) ? (memory.facts as unknown[]).map((f) => (typeof f === 'string' ? f : String(obj(f).text || obj(f).fact || ''))).filter(Boolean).slice(0, 8) : [];
    empty.memory = {
      summary: clip(memory.summary, 600),
      internal: clip(memory.internal_summary ?? memory.internal, 300),
      facts: facts.map((f) => clip(f, 120)),
    };

    const messages = rows(msgRows)
      .reverse()
      .map((r) => packMessage(r as unknown as RawMessageRow));
    empty.lastMessages = messages;
    for (const m of messages.slice(-3)) if (m.from === 'customer') sources.push(chip('message', m.id, m.at, m.text));

    const tasks = rows(taskRows);
    const handoffTask = tasks.find((t) => String(t.task_type || '').startsWith('escalation'));
    if (handoffTask) {
      const md = obj(handoffTask.metadata);
      const brief = obj(md.agentBrief);
      const source = String(md.source || md.handedBy || '').toLowerCase();
      const handedBy: LeadPackHandoff['handedBy'] = /owner|renotify/.test(source) ? 'owner' : /rout/.test(source) ? 'routing' : /manual|human|member/.test(source) ? 'manual' : 'bot';
      empty.handoff = {
        at: iso(handoffTask.created_at) ?? now.toISOString(),
        reason: clip(md.reason || md.pauseReason || handoffTask.title, 200),
        category: (md.category as string) ?? (md.escalationCategory as string) ?? null,
        diagnosis: md.diagnosis ? clip(md.diagnosis, 200) : null,
        handedBy,
        taskId: String(handoffTask.id),
        brief:
          typeof brief.customerSaid === 'string' && typeof brief.agentShould === 'string'
            ? { customerSaid: clip(brief.customerSaid, 300), agentShould: clip(brief.agentShould, 300), suggestedReply: typeof brief.suggestedReply === 'string' ? clip(brief.suggestedReply, 400) : null }
            : null,
      };
      sources.push(chip('task', String(handoffTask.id), empty.handoff.at, empty.handoff.reason));
    }
    empty.openTasks = tasks
      .filter((t) => !String(t.task_type || '').startsWith('escalation'))
      .slice(0, PACK_LIMITS.openTasks)
      .map((t) => {
        const due = iso(t.due_at);
        const title = String(t.title || '');
        const kind: 'promise' | 'task' | 'visit' = isCustomerCommitmentTask({ taskType: t.task_type as string, title }) ? 'promise' : /visit|विज़िट|विजिट/i.test(title) ? 'visit' : 'task';
        const brief = obj(obj(t.metadata).agentBrief);
        return { id: String(t.id), title: clip(title, 160), dueAt: due, overdue: !!due && new Date(due).getTime() < now.getTime(), kind, brief: typeof brief.agentShould === 'string' ? clip(brief.agentShould, 200) : null };
      });
    empty.followups = rows(fuRows).map((f) => ({ id: String(f.id), dueAt: iso(f.due_at) ?? now.toISOString(), subject: (f.subject as string) ?? null }));

    empty.quotes = rows(quoteRows).map((q) => {
      const items = Array.isArray(obj(q.data).items) ? (obj(q.data).items as Row[]) : [];
      return {
        id: String(q.id),
        number: (q.number as string) ?? null,
        status: String(q.status || 'draft'),
        total: num(q.grand_total),
        currency: (q.currency as string) ?? null,
        sentAt: iso(q.sent_at),
        pdfUrl: null,
        items: items.slice(0, 6).map((it) => ({ name: String(it.description || it.name || ''), qty: num(it.qty), unit: (it.unit as string) ?? null, rate: num(it.rate) })),
      };
    });
    for (const q of empty.quotes.slice(0, 1)) sources.push(chip('quote', q.id, q.sentAt, q.number));

    empty.calls = rows(callRows).map((c) => {
      const md = obj(c.metadata);
      const transcript = (c.transcript as string) || (md.transcript as string) || '';
      return {
        id: String(c.id),
        at: iso(c.created_at) ?? now.toISOString(),
        byName: (c.by_name as string) ?? null,
        seconds: num(md.durationSeconds ?? md.duration_seconds),
        outcome: (md.outcome as string) ?? null,
        summary: clip(md.summary || c.description, 240) || null,
        transcriptExcerpt: transcript ? clip(transcript, PACK_LIMITS.transcriptChars) : null,
        noteId: (md.noteId as string) ?? null,
      };
    });
    for (const c of empty.calls.slice(0, 1)) sources.push(chip('call', c.id, c.at, c.summary));

    empty.notes = rows(noteRows).map((n) => ({ at: iso(n.created_at) ?? now.toISOString(), byName: (n.by_name as string) ?? null, text: clip(n.content, PACK_LIMITS.noteChars) }));

    // Commitments: dated promise tasks + undated memory commitments (background, stale allowed).
    for (const t of empty.openTasks.filter((x) => x.kind === 'promise')) empty.commitments.push({ by: 'us', text: t.title, at: t.dueAt ?? now.toISOString(), dueAt: t.dueAt ?? null, source: 'note' });
    const memCommit = Array.isArray(memory.commitments) ? (memory.commitments as unknown[]) : [];
    for (const c of memCommit.slice(0, 3)) {
      const text = typeof c === 'string' ? c : String(obj(c).text || obj(c).commitment || '');
      if (!text) continue;
      const by: 'us' | 'customer' = /customer|client|ग्राहक/i.test(String(obj(c).by || '')) ? 'customer' : 'us';
      empty.commitments.push({ by, text: clip(text, 160), at: iso(memory.last_updated) ?? now.toISOString(), dueAt: iso(obj(c).dueAt) ?? null, source: 'chat' });
    }

    // Wants
    const products = rows(productRows);
    empty.wants = {
      products: products.map((p) => String(p.name)),
      productInterest: card.productInterest ?? null,
      qtyText: products.find((p) => Number(p.quantity) > 1) ? `${products.map((p) => `${p.quantity} × ${p.name}`).join(', ')}` : (customerData.quantity as string) ?? null,
      budgetText: (customerData.budget as string) ?? null,
      city: card.city ?? null,
      timeline: (customerData.timeline as string) ?? null,
    };

    // Pricing (configured tier)
    const settings = obj(rows(orgRow)[0]?.settings);
    const exportCfg = resolveExportPricing(obj(settings.productSharing), settings.defaultCountryCode as string | undefined);
    const abroad = !!card.country && !/^(in|india|भारत)$/i.test(card.country);
    empty.pricing.listed = products.map((p) => ({
      productId: String(p.id),
      name: String(p.name),
      unit: (p.unit as string) ?? null,
      listPrice: num(p.base_price),
      currency: (p.currency as string) ?? 'INR',
      ...(abroad && exportCfg.enabled ? { exportFob: toExportPrice(p.base_price, exportCfg, p.currency as string) } : {}),
    }));
    const productIds = new Set(products.map((p) => String(p.id)));
    empty.pricing.rules = rows(ruleRows)
      .filter((r) => !r.product_id || productIds.has(String(r.product_id)))
      .map((r) => ({
        name: String(r.rule_type),
        text: r.rule_type === 'minimum_price_floor' ? `floor ${r.minimum_price}` : `${r.discount_percentage}% ${JSON.stringify(r.condition ?? {})}`,
      }));
    const auth = rows(authRow)[0];
    empty.pricing.authority = auth
      ? { maxDiscountPercent: num(auth.max_discount_percent), autoApprovalDiscountPercent: num(auth.auto_approval_discount_percent), approvalRequiredAmount: num(auth.approval_required_amount) }
      : null;
    if (depth === 'full') {
      empty.pricing.observed = await this.observedRates(orgId, leadId, card.conversationId ?? null, empty.pricing.listed, now).catch(() => []);
    }

    // Signals, language, window, colleagues
    const stageKind = await this.stageKind(orgId, leadId);
    const lastCustomer = [...messages].reverse().find((m) => m.from === 'customer');
    empty.signals = detectSignals(messages, {
      lastCustomerAt: lastCustomer?.at ?? null,
      stageKind,
      lastQuoteSentAt: empty.quotes.find((q) => q.sentAt && ['sent', 'viewed'].includes(q.status))?.sentAt ?? null,
      promiseOpen: empty.openTasks.some((t) => t.kind === 'promise'),
      competitors: rows(compRows).map((r) => String(r.competitor_name)),
      now,
    });
    empty.language = customerLanguage(messages);
    // Cached for every viewer: all recent performers; load() drops the viewer (forViewer).
    (empty as CachedPack)[COLLEAGUE_REFS] = rows(colleagueRows)
      .map((r) => ({ id: String(r.id || ''), name: String(r.name || '') }))
      .filter((r) => r.name);
    if (depth !== 'card') empty.bestWindow = await this.context.bestReplyWindow(orgId, leadId).catch(() => null);
    card.signals = empty.signals;
    card.promiseOpen = empty.commitments.find((c) => c.by === 'us') ? { text: empty.commitments.find((c) => c.by === 'us')!.text, dueAt: empty.commitments.find((c) => c.by === 'us')!.dueAt ?? null } : null;
    return empty;
  }

  private async stageKind(orgId: string, leadId: string): Promise<string | null> {
    const [r] = rows(await this.db.execute(sql`SELECT s.kind FROM leads l JOIN lead_stages s ON s.id = l.stage_id WHERE l.organization_id = ${orgId} AND l.id = ${leadId}::uuid LIMIT 1`).catch(() => []));
    return (r?.kind as string) ?? null;
  }

  /**
   * Zero-config observed tier (spec §3.4 #3b): rates in outbound messages to this lead (180 d) and
   * line items of sent / accepted proformas for the same product across the org (60 d, ≤ 50 rows).
   */
  async observedRates(orgId: string, leadId: string, conversationId: string | null, listed: Array<{ productId: string; name: string; unit?: string | null }>, now = new Date()): Promise<ObservedRate[]> {
    const [msgRows, piRows] = await Promise.all([
      conversationId
        ? this.db.execute(sql`
            SELECT m.content AS text, m.created_at AS at FROM messages m
            WHERE m.conversation_id = ${conversationId}::uuid AND m.deleted_at IS NULL AND m.sender_type IN ('user','ai')
              AND COALESCE(m.is_internal, false) = false AND m.created_at > now() - interval '180 days'
              AND m.content ~* '(₹|rs\\.?|inr|rate|price|bhav|रेट|भाव|दाम|कीमत)\\s*:?\\s*[0-9]'
            ORDER BY m.created_at DESC LIMIT 50`)
        : Promise.resolve([]),
      this.db.execute(sql`
        SELECT p.status, COALESCE(p.sent_at, p.updated_at) AS at, it->>'productId' AS product_id, it->>'description' AS name, it->>'unit' AS unit, it->>'rate' AS rate
        FROM proforma_invoices p, jsonb_array_elements(COALESCE(p.data->'items', '[]'::jsonb)) it
        WHERE p.organization_id = ${orgId} AND p.deleted_at IS NULL AND p.kind = 'proforma'
          AND p.status IN ('sent','viewed','accepted','approved','paid','partially_paid','generated')
          AND COALESCE(p.sent_at, p.updated_at) > now() - interval '60 days'
        ORDER BY COALESCE(p.sent_at, p.updated_at) DESC LIMIT 50`).catch(() => []),
    ]);
    const lines: ProformaLine[] = rows(piRows).map((r) => ({
      productId: (r.product_id as string) ?? null,
      name: String(r.name || ''),
      unit: (r.unit as string) ?? null,
      rate: num(r.rate) ?? 0,
      at: iso(r.at) ?? now.toISOString(),
      status: String(r.status || ''),
    }));
    const outbound = rows(msgRows).map((r) => ({ text: String(r.text || ''), at: iso(r.at) ?? now.toISOString() }));
    const items = listed.length ? listed : [{ productId: '', name: 'product', unit: null }];
    const out: ObservedRate[] = [];
    for (const item of items) {
      const fromMsgs = listed.length === 1 || !listed.length ? observedFromMessages(outbound, item.name) : observedFromMessages(outbound.filter((m) => m.text.toLowerCase().includes(item.name.toLowerCase().split(' ')[0])), item.name);
      const merged = mergeObserved(fromMsgs[0] ?? null, observedFromProformas(lines, { productId: item.productId || null, name: item.name, unit: item.unit }, now));
      if (merged) out.push({ ...merged, productId: item.productId || merged.productId });
    }
    return out;
  }
}
