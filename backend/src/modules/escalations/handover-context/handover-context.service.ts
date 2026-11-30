import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { tr } from '../../task-engine/i18n/translate.js';
import type { AssistantLeadHandoffEvent } from '../../assistant/assistant-events.js';
import { FollowupsV3SettingsService } from '../../followups/context-v3/followups-v3-settings.service.js';
import {
  LeadKnowledgeService,
  type LeadKnowledge,
} from '../../followups/context-v3/lead-knowledge.service.js';
import {
  buildHandoverContext,
  handoverNoteText,
} from '../../followups/context-v3/handover-context.util.js';
import {
  featureOn,
  HOT_ALERT_DEDUPE_HOURS,
  type HandoverContext,
  type HotSignal,
} from '../../followups/context-v3/contracts.js';
import { recordOnce } from '../../followups/context-v3/followups-v3-db.util.js';
import {
  firstName,
  isMediaPlaceholder,
} from '../../followups/context-v3/followup-context.util.js';

/** The holding line waits this long, so the old path's own holding message (if any) goes first and wins. */
export const HOLDING_LINE_DELAY_MS = 20_000;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * P14 hand-over that carries context (docs/ai/top-seller-agent-deep-dive-2026-11.md §4.8). When the AI hands
 * a chat to a person, for any reason: the three-line summary + deal memory goes into an internal note in the
 * inbox, into the escalation task and into the person's notification; the customer gets one honest holding
 * line in their language, only when no holding message went out in the last 24 hours and the window is open.
 * Off unless organizations.settings.followupsV3 has it on. Never resumes the AI: takeover rules stay as they are.
 */
@Injectable()
export class HandoverContextService {
  private readonly logger = new Logger(HandoverContextService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: FollowupsV3SettingsService,
    private readonly knowledge: LeadKnowledgeService,
    private readonly moduleRef: ModuleRef,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private async staffLanguage(organizationId: string, userId: string) {
    try {
      const { TaskEngineLanguageService } =
        await import('../../task-engine/task-engine-language.service.js');
      const svc = this.moduleRef.get(TaskEngineLanguageService, {
        strict: false,
      });
      return (await svc.forUser(organizationId, userId)) as any;
    } catch {
      return 'english' as const;
    }
  }

  contextFrom(k: LeadKnowledge, reason: string | null): HandoverContext {
    return buildHandoverContext({
      facts: k.facts,
      known: k.known,
      deal: {
        items: k.deal?.items || [],
        summary: k.deal?.summary || '',
      },
      lastCustomerMessages: k.chat
        .filter((m) => m.role === 'customer' && !isMediaPlaceholder(m.text))
        .slice(-2)
        .map((m) => m.text),
      reason,
      customerName: k.customerName,
      language: k.language,
    });
  }

  /** Summary for one lead (web panel, MCP, mobile). */
  async summaryFor(
    organizationId: string,
    leadId: string,
  ): Promise<HandoverContext | null> {
    const k = await this.knowledge.load(organizationId, leadId);
    return k ? this.contextFrom(k, null) : null;
  }

  /** Returns what was done (for specs and the log). */
  async onHandoff(
    e: AssistantLeadHandoffEvent,
  ): Promise<'off' | 'not_ai' | 'no_lead' | 'duplicate' | 'done'> {
    if (!e?.organizationId || !e.leadId) return 'no_lead';
    const s = await this.settings.get(e.organizationId);
    if (!featureOn(s, 'handoverContext') && !featureOn(s, 'holdingLine'))
      return 'off';
    // Only hand-overs the AI (or routing) made; a person moving a chat to a colleague is a takeover.
    if (e.source !== 'bot' && e.source !== 'routing') return 'not_ai';
    const fresh = await recordOnce(this.database.db, {
      organizationId: e.organizationId,
      kind: 'handover',
      dedupeKey: `handover:${e.conversationId}:${e.taskId || Math.floor(Date.now() / 600_000)}`,
      leadId: e.leadId,
      conversationId: e.conversationId,
      payload: {
        source: e.source,
        category: e.category,
        assignedUserId: e.assignedUserId,
      },
    });
    if (!fresh) return 'duplicate';
    const k = await this.knowledge.load(
      e.organizationId,
      e.leadId,
      e.conversationId,
    );
    if (!k) return 'no_lead';
    const ctx = this.contextFrom(k, e.reason);

    if (featureOn(s, 'handoverContext')) {
      const note = handoverNoteText(ctx);
      await this.inbox
        .addNote(
          e.organizationId,
          'system',
          e.conversationId,
          note,
          undefined,
          { skipAiBridge: true },
        )
        .catch((err: any) =>
          this.logger.warn(`hand-over note not saved: ${err?.message || err}`),
        );
      if (e.taskId)
        await this.attachToTask(e.organizationId, e.taskId, ctx, note);
      if (e.assignedUserId)
        await this.notify(
          e.organizationId,
          e.assignedUserId,
          e,
          k,
          ctx,
          'handover',
        );
    }
    if (featureOn(s, 'holdingLine')) {
      const t = setTimeout(
        () =>
          void this.sendHoldingLine(
            e.organizationId,
            e.conversationId,
            k,
          ).catch(() => undefined),
        HOLDING_LINE_DELAY_MS,
      );
      (t as any).unref?.();
    }
    return 'done';
  }

  private async attachToTask(
    organizationId: string,
    taskId: string,
    ctx: HandoverContext,
    note: string,
  ) {
    try {
      const [row] = await this.database.db
        .select({ description: tasks.description, metadata: tasks.metadata })
        .from(tasks)
        .where(
          and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)),
        )
        .limit(1);
      if (!row) return;
      const desc = row.description || '';
      const nextDesc = desc.includes('Hand-over summary (AI)')
        ? desc
        : `${note}\n\n${desc}`.slice(0, 2000);
      await this.database.db
        .update(tasks)
        .set({
          description: nextDesc,
          metadata: {
            ...(row.metadata || {}),
            handoverSummary: { lines: ctx.lines, deal: ctx.deal },
          },
          updatedAt: new Date(),
        })
        .where(
          and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)),
        );
    } catch (err) {
      this.logger.warn(
        `hand-over summary not added to task ${taskId}: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  async notify(
    organizationId: string,
    userId: string,
    e: { conversationId: string; leadId: string; taskId?: string | null },
    k: LeadKnowledge,
    ctx: HandoverContext,
    kind: 'handover' | 'hot',
    signals: HotSignal[] = [],
  ) {
    if (!this.notifications) return;
    const lang = await this.staffLanguage(organizationId, userId);
    const name = k.customerName || 'Customer';
    const title =
      kind === 'handover'
        ? tr(lang, 'followupsV3.handover.title', { name })
        : `${tr(lang, 'followupsV3.hot.title', { name })}: ${signals.map((x) => tr(lang, `followupsV3.hot.${x}` as any)).join(', ')}`;
    await this.notifications
      .createNotification(
        organizationId,
        userId,
        title.slice(0, 250),
        ctx.lines.join('\n'),
        'lead_assigned',
        {
          leadId: e.leadId,
          conversationId: e.conversationId,
          taskId: e.taskId ?? null,
          handoverSummary: { lines: ctx.lines, deal: ctx.deal },
          p14: kind,
          ...(signals.length ? { signals } : {}),
        },
        { push: true },
      )
      .catch((err: any) =>
        this.logger.warn(`notification not sent: ${err?.message || err}`),
      );
  }

  /** One honest line in the customer's language; nothing when a holding message already went out. */
  async sendHoldingLine(
    organizationId: string,
    conversationId: string,
    k: LeadKnowledge,
  ): Promise<string> {
    const blocked = await this.inbox.holdingMessageBlockedReason(
      organizationId,
      conversationId,
    );
    if (blocked) return blocked;
    if (
      !k.lastCustomerAt ||
      Date.now() - k.lastCustomerAt.getTime() >= WINDOW_MS
    )
      return 'window closed';
    // Someone on the team already wrote after the hand-over: stay quiet.
    const [human] = await this.database.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.organizationId, organizationId),
          eq(messages.senderType, 'user'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
          gt(messages.createdAt, new Date(Date.now() - 5 * 60_000)),
          sql`coalesce(${messages.metadata}->>'sentBy', '') <> 'system'`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (human) return 'team already replied';
    const first = firstName(k.customerName);
    const text = first
      ? tr(k.language, 'followupsV3.holding.named', { name: first })
      : tr(k.language, 'followupsV3.holding.plain');
    const fresh = await recordOnce(this.database.db, {
      organizationId,
      kind: 'holding_line',
      dedupeKey: `holding:${conversationId}:${new Date().toISOString().slice(0, 10)}`,
      leadId: k.leadId,
      conversationId,
      payload: { language: k.language },
    });
    if (!fresh) return 'duplicate';
    await this.inbox.sendMessage(
      organizationId,
      'system',
      conversationId,
      JSON.stringify({ message: text, images: [] }),
      {
        isEscalationHolding: true,
        escalationReason: 'P14 hand-over holding line',
        decisionTrace: {
          intent: 'HANDOVER_HOLDING',
          toolsCalled: ['p14_holding_line'],
          language: k.language,
        },
      },
    );
    return 'sent';
  }

  /** Hot-lead alert with the same summary; once per lead per HOT_ALERT_DEDUPE_HOURS. */
  async hotAlert(
    organizationId: string,
    leadId: string,
    conversationId: string,
    signals: HotSignal[],
    refMessageId: string,
  ) {
    if (
      !(await this.settings.on(organizationId, 'hotLeadAlert')) ||
      !signals.length
    )
      return 'off';
    const k = await this.knowledge.load(organizationId, leadId, conversationId);
    if (!k?.assignedUserId) return 'no_assignee';
    const bucket = Math.floor(
      Date.now() / (HOT_ALERT_DEDUPE_HOURS * 3_600_000),
    );
    const fresh = await recordOnce(this.database.db, {
      organizationId,
      kind: 'hot_alert',
      dedupeKey: `hot:${leadId}:${bucket}`,
      leadId,
      conversationId,
      payload: {
        signals,
        messageId: refMessageId,
        assignedUserId: k.assignedUserId,
      },
    });
    if (!fresh) return 'duplicate';
    await this.notify(
      organizationId,
      k.assignedUserId,
      { conversationId, leadId },
      k,
      this.contextFrom(k, null),
      'hot',
      signals,
    );
    return 'sent';
  }
}
