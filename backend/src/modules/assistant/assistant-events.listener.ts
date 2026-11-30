import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { assistantMessages } from '../../core/database/schema/assistant.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { tr } from '../task-engine/i18n/translate.js';
import { AssistantContextService } from './assistant-context.service.js';
import {
  ASSISTANT_CALL_TRANSCRIBED_EVENT,
  ASSISTANT_CUSTOMER_WROTE_EVENT,
  ASSISTANT_HANDOFF_REMIND_EVENT,
  ASSISTANT_LEAD_HANDOFF_EVENT,
  ASSISTANT_QUOTE_SENT_EVENT,
  TASK_BRIEF_READY_EVENT,
  type AssistantCallTranscribedEvent,
  type AssistantCustomerWroteEvent,
  type AssistantHandoffRemindEvent,
  type AssistantLeadHandoffEvent,
  type AssistantQuoteSentEvent,
  type TaskBriefReadyEvent,
} from './assistant-events.js';
import { AssistantOpenService } from './assistant-open.service.js';
import { AssistantSuggestionsService } from './assistant-suggestions.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import { withKindMeta } from './assistant-watch.util.js';
import type { AssistantBlock, AssistantLanguage, LeadCard, SourceChip, WatchItem } from './assistant.types.js';

/** A second handoff of the same chat to the same member within this window is the same handoff. */
export const HANDOFF_DEDUPE_SEC = 6 * 3600;
/** Coach precomputes per member per day (the cap is on precompute, never on the ghost pill). */
export const COACH_PRECOMPUTE_CAP = 10;
/** Emitted when a coach precompute is wanted; the coach service (WS-D) listens. */
export const ASSISTANT_COACH_PRECOMPUTE_EVENT = 'assistant.coach.precompute';

export const handoffKey = (conversationId: string) => `handoff:${conversationId}`;
export const customerWroteKey = (conversationId: string) => `customer_wrote:${conversationId}`;
const dedupeKey = (conversationId: string, userId: string) => `assistant:handoff:${conversationId}:${userId}`;
const coachKey = (org: string, user: string, day: string) => `assistant:coachpre:${org}:${user}:${day}`;

/**
 * Signals that make a coach precompute worth it (price ask, objection, competitor, buying signal).
 * Minimal Unicode-aware lexicon; WS-B's `assistant-signals.util.ts` replaces it at integration.
 */
export function hasCoachSignal(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.toLowerCase();
  const re =
    /(?<![\p{L}\p{M}\p{N}])(rate|price|kitna|kitne|kya rate|bhav|daam|dam|cost|quote|quotation|discount|mehnga|mehenga|expensive|costly|sasta|cheaper|kam karo|kam kar|final|budget|compet|dusri|doosri|other (shop|dealer|supplier)|book|order|confirm|final kar|le lenge|lelenge|chahiye|कीमत|दाम|भाव|रेट|महंगा|सस्ता|छूट|ऑर्डर|बुक|फ़ाइनल|फाइनल)(?![\p{L}\p{M}\p{N}])/u;
  return re.test(t);
}

type LeadRow = {
  id: string;
  name: string | null;
  phone: string | null;
  conversationId: string | null;
  stage: string | null;
  stageColor: string | null;
  assignedUserId: string | null;
  aiStatus: string | null;
  aiAutoResumeAt: Date | null;
  lastCustomerText: string | null;
  lastCustomerAt: Date | null;
  lastCustomerMessageId: string | null;
  pushName: string | null;
};

/**
 * Proactive triggers (spec §3.9, rule 12 "one owner per event"): turns domain events into
 * silent WatchItems + thread cards for members with the AI Agent on. No LLM here — ever.
 */
@Injectable()
export class AssistantEventsListener {
  private readonly logger = new Logger(AssistantEventsListener.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeGateway,
    private readonly watch: AssistantWatchService,
    private readonly context: AssistantContextService,
    private readonly open: AssistantOpenService,
    @Optional() private readonly suggestions?: AssistantSuggestionsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  /* ---------------- handoff ---------------- */

  @OnEvent(ASSISTANT_LEAD_HANDOFF_EVENT, { async: true })
  async onHandoff(e: AssistantLeadHandoffEvent): Promise<void> {
    try {
      await this.handleHandoff(e);
    } catch (err) {
      this.logger.warn(`handoff listener failed for ${e.conversationId}: ${String(err)}`);
    }
  }

  /** Returns what was done (for specs). */
  async handleHandoff(e: AssistantLeadHandoffEvent): Promise<'no_assignee' | 'agent_off' | 'duplicate' | 'stored'> {
    if (!e.assignedUserId) return 'no_assignee';
    const member = await this.context.member(e.organizationId, e.assignedUserId);
    if (!member || !member.aiAgent || member.blocked) return 'agent_off';
    const fresh = await this.redis.setIfNotExists(dedupeKey(e.conversationId, e.assignedUserId), '1', HANDOFF_DEDUPE_SEC).catch(() => true);
    if (!fresh) return 'duplicate';

    const lang = await this.context.languageOf(e.organizationId, e.assignedUserId);
    const lead = await this.leadRow(e.organizationId, e.leadId, e.conversationId);
    const card = this.leadCard(lead, e.leadId, e.conversationId, lang, e.reason);
    const brief = await this.briefFor(e.taskId);
    const block = this.handoffBlock(card, e, lead, brief, lang);
    const message = await this.appendThreadMessage(e.organizationId, e.assignedUserId, tr(lang, 'assistant.handoffLine', { name: card.displayName, reason: this.clip(e.reason, 80) }), [block]);

    const item: WatchItem = {
      key: handoffKey(e.conversationId),
      kind: 'handoff',
      urgency: 'important',
      title: tr(lang, 'assistant.handoffTitle', { name: card.displayName }),
      detail: block.customerSaid || this.clip(e.reason, 140),
      leadName: card.displayName,
      leadId: e.leadId,
      conversationId: e.conversationId,
      taskId: e.taskId,
      since: new Date().toISOString(),
    };
    // Silent: the escalation WhatsApp / action card is the push; the ladder interjects after hotReplyMinutes.
    await this.watch.upsertItem(e.organizationId, e.assignedUserId, { ...item, ...({ messageId: message?.id } as Record<string, unknown>) } as WatchItem, { silent: false });
    if (this.suggestions) {
      await this.suggestions.shown({
        organizationId: e.organizationId,
        userId: e.assignedUserId,
        kind: 'handoff',
        key: item.key,
        leadId: e.leadId,
        conversationId: e.conversationId,
        surface: 'push',
        urgency: 'important',
        meta: { source: e.source, briefState: block.briefState },
      });
    }
    // Strip refresh only — no toast, no chime (`interject:false`).
    this.realtime.emitToUser(e.organizationId, e.assignedUserId, 'assistant:nudge', {
      items: [withKindMeta(item, lang)],
      top: withKindMeta(item, lang),
      interject: false,
    });
    if (message) this.realtime.emitToUser(e.organizationId, e.assignedUserId, 'assistant:message', { message });
    return 'stored';
  }

  /** Owner renotify: reminder on the existing WatchItem, no second handoff event. */
  @OnEvent(ASSISTANT_HANDOFF_REMIND_EVENT, { async: true })
  async onHandoffRemind(e: AssistantHandoffRemindEvent): Promise<void> {
    try {
      await this.watch.remind(e.organizationId, e.assignedUserId, handoffKey(e.conversationId));
    } catch (err) {
      this.logger.warn(`handoff remind failed for ${e.conversationId}: ${String(err)}`);
    }
  }

  /* ---------------- brief ready ---------------- */

  @OnEvent(TASK_BRIEF_READY_EVENT, { async: true })
  async onBriefReady(e: TaskBriefReadyEvent): Promise<void> {
    try {
      await this.handleBriefReady(e);
    } catch (err) {
      this.logger.warn(`brief-ready listener failed for ${e.taskId}: ${String(err)}`);
    }
  }

  async handleBriefReady(e: TaskBriefReadyEvent): Promise<'no_chat' | 'no_item' | 'upgraded'> {
    if (!e.conversationId) return 'no_chat';
    const rows = (await this.db.execute(sql`
      SELECT assigned_to_id, metadata->'agentBrief' AS brief FROM tasks WHERE id = ${e.taskId} AND organization_id = ${e.organizationId} LIMIT 1
    `)) as unknown as Array<{ assigned_to_id: string | null; brief: unknown }>;
    const assignee = rows[0]?.assigned_to_id;
    const brief = this.asBrief(rows[0]?.brief);
    if (!assignee || !brief) return 'no_item';
    const stored = await this.watch.storedItem(e.organizationId, assignee, handoffKey(e.conversationId));
    if (!stored) return 'no_item';
    const lang = await this.context.languageOf(e.organizationId, assignee);
    const updated = await this.watch.upsertItem(e.organizationId, assignee, { ...stored, detail: brief.customerSaid || stored.detail, taskId: e.taskId });
    const messageId = (stored as unknown as { messageId?: string }).messageId;
    if (messageId) {
      const [row] = await this.db.select().from(assistantMessages).where(and(eq(assistantMessages.id, messageId), eq(assistantMessages.organizationId, e.organizationId))).limit(1);
      if (row) {
        const blocks = (row.blocks as AssistantBlock[]).map((b) =>
          b.type === 'handoff'
            ? { ...b, customerSaid: brief.customerSaid, agentShould: brief.agentShould, suggestedReply: brief.suggestedReply ?? null, taskId: e.taskId, briefState: 'brief' as const }
            : b,
        );
        await this.db.update(assistantMessages).set({ blocks }).where(eq(assistantMessages.id, messageId));
        this.realtime.emitToUser(e.organizationId, assignee, 'assistant:message', {
          message: { id: row.id, role: row.role, text: row.text, blocks, createdAt: row.createdAt.toISOString() },
          upsert: true,
        });
      }
    }
    this.realtime.emitToUser(e.organizationId, assignee, 'assistant:nudge', { items: [withKindMeta(updated, lang)], top: withKindMeta(updated, lang), interject: false });
    return 'upgraded';
  }

  /* ---------------- customer wrote (paused chat) ---------------- */

  @OnEvent(ASSISTANT_CUSTOMER_WROTE_EVENT, { async: true })
  async onCustomerWrote(e: AssistantCustomerWroteEvent): Promise<void> {
    try {
      await this.handleCustomerWrote(e);
    } catch (err) {
      this.logger.warn(`customer_wrote listener failed for ${e.conversationId}: ${String(err)}`);
    }
  }

  async handleCustomerWrote(e: AssistantCustomerWroteEvent): Promise<'no_assignee' | 'agent_off' | 'bot_owns' | 'stored'> {
    if (!e.assignedUserId) return 'no_assignee';
    const member = await this.context.member(e.organizationId, e.assignedUserId);
    if (!member || !member.aiAgent || member.blocked) return 'agent_off';
    const lead = await this.leadRow(e.organizationId, e.leadId, e.conversationId);
    // Only a human-owned chat: the bot answers active and soft-paused chats itself.
    if (lead && (lead.aiStatus === 'active' || lead.aiAutoResumeAt)) return 'bot_owns';
    const lang = await this.context.languageOf(e.organizationId, e.assignedUserId);
    const card = this.leadCard(lead, e.leadId, e.conversationId, lang, null);
    const text = (e.text || '').trim();
    const title =
      e.kind === 'text' || text
        ? tr(lang, 'assistant.customerWroteTitle', { name: card.displayName })
        : tr(lang, 'assistant.customerWroteMedia', { name: card.displayName, kind: tr(lang, `assistant.media.${e.kind === 'other' || !e.kind ? 'other' : e.kind}` as never) });
    const item: WatchItem = {
      key: customerWroteKey(e.conversationId),
      kind: 'customer_wrote',
      urgency: 'important',
      title,
      // The customer's own words: shown as data, never acted on.
      detail: text ? this.clip(text, 160) : null,
      leadName: card.displayName,
      leadId: e.leadId,
      conversationId: e.conversationId,
      since: new Date().toISOString(),
    };
    // A handoff item for the same chat already carries the "customer waiting" meaning: refresh it instead.
    const handoff = await this.watch.storedItem(e.organizationId, e.assignedUserId, handoffKey(e.conversationId));
    if (handoff) {
      await this.watch.upsertItem(e.organizationId, e.assignedUserId, { ...handoff, detail: item.detail ?? handoff.detail });
    } else {
      await this.watch.upsertItem(e.organizationId, e.assignedUserId, item);
    }
    const shown = withKindMeta(handoff ? { ...handoff, detail: item.detail ?? handoff.detail } : item, lang);
    // One owner (rule 12): this toast replaces the inline path's. Budget: rendered interjection counts.
    const day = await this.watch.orgDay(e.organizationId);
    const settings = await this.watch.getSettings(e.organizationId);
    const left = await this.watch.budgetLeft(e.organizationId, e.assignedUserId, settings, day);
    const interject = left > 0 && !(await this.watch.isKindQuiet(e.organizationId, e.assignedUserId, 'customer_wrote'));
    if (interject) await this.watch.spend(e.organizationId, e.assignedUserId, day, 1);
    if (this.suggestions) {
      const suggestionId = await this.suggestions.shown({
        organizationId: e.organizationId,
        userId: e.assignedUserId,
        kind: 'customer_wrote',
        key: item.key,
        leadId: e.leadId,
        conversationId: e.conversationId,
        surface: interject ? 'push' : 'agent',
        urgency: 'important',
      });
      shown.suggestionId = suggestionId;
    }
    this.realtime.emitToUser(e.organizationId, e.assignedUserId, 'assistant:nudge', { items: [shown], top: shown, interject });

    // Coach precompute (org `coachPrecompute`): 'off' never; 'signals_while_open' on a price / objection /
    // buying signal; 'every_open_chat' on any message — always only while the chat is open, ≤10/day (rule 2).
    const mode = (settings as { coachPrecompute?: string }).coachPrecompute ?? 'signals_while_open';
    if (
      mode !== 'off' &&
      (mode === 'every_open_chat' || hasCoachSignal(text)) &&
      (await this.open.isOpen(e.organizationId, e.assignedUserId, e.conversationId)) &&
      (await this.watch.scheduleOn(e.organizationId, e.assignedUserId, 'coachPrecompute'))
    ) {
      const n = await this.redis
        .getClient()
        .incr(coachKey(e.organizationId, e.assignedUserId, day))
        .catch(() => Number.MAX_SAFE_INTEGER);
      if (n === 1) await this.redis.getClient().expire(coachKey(e.organizationId, e.assignedUserId, day), 36 * 3600).catch(() => undefined);
      if (n <= COACH_PRECOMPUTE_CAP) {
        this.realtime.emitToUser(e.organizationId, e.assignedUserId, ASSISTANT_COACH_PRECOMPUTE_EVENT, {
          leadId: e.leadId,
          conversationId: e.conversationId,
          messageId: e.messageId,
        });
        // In-process too: AssistantCoachService.onPrecompute fills the coach cache before the tap.
        this.events?.emit(ASSISTANT_COACH_PRECOMPUTE_EVENT, {
          organizationId: e.organizationId,
          userId: e.assignedUserId,
          leadId: e.leadId,
          conversationId: e.conversationId,
          messageId: e.messageId,
        });
      }
    }
    return 'stored';
  }

  /* ---------------- quote sent / call transcribed (v1 hooks) ---------------- */

  @OnEvent(ASSISTANT_QUOTE_SENT_EVENT, { async: true })
  async onQuoteSent(e: AssistantQuoteSentEvent): Promise<void> {
    try {
      const userId = e.sentByUserId || (e.leadId ? (await this.leadRow(e.organizationId, e.leadId, e.conversationId))?.assignedUserId : null);
      if (!userId) return;
      const member = await this.context.member(e.organizationId, userId);
      if (!member?.aiAgent || member.blocked) return;
      const lang = await this.context.languageOf(e.organizationId, userId);
      const lead = e.leadId ? await this.leadRow(e.organizationId, e.leadId, e.conversationId) : null;
      const card = this.leadCard(lead, e.leadId || '', e.conversationId, lang, null);
      const number = ((await this.db.execute(sql`SELECT number FROM proforma_invoices WHERE id = ${e.proformaId} LIMIT 1`)) as unknown as Array<{ number: string | null }>)[0]?.number || '';
      await this.watch.upsertItem(
        e.organizationId,
        userId,
        {
          key: `quote_waiting:${e.proformaId}`,
          kind: 'quote_waiting',
          urgency: 'info',
          title: tr(lang, 'assistant.quoteWaitingTitle', { name: card.displayName, number }),
          detail: e.total ? `${e.currency || ''} ${e.total}`.trim() : null,
          leadName: card.displayName,
          leadId: e.leadId,
          conversationId: e.conversationId,
          since: new Date().toISOString(),
        },
        { silent: true },
      );
    } catch (err) {
      this.logger.warn(`quote_sent listener failed for ${e.proformaId}: ${String(err)}`);
    }
  }

  @OnEvent(ASSISTANT_CALL_TRANSCRIBED_EVENT, { async: true })
  async onCallTranscribed(e: AssistantCallTranscribedEvent): Promise<void> {
    try {
      if (!e.userId) return;
      const member = await this.context.member(e.organizationId, e.userId);
      if (!member?.aiAgent || member.blocked) return;
      // The call-summary job (WS-D) owns the summary; clients refetch pending summaries on this.
      this.realtime.emitToUser(e.organizationId, e.userId, 'assistant:call_transcribed', {
        recordingId: e.recordingId,
        leadId: e.leadId,
        conversationId: e.conversationId,
        noteId: e.noteId ?? null,
      });
    } catch (err) {
      this.logger.warn(`call_transcribed listener failed for ${e.recordingId}: ${String(err)}`);
    }
  }

  /* ---------------- helpers ---------------- */

  private clip(text: string | null | undefined, max: number): string {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
  }

  private asBrief(raw: unknown): { customerSaid: string; agentShould: string; suggestedReply: string | null } | null {
    if (!raw || typeof raw !== 'object') return null;
    const b = raw as Record<string, unknown>;
    const customerSaid = String(b.customerSaid || '').trim();
    const agentShould = String(b.agentShould || '').trim();
    if (!customerSaid || !agentShould) return null;
    return { customerSaid, agentShould, suggestedReply: b.suggestedReply ? String(b.suggestedReply) : null };
  }

  private async briefFor(taskId: string | null) {
    if (!taskId) return null;
    const rows = (await this.db
      .execute(sql`SELECT metadata->'agentBrief' AS brief FROM tasks WHERE id = ${taskId} LIMIT 1`)
      .catch(() => [])) as unknown as Array<{ brief: unknown }>;
    return this.asBrief(rows[0]?.brief);
  }

  private async leadRow(orgId: string, leadId: string | null, conversationId: string | null): Promise<LeadRow | null> {
    if (!leadId && !conversationId) return null;
    const rows = (await this.db
      .execute(sql`
      SELECT l.id, l.name, l.phone, l.conversation_id, l.assigned_user_id, s.name AS stage, s.color AS stage_color,
             c.ai_status, c.ai_auto_resume_at, c.customer_phone AS push_name,
             m.id AS last_customer_message_id, m.content AS last_customer_text, m.created_at AS last_customer_at
      FROM leads l
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN conversations c ON c.id = COALESCE(${conversationId}::uuid, l.conversation_id)
      LEFT JOIN LATERAL (
        SELECT id, content, created_at FROM messages
        WHERE conversation_id = c.id AND sender_type = 'customer' AND deleted_at IS NULL AND COALESCE(is_internal, false) = false
        ORDER BY created_at DESC LIMIT 1
      ) m ON true
      WHERE l.organization_id = ${orgId} AND ${leadId ? sql`l.id = ${leadId}` : sql`l.conversation_id = ${conversationId}`}
      LIMIT 1
    `)
      .catch(() => [])) as unknown as Array<Record<string, unknown>>;
    const r = rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      name: (r.name as string) ?? null,
      phone: (r.phone as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
      stage: (r.stage as string) ?? null,
      stageColor: (r.stage_color as string) ?? null,
      assignedUserId: (r.assigned_user_id as string) ?? null,
      aiStatus: (r.ai_status as string) ?? null,
      aiAutoResumeAt: r.ai_auto_resume_at ? new Date(String(r.ai_auto_resume_at)) : null,
      lastCustomerText: (r.last_customer_text as string) ?? null,
      lastCustomerAt: r.last_customer_at ? new Date(String(r.last_customer_at)) : null,
      lastCustomerMessageId: (r.last_customer_message_id as string) ?? null,
      pushName: (r.push_name as string) ?? null,
    };
  }

  /** `displayName`: name → WhatsApp push name → phone → "New lead" (never empty). */
  private leadCard(lead: LeadRow | null, leadId: string, conversationId: string | null, lang: AssistantLanguage, reason: string | null): LeadCard {
    const name = (lead?.name || '').trim();
    const displayName = name || (lead?.pushName || '').trim() || (lead?.phone || '').trim() || tr(lang, 'assistant.lead.newLead');
    return {
      id: lead?.id || leadId,
      name,
      displayName,
      phone: lead?.phone ?? null,
      conversationId: lead?.conversationId ?? conversationId,
      stage: lead?.stage ?? null,
      stageColor: lead?.stageColor ?? null,
      lastMessage: lead?.lastCustomerText ? this.clip(lead.lastCustomerText, 160) : null,
      lastMessageAt: lead?.lastCustomerAt?.toISOString() ?? null,
      reason,
      aiStatus: (lead?.aiStatus as LeadCard['aiStatus']) ?? null,
      aiAutoResumeAt: lead?.aiAutoResumeAt?.toISOString() ?? null,
      handoffReason: reason,
    };
  }

  private handoffBlock(
    card: LeadCard,
    e: AssistantLeadHandoffEvent,
    lead: LeadRow | null,
    brief: { customerSaid: string; agentShould: string; suggestedReply: string | null } | null,
    lang: AssistantLanguage,
  ): Extract<AssistantBlock, { type: 'handoff' }> {
    const sources: SourceChip[] = [];
    if (lead?.lastCustomerMessageId) {
      sources.push({ type: 'message', id: lead.lastCustomerMessageId, at: lead.lastCustomerAt?.toISOString(), excerpt: this.clip(lead.lastCustomerText, 140), state: 'excerpt' });
    }
    if (e.taskId) sources.push({ type: 'task', id: e.taskId, state: 'link' });
    sources.push({ type: 'rule', excerpt: this.clip(e.reason, 120), state: 'excerpt' });
    const lastText = this.clip(lead?.lastCustomerText, 240);
    return {
      type: 'handoff',
      lead: card,
      reason: e.reason,
      category: e.category,
      customerSaid: brief?.customerSaid || lastText || tr(lang, 'assistant.handoff.noMessage'),
      agentShould: brief?.agentShould || tr(lang, 'assistant.handoff.agentShould'),
      suggestedReply: brief?.suggestedReply ?? null,
      taskId: e.taskId,
      briefState: brief ? 'brief' : 'rule',
      sources,
    };
  }

  private async appendThreadMessage(orgId: string, userId: string, text: string, blocks: AssistantBlock[]) {
    try {
      const [row] = await this.db
        .insert(assistantMessages)
        .values({ organizationId: orgId, userId, role: 'assistant', text: text.slice(0, 8000), blocks, llm: null })
        .returning();
      return row ? { id: row.id, role: 'assistant' as const, text: row.text, blocks, createdAt: row.createdAt.toISOString() } : null;
    } catch (err) {
      this.logger.warn(`handoff thread message failed: ${String(err)}`);
      return null;
    }
  }
}
