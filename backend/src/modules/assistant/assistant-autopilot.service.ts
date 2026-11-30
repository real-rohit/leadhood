import { HttpException, HttpStatus, Injectable, Logger, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { canAccessAssignedUser, resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  parseNaiveInZone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import type { AIMessage } from '../ai/providers/ai-provider.interface.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { McpExecutorService } from '../mcp/mcp-executor.service.js';
import type { McpActor } from '../mcp/mcp-tool.util.js';
import { webMcpScopesForRole } from '../mcp/webmcp.util.js';
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import {
  approveCounts,
  buildAutopilotPrompt,
  checkRunItem,
  defaultSelected,
  isDraftedKind,
  parseAutopilotDrafts,
  selectAutopilotCandidates,
  stripPriceNumbers,
  type AutopilotCandidate,
  type AutopilotDraftInput,
  type AutopilotSources,
} from './assistant-autopilot.util.js';
import { AssistantBudgetExceededError, AssistantBudgetService } from './assistant-budget.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService, canDirect } from './assistant-directives.service.js';
import { detectDraftLanguage, draftChatLine, type DraftChatLine } from './assistant-drafts.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import type { AssistantLanguage, AutopilotItem, AutopilotPlan, LeadCard } from './assistant.types.js';

/** Same per-member daily budget as the agent's chat turns. */
const DAILY_TURN_CAP = 150;
const PLAN_TTL = 2 * 3600;
/** Plans written into the Morning Edition stay valid for the working day. */
export const EDITION_PLAN_TTL = 16 * 3600;
const CHAT_ROWS = 8;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Customer asked for photos / designs / a catalogue (Hinglish, English, Devanagari). */
const PHOTO_ASK = String.raw`(photo|photos|pic|pics|picture|image|design|designs|catalog|catalogue|video|फोटो|फ़ोटो|डिज़ाइन|डिजाइन)`;
/** Customer asked for a rate (Hinglish, English, Devanagari). */
const RATE_ASK = String.raw`(rate|price|cost|kitna|kitne|kitni|quote|quotation|bhav|bhaav|भाव|रेट|कीमत|दाम|कितना)`;

export type AutopilotViewer = { organizationId: string; userId: string; role: string; permissions?: string[] };

/** What Redis keeps per plan (ids the screen never needs stay here). */
type StoredPlan = AutopilotPlan & {
  orgId: string;
  userId: string;
  createdAt: string;
  extra: Record<string, { followupId?: string | null; taskId?: string | null; templateId?: string | null; productIds?: string[] }>;
  /** Seconds the plan lives (edition plans last the working day). */
  ttl?: number;
};

export type RunItemResult = { ok: boolean; error?: string; result?: unknown };

const planKey = (id: string) => `assistant:autopilot:${id}`;
const doneKey = (planId: string, itemId: string) => `assistant:autopilot:done:${planId}:${itemId}`;

/**
 * AI Agent Autopilot: "I already did your work — approve it". Prepares up to 15 pieces of
 * work (reply drafts, follow-up messages, calls, reminders) with ONE flash-lite call, keeps
 * the plan 2 h in Redis, and runs approved items one by one as the member through the MCP
 * executor (same permissions as everywhere else). Nothing is sent until the member approves.
 */
@Injectable()
export class AssistantAutopilotService {
  private readonly logger = new Logger(AssistantAutopilotService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly aiCore: AiCoreService,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
    private readonly watch: AssistantWatchService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly budget?: AssistantBudgetService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Resolved lazily: McpModule's executor → this service → executor would be a DI cycle. */
  private get executor(): McpExecutorService {
    return this.moduleRef.get(McpExecutorService, { strict: false });
  }

  /** The member as an MCP actor (same rules as the agent / WebMCP). */
  actorFor(viewer: AutopilotViewer): McpActor {
    return {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      role: viewer.role,
      grantedPermissions: viewer.permissions ?? [],
      scopes: webMcpScopesForRole(viewer.role, true),
      apiKeyId: '',
      clientType: 'assistant',
      kind: 'assistant',
    };
  }

  // ---- plan ---------------------------------------------------------------------

  /**
   * `background: true` (Morning Edition / nightly runs) never counts against the member's turn
   * budget (count 0); a tap on "Autopilot" counts one turn.
   */
  async plan(
    viewer: AutopilotViewer,
    opts: { countTurn?: boolean; background?: boolean; language?: AssistantLanguage; ttlSeconds?: number } = {},
  ): Promise<AutopilotPlan> {
    const org = viewer.organizationId;
    const [lang, tz, settings] = await Promise.all([
      opts.language ? Promise.resolve(opts.language) : this.context.languageOf(org, viewer.userId),
      loadOrgTimezone(this.db, org),
      this.watch.getSettings(org),
    ]);
    const sources = await this.sources(viewer);
    const candidates = selectAutopilotCandidates(sources, undefined, { quoteMode: settings.quoteMode ?? 'draft_and_send' });

    const drafting = candidates.filter((c) => isDraftedKind(c.kind));
    if (opts.background !== true && opts.countTurn !== false && !(await this.countTurn(viewer, tz))) {
      throw new HttpException('Daily AI Agent limit reached. Try again tomorrow.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const cards = await this.context.leadCards(org, candidates.map((c) => c.leadId));
    const cardById = new Map(cards.map((c) => [c.id, c]));
    const drafts = drafting.length ? await this.draftAll(viewer, drafting, cardById).catch((err) => {
      // A used-up budget (429) must reach the member; only provider / parse failures are swallowed.
      if (err instanceof HttpException) throw err;
      if (err instanceof AssistantBudgetExceededError) throw new HttpException(err.message, HttpStatus.TOO_MANY_REQUESTS);
      this.logger.warn(`Autopilot drafts failed: ${String(err)}`);
      return new Map<string, string>();
    }) : new Map<string, string>();

    const planId = randomUUID();
    const items: AutopilotItem[] = [];
    const extra: StoredPlan['extra'] = {};
    for (const c of candidates) {
      // Drafts never carry a price number: the sentence goes, an empty draft drops the row.
      const preview = isDraftedKind(c.kind) ? stripPriceNumbers(drafts.get(c.leadId) || '') : undefined;
      // A message item with no draft cannot be approved in one tap: leave it out.
      if (isDraftedKind(c.kind) && !preview) continue;
      const card = cardById.get(c.leadId);
      const name = card?.displayName || card?.name || c.leadName || '';
      const id = String(items.length + 1);
      items.push({
        id,
        kind: c.kind,
        leadId: c.leadId,
        leadName: name,
        conversationId: c.conversationId,
        title: tr(lang, `assistant.autopilot.title.${c.kind}` as MessageKey, { name }),
        ...(preview ? { preview } : {}),
        why: this.why(lang, tz, c),
        // Paid templates start unticked: approving one is its own tap.
        selected: defaultSelected(c.kind),
        ...(c.kind === 'template'
          ? { costNote: tr(lang, 'assistant.autopilot.templateCost', { name: (c.templateName || '').slice(0, 60) }), templateId: c.templateId ?? null }
          : {}),
        ...(c.productIds?.length ? { productIds: c.productIds } : {}),
        status: null,
      });
      extra[id] = {
        followupId: c.followupId ?? null,
        taskId: c.taskId ?? null,
        templateId: c.templateId ?? null,
        productIds: c.productIds ?? [],
      };
    }
    const templates = items.filter((i) => i.kind === 'template').length;
    const summary = !items.length
      ? tr(lang, 'assistant.autopilot.summaryEmpty')
      : templates
        ? tr(lang, 'assistant.autopilot.summaryTemplates', { n: items.length, m: templates })
        : tr(lang, 'assistant.autopilot.summary', { n: items.length });
    const stored: StoredPlan = { planId, summary, items, orgId: org, userId: viewer.userId, createdAt: new Date().toISOString(), extra };
    await this.redis.set(planKey(planId), JSON.stringify({ ...stored, ttl: opts.ttlSeconds ?? PLAN_TTL }), opts.ttlSeconds ?? PLAN_TTL);
    return { planId, summary, items };
  }

  /** The member's own work, from the same reads as Agent Watch and the one-by-one queue. */
  private async sources(viewer: AutopilotViewer): Promise<AutopilotSources> {
    const org = viewer.organizationId;
    const settings = await this.watch.getSettings(org);
    const [waiting, followupsAll, directives, tasks, noPlan, products, quotes, cold] = await Promise.all([
      this.context.waitingReplies(org, viewer.userId, settings.hotReplyMinutes, 30).catch(() => []),
      this.watch.dueFollowups(org, viewer.userId).catch(() => []),
      this.directives.forMember(org, viewer.userId, viewer.role).catch(() => []),
      this.context.openTasks(org, viewer.userId, 60).catch(() => []),
      this.noPlanLeads(org, viewer.userId).catch(() => []),
      this.photoAskLeads(org, viewer.userId).catch(() => []),
      this.rateAskLeads(org, viewer.userId).catch(() => []),
      this.coldLeads(org, viewer.userId).catch(() => []),
    ]);
    // Follow-ups on an official number with the 24 h window closed need an approved template.
    const windows = await this.closedTemplateWindows(
      org,
      followupsAll.map((f) => f.conversationId).filter((x): x is string => !!x && UUID.test(x)),
    ).catch(() => new Map<string, { templateId: string | null; templateName: string | null }>());
    const followups = followupsAll.filter((f) => !(f.conversationId && windows.has(f.conversationId)));
    // A free re-engage message cannot go on an official number once the window closed.
    const coldClosed = await this.closedTemplateWindows(org, cold.map((c) => c.conversationId)).catch(() => new Map());
    const coldOpen = cold.filter((c) => !coldClosed.has(c.conversationId));
    const templates = followupsAll
      .filter((f) => f.conversationId && windows.has(f.conversationId) && f.leadId)
      .map((f) => ({
        leadId: f.leadId as string,
        leadName: f.leadName || '',
        conversationId: f.conversationId as string,
        followupId: f.id,
        dueAt: f.dueAt,
        templateId: windows.get(f.conversationId as string)!.templateId,
        templateName: windows.get(f.conversationId as string)!.templateName,
      }));
    const callRaw: Array<{ leadId: string; source: 'directive' | 'task_overdue'; note: string; fromName?: string; taskId?: string }> = [];
    for (const d of directives.filter((x) => !x.done)) {
      for (const id of d.leadIds) callRaw.push({ leadId: id, source: 'directive', note: d.text, fromName: d.fromName });
    }
    for (const t of tasks.filter((x) => x.overdue && x.leadId)) {
      callRaw.push({ leadId: t.leadId!, source: 'task_overdue', note: t.title, taskId: t.id });
    }
    const allIds = [
      ...waiting.map((w) => w.leadId),
      ...followups.map((f) => f.leadId),
      ...callRaw.map((c) => c.leadId),
      ...noPlan.map((n) => n.leadId),
      ...products.map((p) => p.leadId),
      ...quotes.map((q) => q.leadId),
      ...coldOpen.map((c) => c.leadId),
    ].filter((x): x is string => !!x && UUID.test(x));
    const visible = await this.visibleLeadIds(viewer, allIds);
    const callCards = await this.context.leadCards(org, [...new Set(callRaw.map((c) => c.leadId))].filter((id) => visible.has(id)).slice(0, 60));
    const callById = new Map(callCards.map((c) => [c.id, c]));
    return {
      waiting: waiting.filter((w) => w.leadId && visible.has(w.leadId)),
      followups: followups.filter((f) => f.leadId && visible.has(f.leadId)),
      callLeads: callRaw
        .filter((c) => callById.has(c.leadId))
        .map((c) => {
          const card = callById.get(c.leadId)!;
          return {
            leadId: c.leadId,
            leadName: card.name,
            conversationId: card.conversationId ?? null,
            phone: card.phone ?? null,
            source: c.source,
            note: c.note,
            fromName: c.fromName ?? null,
            taskId: c.taskId ?? null,
          };
        }),
      noPlan: noPlan.filter((n) => visible.has(n.leadId)),
      templates: templates.filter((t) => visible.has(t.leadId)),
      products: products.filter((p) => visible.has(p.leadId)),
      quotes: quotes.filter((q) => visible.has(q.leadId)),
      cold: coldOpen.filter((c) => visible.has(c.leadId)),
    };
  }

  /**
   * Conversations (of `ids`) on an official (DoubleTick) number whose last customer message is
   * older than 24 h, with the approved template to use (auto-follow-up template first, then a
   * follow-up purpose, else null = no fit). Evolution numbers have no window and never appear.
   */
  private async closedTemplateWindows(orgId: string, ids: string[]) {
    const out = new Map<string, { templateId: string | null; templateName: string | null }>();
    const uniq = [...new Set(ids)].slice(0, 60);
    if (!uniq.length) return out;
    const idList = sql.join(uniq.map((id) => sql`${id}::uuid`), sql`, `);
    const rows = (await this.db.execute(sql`
      SELECT x.conversation_id, x.instance_id,
        (SELECT t.id FROM whatsapp_templates t
          WHERE t.organization_id = ${orgId} AND t.whatsapp_instance_id = x.instance_id AND t.status = 'APPROVED'
          ORDER BY t.auto_followup DESC, (COALESCE(t.purpose, '') ILIKE '%follow%') DESC, t.updated_at DESC LIMIT 1) AS template_id,
        (SELECT t.name FROM whatsapp_templates t
          WHERE t.organization_id = ${orgId} AND t.whatsapp_instance_id = x.instance_id AND t.status = 'APPROVED'
          ORDER BY t.auto_followup DESC, (COALESCE(t.purpose, '') ILIKE '%follow%') DESC, t.updated_at DESC LIMIT 1) AS template_name
      FROM (
        SELECT c.id AS conversation_id, wi.id AS instance_id,
          (SELECT max(m.created_at) FROM messages m
            WHERE m.conversation_id = c.id AND m.sender_type = 'customer' AND m.deleted_at IS NULL) AS last_customer_at
        FROM conversations c
        JOIN LATERAL (
          SELECT m.metadata->>'providerInstanceId' AS pid FROM messages m
          WHERE m.conversation_id = c.id AND m.deleted_at IS NULL AND m.metadata ? 'providerInstanceId'
          ORDER BY m.created_at DESC LIMIT 1
        ) lm ON true
        JOIN whatsapp_instances wi ON wi.organization_id = c.organization_id
          AND (wi.provider_instance_id = lm.pid OR wi.id::text = lm.pid)
          AND wi.provider IN ('doubletick', 'meta_cloud')
        WHERE c.organization_id = ${orgId} AND c.id IN (${idList})
      ) x
      WHERE x.last_customer_at IS NULL OR x.last_customer_at < now() - interval '24 hours'
    `)) as unknown as Array<Record<string, unknown>>;
    for (const r of rows) {
      out.set(String(r.conversation_id), {
        templateId: (r.template_id as string) ?? null,
        templateName: (r.template_name as string) ?? null,
      });
    }
    return out;
  }

  /**
   * Own open leads whose customer asked for photos / designs in the last 3 days, with products on
   * the lead and no product message sent since the ask.
   */
  private async photoAskLeads(orgId: string, userId: string) {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name, c.id AS conversation_id,
        (SELECT array_agg(p.id::text ORDER BY lp.created_at) FROM lead_products lp JOIN products p ON p.id = lp.product_id
          WHERE lp.lead_id = l.id AND p.deleted_at IS NULL) AS product_ids,
        (SELECT array_agg(p.name ORDER BY lp.created_at) FROM lead_products lp JOIN products p ON p.id = lp.product_id
          WHERE lp.lead_id = l.id AND p.deleted_at IS NULL) AS product_names
      FROM leads l
      JOIN conversations c ON c.id = COALESCE(l.conversation_id, (
        SELECT c2.id FROM conversations c2 WHERE c2.organization_id = l.organization_id AND c2.active_lead_id = l.id
          AND c2.deleted_at IS NULL ORDER BY c2.last_message_at DESC NULLS LAST LIMIT 1))
      JOIN LATERAL (
        SELECT m.created_at FROM messages m
        WHERE m.conversation_id = c.id AND m.sender_type = 'customer' AND m.deleted_at IS NULL
          AND m.created_at > now() - interval '3 days' AND lower(COALESCE(m.content, '')) ~ ${PHOTO_ASK}
        ORDER BY m.created_at DESC LIMIT 1
      ) ask ON true
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND COALESCE(l.is_open, true) AND c.deleted_at IS NULL AND c.blocked_at IS NULL
        AND COALESCE(c.ai_status, '') <> 'active' AND c.ai_auto_resume_at IS NULL
        AND EXISTS (SELECT 1 FROM lead_products lp WHERE lp.lead_id = l.id)
        AND NOT EXISTS (
          SELECT 1 FROM messages m2 WHERE m2.conversation_id = c.id AND m2.sender_type <> 'customer'
            AND m2.deleted_at IS NULL AND m2.created_at > ask.created_at
            AND (m2.metadata ? 'productId' OR m2.metadata->>'mediaType' IN ('image', 'video'))
        )
      ORDER BY ask.created_at DESC
      LIMIT 10
    `)) as unknown as Array<Record<string, unknown>>;
    return rows
      .map((r) => ({
        leadId: String(r.id),
        leadName: String(r.name || ''),
        conversationId: String(r.conversation_id),
        productIds: ((r.product_ids as string[] | null) || []).map(String),
        productNames: ((r.product_names as string[] | null) || []).map(String),
      }))
      .filter((r) => r.productIds.length);
  }

  /** Own open leads that asked for a rate in the last 3 days, with products on the lead and no proforma in 14 days. */
  private async rateAskLeads(orgId: string, userId: string) {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name, c.id AS conversation_id,
        (SELECT array_agg(lp.product_id::text ORDER BY lp.created_at) FROM lead_products lp WHERE lp.lead_id = l.id) AS product_ids
      FROM leads l
      JOIN conversations c ON c.id = COALESCE(l.conversation_id, (
        SELECT c2.id FROM conversations c2 WHERE c2.organization_id = l.organization_id AND c2.active_lead_id = l.id
          AND c2.deleted_at IS NULL ORDER BY c2.last_message_at DESC NULLS LAST LIMIT 1))
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND COALESCE(l.is_open, true) AND c.deleted_at IS NULL
        AND COALESCE(c.ai_status, '') <> 'active' AND c.ai_auto_resume_at IS NULL
        AND EXISTS (SELECT 1 FROM lead_products lp WHERE lp.lead_id = l.id)
        AND EXISTS (
          SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_type = 'customer' AND m.deleted_at IS NULL
            AND m.created_at > now() - interval '3 days' AND lower(COALESCE(m.content, '')) ~ ${RATE_ASK}
        )
        AND NOT EXISTS (
          SELECT 1 FROM proforma_invoices pi WHERE pi.organization_id = l.organization_id AND pi.lead_id = l.id
            AND pi.deleted_at IS NULL AND pi.created_at > now() - interval '14 days'
        )
      ORDER BY c.last_message_at DESC NULLS LAST
      LIMIT 10
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      leadId: String(r.id),
      leadName: String(r.name || ''),
      conversationId: (r.conversation_id as string) ?? null,
      productIds: ((r.product_ids as string[] | null) || []).map(String),
    }));
  }

  /** Own open leads with a chat that went quiet 7–45 days ago and nothing scheduled. */
  private async coldLeads(orgId: string, userId: string) {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name, c.id AS conversation_id, c.last_message_at
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id AND c.deleted_at IS NULL AND c.blocked_at IS NULL
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND COALESCE(l.is_open, true) AND (s.kind IS NULL OR s.kind NOT IN ('won', 'lost'))
        AND COALESCE(c.ai_status, '') <> 'active'
        AND c.last_message_at < now() - interval '7 days' AND c.last_message_at > now() - interval '45 days'
        AND NOT EXISTS (
          SELECT 1 FROM lead_followups f WHERE f.organization_id = l.organization_id AND f.lead_id = l.id
            AND f.status = 'scheduled' AND f.due_at >= now()
        )
      ORDER BY c.last_message_at DESC
      LIMIT 10
    `)) as unknown as Array<Record<string, unknown>>;
    const day = 24 * 3600_000;
    return rows.map((r) => ({
      leadId: String(r.id),
      leadName: String(r.name || ''),
      conversationId: String(r.conversation_id),
      days: Math.max(7, Math.floor((Date.now() - new Date(String(r.last_message_at)).getTime()) / day)),
    }));
  }

  /** Own open leads whose follow-up date passed (last 30 days) with no follow-up planned since. */
  private async noPlanLeads(orgId: string, userId: string) {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name, l.nfd_due_at FROM leads l
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND COALESCE(l.is_open, true)
        AND l.nfd_due_at IS NOT NULL AND l.nfd_due_at < now() AND l.nfd_due_at > now() - interval '30 days'
        AND NOT EXISTS (
          SELECT 1 FROM lead_followups f
          WHERE f.organization_id = l.organization_id AND f.lead_id = l.id
            AND f.status = 'scheduled' AND f.due_at >= now()
        )
      ORDER BY l.nfd_due_at DESC
      LIMIT 20
    `)) as unknown as Array<Record<string, unknown>>;
    const day = 24 * 3600_000;
    return rows.map((r) => ({
      leadId: String(r.id),
      leadName: String(r.name || ''),
      days: Math.max(1, Math.floor((Date.now() - new Date(String(r.nfd_due_at)).getTime()) / day)),
    }));
  }

  /** Same rule as the agent's lead cards: own scope, plus leads a boss instruction gave them. */
  private async visibleLeadIds(viewer: AutopilotViewer, ids: string[]): Promise<Set<string>> {
    const clean = [...new Set(ids.filter((x) => UUID.test(x || '')))];
    if (!clean.length) return new Set();
    const owners = await this.context.leadOwners(viewer.organizationId, clean);
    if (canDirect(viewer.role)) return new Set(owners.keys());
    const scope = await resolveTeamDataScope(this.db, viewer.organizationId, { userId: viewer.userId, role: viewer.role });
    const given = new Set(await this.directives.directiveLeadIds(viewer.organizationId, viewer.userId, viewer.role));
    return new Set(
      [...owners.entries()].filter(([id, owner]) => given.has(id) || canAccessAssignedUser(scope, owner)).map(([id]) => id),
    );
  }

  private when(iso: string, tz: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = zonedParts(d, tz);
    const hm = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    if (zonedDateKey(d, tz) === zonedDateKey(new Date(), tz)) return hm;
    return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')} ${hm}`;
  }

  private why(lang: AssistantLanguage, tz: string, c: AutopilotCandidate): string {
    const p = c.whyParams;
    switch (c.whyKey) {
      case 'reply':
        return tr(lang, 'assistant.autopilot.why.reply', { time: this.when(String(p.since), tz) });
      case 'followup':
        return p.subject
          ? tr(lang, 'assistant.autopilot.why.followupNote', { time: this.when(String(p.due), tz), note: String(p.subject) })
          : tr(lang, 'assistant.autopilot.why.followup', { time: this.when(String(p.due), tz) });
      case 'call_directive':
        return tr(lang, 'assistant.autopilot.why.callDirective', { name: String(p.name || ''), text: String(p.text || '') });
      case 'call_task':
        return tr(lang, 'assistant.autopilot.why.callTask', { task: String(p.task || '') });
      case 'reminder':
        return tr(lang, 'assistant.autopilot.why.reminder', { days: Number(p.days) || 1 });
      case 'template':
        return tr(lang, 'assistant.autopilot.why.template', { time: this.when(String(p.due), tz) });
      case 'products':
        return tr(lang, 'assistant.autopilot.why.products', { products: String(p.products || '') });
      case 'quote':
        return tr(lang, 'assistant.autopilot.why.quote');
      case 'reengage':
        return tr(lang, 'assistant.autopilot.why.reengage', { days: Number(p.days) || 7 });
    }
  }

  /** All drafts in one flash-lite JSON call; returns leadId → text. */
  private async draftAll(
    viewer: AutopilotViewer,
    items: AutopilotCandidate[],
    cards: Map<string, LeadCard>,
  ): Promise<Map<string, string>> {
    const org = viewer.organizationId;
    const convIds = [...new Set(items.map((i) => i.conversationId).filter((x): x is string => !!x && UUID.test(x)))];
    const idList = sql.join(convIds.map((id) => sql`${id}::uuid`), sql`, `);
    const leadIds = [...new Set(items.map((i) => i.leadId).filter((x) => UUID.test(x)))];
    const leadIdList = sql.join(leadIds.map((id) => sql`${id}::uuid`), sql`, `);
    const [rows, orgRow, member, summaryRows] = await Promise.all([
      this.db.execute(sql`
        SELECT conversation_id, sender_type, content, created_at, metadata, media_type FROM (
          SELECT m.conversation_id, m.sender_type, m.content, m.created_at, m.metadata, m.metadata->>'mediaType' AS media_type,
                 row_number() OVER (PARTITION BY m.conversation_id ORDER BY m.created_at DESC) AS rn
          FROM messages m
          WHERE m.organization_id = ${org} AND m.conversation_id IN (${idList})
            AND m.deleted_at IS NULL AND COALESCE(m.is_internal, false) = false AND m.sender_type <> 'system'
        ) x WHERE rn <= ${CHAT_ROWS}
        ORDER BY conversation_id, created_at ASC
      `) as unknown as Promise<Array<Record<string, unknown>>>,
      this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, org)).limit(1),
      this.context.member(org, viewer.userId),
      leadIds.length
        ? (this.db.execute(sql`
            SELECT id, ai_memory->>'summary' AS summary FROM leads
            WHERE organization_id = ${org} AND id IN (${leadIdList})
          `) as unknown as Promise<Array<{ id: string; summary: string | null }>>).catch(() => [])
        : Promise.resolve([] as Array<{ id: string; summary: string | null }>),
    ]);
    const summaries = new Map(summaryRows.map((r) => [String(r.id), r.summary]));
    const chats = new Map<string, DraftChatLine[]>();
    for (const r of rows) {
      const { from, text } = draftChatLine(r);
      const line: DraftChatLine = { from, text };
      const key = String(r.conversation_id);
      chats.set(key, [...(chats.get(key) || []), line]);
    }
    const keyToLead = new Map<string, string>();
    const inputs: AutopilotDraftInput[] = [];
    for (const it of items) {
      const chat = chats.get(it.conversationId || '') || [];
      // A reply needs something the customer wrote.
      if (it.kind === 'reply' && !chat.some((m) => m.from === 'customer')) continue;
      const card = cards.get(it.leadId);
      const customer = chat.filter((m) => m.from === 'customer').map((m) => m.text);
      const key = String(inputs.length + 1);
      keyToLead.set(key, it.leadId);
      inputs.push({
        key,
        kind: it.kind as 'reply' | 'followup_message' | 'reengage',
        leadName: card?.name || it.leadName || null,
        city: card?.city ?? null,
        stage: card?.stage ?? null,
        productInterest: card?.productInterest ?? null,
        followupSubject: it.followupSubject ?? null,
        summary: summaries.get(it.leadId)?.trim().slice(0, 300) || null,
        language: detectDraftLanguage(customer.length ? customer : chat.map((m) => m.text)),
        chat,
      });
    }
    if (!inputs.length) return new Map();
    const orgSettings = (orgRow[0]?.settings || {}) as Record<string, any>;
    const { system, user } = buildAutopilotPrompt({
      businessName: orgSettings.businessIdentity?.name || orgSettings.businessName || orgSettings.name || null,
      memberName: member?.name || null,
      items: inputs,
    });
    await this.budget?.assertAllowed(org, viewer.userId, 'staff_assistant_autopilot').catch((err) => {
      if (err instanceof AssistantBudgetExceededError) throw new HttpException(err.message, HttpStatus.TOO_MANY_REQUESTS);
      throw err;
    });
    const messages: AIMessage[] = [{ role: 'user', content: user, raw: true }];
    // The plan is one JSON object ({ drafts: [...] }); forceJson applies on the routed path only.
    const res = await this.aiCore.generateForService(org, 'staff_assistant_autopilot', messages, system, {
      forceJson: true,
      userId: viewer.userId,
    });
    const parsed = parseAutopilotDrafts(res.text);
    const out = new Map<string, string>();
    for (const [key, text] of parsed) {
      const leadId = keyToLead.get(key);
      if (leadId) out.set(leadId, text);
    }
    return out;
  }

  private async countTurn(viewer: AutopilotViewer, tz: string): Promise<boolean> {
    const key = `assistant:turns:${viewer.organizationId}:${viewer.userId}:${zonedDateKey(new Date(), tz)}`;
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 36 * 3600);
      return n <= DAILY_TURN_CAP;
    } catch {
      return true;
    }
  }

  /** "Approve N messages (M paid templates)" counts for a stored plan's ticked rows. */
  counts(plan: AutopilotPlan) {
    return approveCounts(plan.items);
  }

  // ---- run one item ----------------------------------------------------------------

  /** Live item statuses of the member's plan (done / failed), for cards saved in the thread. */
  async statuses(viewer: AutopilotViewer, planId: string): Promise<Record<string, 'done' | 'failed'>> {
    const plan = await this.load(planId);
    if (!plan || plan.orgId !== viewer.organizationId || plan.userId !== viewer.userId) return {};
    return Object.fromEntries(
      plan.items.filter((i) => i.status === 'done' || i.status === 'failed').map((i) => [i.id, i.status as 'done' | 'failed']),
    );
  }

  private async load(planId: string): Promise<StoredPlan | null> {
    if (!UUID.test(planId || '')) return null;
    const raw = await this.redis.get(planKey(planId)).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredPlan;
    } catch {
      return null;
    }
  }

  /**
   * Runs one approved item as the member: reply / follow-up message → send_message (and the
   * due follow-up is marked done); reminder → create_followup tomorrow 11:00 org time; call →
   * returns the lead for the call popup. Each item runs at most once; foreign plans are refused.
   */
  async runItem(
    viewer: AutopilotViewer,
    actor: McpActor,
    planId: string,
    itemId: string,
    text?: string,
  ): Promise<RunItemResult> {
    const plan = await this.load(planId);
    const check = checkRunItem(plan, viewer, String(itemId || ''), text);
    if (!check.ok) {
      if (check.status === 404) throw new NotFoundException(check.error);
      throw new BadRequestException(check.error);
    }
    const item = plan!.items.find((i) => i.id === check.item.id)!;
    const client = this.redis.getClient();
    const claimed = await client.set(doneKey(planId, item.id), '1', 'EX', plan!.ttl ?? PLAN_TTL, 'NX');
    if (claimed !== 'OK') return { ok: false, error: 'Already done' };

    let outcome: RunItemResult;
    try {
      outcome = await this.execute(viewer, actor, plan!, item, check.text);
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message.slice(0, 200) : 'Could not do this' };
    }
    if (!outcome.ok) await client.del(doneKey(planId, item.id)).catch(() => undefined);
    await this.markStatus(planId, item.id, outcome.ok ? 'done' : 'failed', check.text);
    return outcome;
  }

  private async execute(
    viewer: AutopilotViewer,
    actor: McpActor,
    plan: StoredPlan,
    item: AutopilotItem,
    text: string,
  ): Promise<RunItemResult> {
    const extra = plan.extra?.[item.id] || {};
    const fail = (res: { structuredContent?: unknown }) => {
      const e = (res.structuredContent as Record<string, unknown> | undefined)?.error;
      return { ok: false, error: typeof e === 'string' ? e.slice(0, 200) : 'Could not do this' };
    };
    // A plan can be hours old: a chat the bot answers now (active or soft-paused) gets nothing from here.
    if (['reply', 'followup_message', 'reengage', 'send_products'].includes(item.kind) && item.conversationId && (await this.botAnswering(viewer.organizationId, item.conversationId))) {
      return { ok: false, error: 'The bot is answering this chat' };
    }
    switch (item.kind) {
      case 'reply':
      case 'followup_message': {
        if (!item.conversationId) return { ok: false, error: 'This lead has no WhatsApp chat' };
        const res = await this.executor.call(actor, 'send_message', { conversationId: item.conversationId, content: text });
        if (res.isError) return fail(res);
        if (item.kind === 'followup_message' && extra.followupId) {
          await this.executor.call(actor, 'complete_followup', { followupId: extra.followupId }).catch(() => undefined);
        }
        return { ok: true, result: { sent: true, conversationId: item.conversationId } };
      }
      case 'reminder': {
        const tz = await loadOrgTimezone(this.db, viewer.organizationId);
        const due = parseNaiveInZone(`${addDaysToKey(zonedDateKey(new Date(), tz), 1)}T11:00`, tz);
        const res = await this.executor.call(actor, 'create_followup', {
          leadId: item.leadId,
          dueAt: (due ?? new Date(Date.now() + 24 * 3600_000)).toISOString(),
          subject: `Follow up with ${item.leadName || 'the customer'}`,
        });
        if (res.isError) return fail(res);
        return { ok: true, result: { followupAt: due?.toISOString() ?? null } };
      }
      case 'reengage': {
        if (!item.conversationId) return { ok: false, error: 'This lead has no WhatsApp chat' };
        const res = await this.executor.call(actor, 'send_message', { conversationId: item.conversationId, content: text });
        if (res.isError) return fail(res);
        return { ok: true, result: { sent: true, conversationId: item.conversationId } };
      }
      case 'template': {
        // The member's own tap on this (paid) row is the confirm.
        const templateId = extra.templateId || item.templateId;
        if (!item.conversationId || !templateId) return { ok: false, error: 'No approved template fits this chat' };
        const res = await this.executor.call(actor, 'send_whatsapp_template', { templateId, conversationId: item.conversationId });
        if (res.isError) return fail(res);
        if (extra.followupId) {
          await this.executor.call(actor, 'complete_followup', { followupId: extra.followupId }).catch(() => undefined);
        }
        return { ok: true, result: { sent: true, template: true, conversationId: item.conversationId } };
      }
      case 'send_products': {
        if (!item.conversationId) return { ok: false, error: 'This lead has no WhatsApp chat' };
        const ids = (extra.productIds?.length ? extra.productIds : item.productIds || []).slice(0, 3);
        if (!ids.length) return { ok: false, error: 'No products on this lead' };
        let sent = 0;
        for (const productId of ids) {
          // Photos and name only: a price line never leaves through Autopilot.
          const res = await this.executor.call(actor, 'send_product_message', {
            conversationId: item.conversationId,
            productId,
            includeDetails: false,
            maxImages: 3,
          });
          if (res.isError) return sent ? { ok: true, result: { sent, partial: true } } : fail(res);
          sent += 1;
        }
        return { ok: true, result: { sent, conversationId: item.conversationId } };
      }
      case 'quote': {
        // Money stays behind Confirm: the row opens the quote draft (preview → confirm), it never sends.
        const [card] = await this.context.leadCards(viewer.organizationId, [item.leadId]);
        if (!card) return { ok: false, error: 'Lead not found' };
        return { ok: true, result: { lead: card, open: 'quote_draft', productIds: extra.productIds?.length ? extra.productIds : item.productIds || [] } };
      }
      case 'call': {
        const [card] = await this.context.leadCards(viewer.organizationId, [item.leadId]);
        if (!card) return { ok: false, error: 'Lead not found' };
        return { ok: true, result: { lead: card } };
      }
      default:
        return { ok: false, error: 'This kind of work is not available yet' };
    }
  }

  private async botAnswering(orgId: string, conversationId: string): Promise<boolean> {
    try {
      const rows = (await this.db.execute(
        sql`SELECT ai_status, ai_auto_resume_at FROM conversations WHERE organization_id = ${orgId} AND id::text = ${conversationId} LIMIT 1`,
      )) as unknown as Array<{ ai_status: string | null; ai_auto_resume_at: unknown }>;
      const r = rows[0];
      return !!r && (r.ai_status === 'active' || !!r.ai_auto_resume_at);
    } catch {
      return false;
    }
  }

  private async markStatus(planId: string, itemId: string, status: 'done' | 'failed', text: string) {
    const plan = await this.load(planId);
    if (!plan) return;
    plan.items = plan.items.map((i) =>
      i.id === itemId ? { ...i, status, ...(i.preview !== undefined && text ? { preview: text } : {}) } : i,
    );
    await this.redis.set(planKey(planId), JSON.stringify(plan), plan.ttl ?? PLAN_TTL).catch(() => undefined);
  }
}
