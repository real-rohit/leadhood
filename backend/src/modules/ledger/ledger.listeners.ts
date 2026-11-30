import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations } from '../../core/database/schema/conversations.js';
import {
  leadActivities,
  leadStages,
} from '../../core/database/schema/leads.js';
import {
  ASSISTANT_LEAD_HANDOFF_EVENT,
  ASSISTANT_QUOTE_SENT_EVENT,
  type AssistantLeadHandoffEvent,
  type AssistantQuoteSentEvent,
} from '../assistant/assistant-events.js';
import {
  TEAM_OUTBOUND_MESSAGE_EVENT,
  type TeamOutboundMessageEvent,
} from '../inbox/utils/promise-task.util.js';
import { LEDGER_DOMAIN_EVENT } from './contracts.js';
import { clipText } from './ledger-row.util.js';
import { LedgerService } from './ledger.service.js';

/** What DomainEventsService hands over (a subset of its DomainEvent). */
export interface LedgerDomainEvent {
  organizationId: string;
  type: string;
  entity?: string;
  entityId?: string | null;
  leadId?: string | null;
  payload?: Record<string, unknown>;
  causedBy?: { kind?: string; userId?: string | null } | null;
}

const minute = (d = new Date()) => d.toISOString().slice(0, 16);

/**
 * Event writers that listen to moments the app already raises, so no big service changes
 * (chat brain v3 P1). Every handler is a no-op while the org's ledger is off (LedgerService.append
 * drops new event types then) and never throws.
 */
@Injectable()
export class LedgerListeners {
  private readonly logger = new Logger(LedgerListeners.name);

  constructor(
    private readonly ledger: LedgerService,
    private readonly database: DatabaseService,
  ) {}

  /** A person on the team wrote to the customer (inbox or phone): human_reply. */
  @OnEvent(TEAM_OUTBOUND_MESSAGE_EVENT, { async: true })
  async onTeamOutbound(e: TeamOutboundMessageEvent): Promise<void> {
    try {
      if (!e?.organizationId || !(await this.ledger.enabled(e.organizationId)))
        return;
      const [conv] = await this.database.db
        .select({ aiStatus: conversations.aiStatus })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, e.conversationId),
            eq(conversations.organizationId, e.organizationId),
          ),
        )
        .limit(1);
      await this.ledger.append({
        organizationId: e.organizationId,
        type: 'human_reply',
        leadId: e.leadId,
        conversationId: e.conversationId,
        actorKind: await this.ledger.actorKindForUser(
          e.organizationId,
          e.userId,
        ),
        actorId: e.userId,
        channel:
          typeof e.metadata?.channel === 'string' ? e.metadata.channel : null,
        sourceRef: e.messageId ? `messages:${e.messageId}` : null,
        payload: {
          messageId: e.messageId,
          chars: typeof e.content === 'string' ? e.content.length : 0,
          // The AI's state of the chat when the person wrote: active / paused_by_system / paused_by_human…
          aiStatus: conv?.aiStatus ?? null,
        },
        dedupeKey: e.messageId ? `human_reply:${e.messageId}` : null,
        at: e.at,
      });
    } catch (err) {
      this.logger.warn(
        `human_reply not logged: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** The AI escalated (bot / routing) → handoff; a person moved a paused chat to someone → takeover. */
  @OnEvent(ASSISTANT_LEAD_HANDOFF_EVENT, { async: true })
  async onHandoff(e: AssistantLeadHandoffEvent): Promise<void> {
    try {
      if (!e?.organizationId) return;
      const byAi = e.source === 'bot' || e.source === 'routing';
      const type = byAi ? 'handoff' : 'takeover';
      await this.ledger.append({
        organizationId: e.organizationId,
        type,
        leadId: e.leadId,
        conversationId: e.conversationId,
        actorKind: byAi
          ? e.source === 'bot'
            ? 'ai'
            : 'system'
          : await this.ledger.actorKindForUser(
              e.organizationId,
              e.assignedUserId,
            ),
        actorId: byAi ? null : e.assignedUserId,
        sourceRef: e.taskId
          ? `tasks:${e.taskId}`
          : `conversations:${e.conversationId}`,
        payload: {
          source: e.source,
          category: e.category ?? null,
          assignedUserId: e.assignedUserId ?? null,
          taskId: e.taskId ?? null,
          // System-written reason line (never customer text); short.
          reason: clipText(e.reason, 160),
        },
        dedupeKey: `${type}:${e.conversationId}:${e.taskId ?? minute()}`,
      });
    } catch (err) {
      this.logger.warn(
        `handoff not logged: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** A proforma (quote) went to the customer: outcome proforma_sent. */
  @OnEvent(ASSISTANT_QUOTE_SENT_EVENT, { async: true })
  async onQuoteSent(e: AssistantQuoteSentEvent): Promise<void> {
    try {
      if (!e?.organizationId || !e.proformaId) return;
      await this.ledger.append({
        organizationId: e.organizationId,
        type: 'outcome',
        leadId: e.leadId,
        conversationId: e.conversationId,
        actorKind: e.sentByUserId
          ? await this.ledger.actorKindForUser(e.organizationId, e.sentByUserId)
          : 'system',
        actorId: e.sentByUserId,
        sourceRef: `proforma_invoices:${e.proformaId}`,
        payload: {
          kind: 'proforma_sent',
          proformaId: e.proformaId,
          total: e.total ?? null,
          currency: e.currency ?? null,
        },
        dedupeKey: `outcome:proforma_sent:${e.proformaId}`,
      });
    } catch (err) {
      this.logger.warn(
        `proforma_sent not logged: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /**
   * Business moments from DomainEventsService (raised before its aiEmployeesV2 check): stage changes
   * (won / lost + the activity row holding the reason) and proforma accepted / rejected / paid.
   */
  @OnEvent(LEDGER_DOMAIN_EVENT, { async: true })
  async onDomainEvent(e: LedgerDomainEvent): Promise<void> {
    try {
      if (!e?.organizationId || !(await this.ledger.enabled(e.organizationId)))
        return;
      const p = e.payload ?? {};
      const human =
        e.causedBy?.kind === 'human' && e.causedBy.userId
          ? e.causedBy.userId
          : null;
      const actorKind = human
        ? await this.ledger.actorKindForUser(e.organizationId, human)
        : p.source === 'ai_agent'
          ? 'ai'
          : 'system';
      if (
        e.type === 'lead.stage_changed' &&
        e.leadId &&
        typeof p.toStageId === 'string'
      ) {
        const outcome = await this.stageOutcome(e.organizationId, e.leadId, p);
        await this.ledger.append({
          organizationId: e.organizationId,
          type: 'outcome',
          leadId: e.leadId,
          actorKind,
          actorId: human,
          sourceRef: outcome.activityId
            ? `lead_activities:${outcome.activityId}`
            : `leads:${e.leadId}`,
          payload: {
            kind: outcome.kind,
            fromStageId: p.fromStageId ?? null,
            toStageId: p.toStageId,
            toStageKind: outcome.stageKind,
            source: p.source ?? null,
            ...(outcome.kind === 'lost'
              ? {
                  reasonRef: outcome.activityId
                    ? `lead_activities:${outcome.activityId}`
                    : null,
                }
              : {}),
          },
          // The stage helper and the generic emit can both report one move: same key, one row.
          dedupeKey: `outcome:stage:${e.leadId}:${p.toStageId}:${minute()}`,
        });
        return;
      }
      const proformaKinds: Record<string, string> = {
        'proforma.accepted': 'proforma_accepted',
        'proforma.rejected': 'proforma_rejected',
        'proforma.paid': 'proforma_paid',
      };
      if (proformaKinds[e.type] && e.entityId) {
        await this.ledger.append({
          organizationId: e.organizationId,
          type: 'outcome',
          leadId: e.leadId ?? null,
          actorKind,
          actorId: human,
          sourceRef: `proforma_invoices:${e.entityId}`,
          payload: {
            kind: proformaKinds[e.type],
            proformaId: e.entityId,
            via: p.via ?? null,
          },
          dedupeKey: `outcome:${proformaKinds[e.type]}:${e.entityId}`,
        });
      }
    } catch (err) {
      this.logger.warn(
        `domain outcome not logged: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** won / lost / stage_changed, plus the stage_change activity row (its description holds a lost reason). */
  private async stageOutcome(
    organizationId: string,
    leadId: string,
    p: Record<string, unknown>,
  ): Promise<{
    kind: string;
    stageKind: string | null;
    activityId: string | null;
  }> {
    let stageKind = typeof p.toStageKind === 'string' ? p.toStageKind : null;
    if (!stageKind) {
      const [s] = await this.database.db
        .select({ kind: leadStages.kind })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.id, String(p.toStageId)),
            eq(leadStages.organizationId, organizationId),
          ),
        )
        .limit(1);
      stageKind = s?.kind ?? null;
    }
    const [act] = await this.database.db
      .select({ id: leadActivities.id })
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
    const kind =
      stageKind === 'won'
        ? 'won'
        : stageKind === 'lost'
          ? 'lost'
          : 'stage_changed';
    return { kind, stageKind, activityId: act?.id ?? null };
  }
}
