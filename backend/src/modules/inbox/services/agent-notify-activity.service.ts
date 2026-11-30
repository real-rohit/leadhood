import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { conversations } from '../../../core/database/schema/conversations.js';
import { leadActivities, leads } from '../../../core/database/schema/leads.js';
import { users } from '../../../core/database/schema/users.js';

const CUSTOMER_REPLY_DEDUP_MS = 60 * 60 * 1000;

@Injectable()
export class AgentNotifyActivityService {
  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  async logEscalationNotify(params: {
    organizationId: string;
    leadId: string;
    agentUserId: string;
    actionCardUrl?: string | null;
    deliveryStatus?: 'sent' | 'skipped_no_phone';
  }): Promise<void> {
    const [conv] = await this.db
      .select({ aiPausedAt: conversations.aiPausedAt })
      .from(conversations)
      .innerJoin(leads, eq(leads.conversationId, conversations.id))
      .where(eq(leads.id, params.leadId))
      .limit(1);

    const pauseSince = conv?.aiPausedAt;
    if (pauseSince) {
      const [existing] = await this.db
        .select({ id: leadActivities.id })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.leadId, params.leadId),
            eq(leadActivities.organizationId, params.organizationId),
            eq(leadActivities.type, 'agent_notified_escalation'),
            gte(leadActivities.createdAt, pauseSince),
          ),
        )
        .limit(1);
      if (existing) return;
    }

    const agentName = await this.resolveAgentName(params.agentUserId);
    const description =
      params.deliveryStatus === 'skipped_no_phone'
        ? `Escalation alert attempted for ${agentName} — no WhatsApp number on file`
        : `Escalation alert sent to ${agentName} with Action Card link`;

    await this.db.insert(leadActivities).values({
      organizationId: params.organizationId,
      leadId: params.leadId,
      type: 'agent_notified_escalation',
      description,
      metadata: {
        channel: 'whatsapp',
        agentUserId: params.agentUserId,
        agentName,
        notificationKind: 'escalation',
        actionCardUrl: params.actionCardUrl || null,
        deliveryStatus: params.deliveryStatus || 'sent',
      },
    });
  }

  async logCustomerReplyNotify(params: {
    organizationId: string;
    leadId: string;
    agentUserId: string;
    actionCardUrl?: string | null;
    deliveryStatus?: 'sent' | 'skipped_no_phone';
  }): Promise<void> {
    const agentName = await this.resolveAgentName(params.agentUserId);
    const windowStart = new Date(Date.now() - CUSTOMER_REPLY_DEDUP_MS);

    const [recent] = await this.db
      .select()
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, params.leadId),
          eq(leadActivities.organizationId, params.organizationId),
          eq(leadActivities.type, 'agent_notified_customer_reply'),
          gte(leadActivities.createdAt, windowStart),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(1);

    if (recent) {
      const meta = (recent.metadata as Record<string, unknown>) || {};
      const pingCount = Number(meta.pingCount || 1) + 1;
      await this.db
        .update(leadActivities)
        .set({
          description: `Customer replied while AI paused — ${pingCount} pings to ${agentName} in last hour`,
          metadata: {
            ...meta,
            pingCount,
            lastPingAt: new Date().toISOString(),
            agentName,
          },
        })
        .where(eq(leadActivities.id, recent.id));
      return;
    }

    const description =
      params.deliveryStatus === 'skipped_no_phone'
        ? `Customer replied while AI paused — notify attempted for ${agentName} (no WhatsApp number)`
        : `Customer replied while AI paused — ping sent to ${agentName}`;

    await this.db.insert(leadActivities).values({
      organizationId: params.organizationId,
      leadId: params.leadId,
      type: 'agent_notified_customer_reply',
      description,
      metadata: {
        channel: 'whatsapp',
        agentUserId: params.agentUserId,
        agentName,
        notificationKind: 'customer_reply',
        pingCount: 1,
        lastPingAt: new Date().toISOString(),
        actionCardUrl: params.actionCardUrl || null,
        deliveryStatus: params.deliveryStatus || 'sent',
      },
    });
  }

  private async resolveAgentName(agentUserId: string): Promise<string> {
    const [agent] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, agentUserId))
      .limit(1);
    return agent?.name || 'Agent';
  }
}
