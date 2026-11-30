import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { users } from '../../../core/database/schema/users.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { TradingService } from '../trading.service.js';
import type { TradingSettings } from '../trading.types.js';
import { TRADE_SEND_PORT, type TradeSendInput, type TradeSendPort, type TradeSendResult } from './trade-send.port.js';

/** Last 10 digits: Indian numbers stored with or without +91 compare equal. */
export const phoneKey = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);

/**
 * Internal alerts for the trading desk: approvers, WhatsApp to owners from the org's operations
 * number (default agent notifier), app notifications, tasks, and the one send path to customers /
 * vendors (A's TradeSendService through TRADE_SEND_PORT; no provider → a `draft` event).
 */
@Injectable()
export class TradeAlertsService {
  private readonly logger = new Logger(TradeAlertsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly trading: TradingService,
    private readonly notifications: NotificationsService,
    @InjectQueue('outbound-messages') private readonly outbound: Queue,
    @Optional() @Inject(TRADE_SEND_PORT) private readonly sender?: TradeSendPort,
  ) {}

  /** Members with role owner (optionally admin too). */
  async managers(orgId: string, withAdmins = false): Promise<string[]> {
    const rows = await this.db.db
      .select({ userId: organizationMemberships.userId, role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, orgId), inArray(organizationMemberships.role, (withAdmins ? ['owner', 'admin'] : ['owner']) as ('owner' | 'admin')[])));
    return [...new Set(rows.map((r) => r.userId))];
  }

  /** settings.approverUserIds, else the org owners. */
  async approvers(orgId: string, settings?: TradingSettings): Promise<string[]> {
    const s = settings ?? (await this.trading.getSettings(orgId));
    if (s.approverUserIds.length) return s.approverUserIds;
    const owners = await this.managers(orgId);
    return owners.length ? owners : this.managers(orgId, true);
  }

  /** System actions on other modules (PI, PO) run as the first owner. */
  async ownerScope(orgId: string): Promise<{ userId: string; role: string }> {
    const [owner] = await this.managers(orgId);
    if (!owner) {
      const [admin] = await this.managers(orgId, true);
      return { userId: admin, role: 'admin' };
    }
    return { userId: owner, role: 'owner' };
  }

  /** Approver user whose WhatsApp number (users.profile.whatsappNumber) matches `phone`. */
  async approverByPhone(orgId: string, phone: string): Promise<string | null> {
    const key = phoneKey(phone);
    if (key.length < 10) return null;
    const ids = await this.approvers(orgId);
    if (!ids.length) return null;
    const people = await this.db.db.select({ id: users.id, profile: users.profile }).from(users).where(inArray(users.id, ids));
    const hit = people.find((p) => phoneKey((p.profile as Record<string, unknown> | null)?.whatsappNumber) === key);
    return hit?.id ?? null;
  }

  /** One WhatsApp text per user with a WhatsApp number, from the operations number; plus an app notification. */
  async notify(orgId: string, userIds: string[], title: string, text: string, meta: Record<string, unknown> = {}): Promise<{ whatsapp: number }> {
    if (!userIds.length) return { whatsapp: 0 };
    await Promise.all(
      userIds.map((u) =>
        this.notifications.createNotification(orgId, u, title, text, 'workflow_alert', { ...meta, kind: 'trading' }).catch((e: Error) => this.logger.warn(`trade notification failed: ${e.message}`)),
      ),
    );
    const [notifier] = await this.db.db
      .select({ providerInstanceId: whatsappInstances.providerInstanceId, provider: whatsappInstances.provider, metadata: whatsappInstances.metadata })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, orgId), eq(whatsappInstances.isDefaultAgentNotifier, true)))
      .limit(1);
    if (!notifier) {
      this.logger.warn(`trading alert for org ${orgId}: no operations (default notifier) number, WhatsApp skipped`);
      return { whatsapp: 0 };
    }
    const people = await this.db.db.select({ id: users.id, profile: users.profile }).from(users).where(inArray(users.id, userIds));
    let sent = 0;
    for (const p of people) {
      const raw = (p.profile as Record<string, unknown> | null)?.whatsappNumber;
      const to = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
      if (!to) continue;
      try {
        await this.outbound.add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.providerInstanceId,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to,
          type: 'text',
          text,
          organizationId: orgId,
        });
        sent++;
      } catch (e) {
        this.logger.warn(`trading WhatsApp alert to ${p.id} not queued: ${(e as Error).message}`);
      }
    }
    return { whatsapp: sent };
  }

  async createTask(
    orgId: string,
    t: { title: string; description?: string; assignees: string[]; dealId: string; leadId?: string | null; taskType: string; priority?: 'low' | 'medium' | 'high' | 'urgent'; dueAt?: Date },
  ): Promise<string[]> {
    const assignees = t.assignees.length ? t.assignees : [null];
    try {
      const rows = await this.db.db
        .insert(tasks)
        .values(
          assignees.map((userId) => ({
            organizationId: orgId,
            title: t.title.slice(0, 255),
            description: [t.description, `Open: /dashboard/trading?deal=${t.dealId}`].filter(Boolean).join('\n').slice(0, 2000),
            status: 'todo' as const,
            priority: t.priority ?? ('high' as const),
            assignedToId: userId,
            leadId: t.leadId ?? null,
            taskType: t.taskType,
            source: 'trading',
            dueAt: t.dueAt ?? new Date(),
            metadata: { dealId: t.dealId, kind: t.taskType, link: `/dashboard/trading?deal=${t.dealId}` },
          })),
        )
        .returning({ id: tasks.id });
      return rows.map((r) => r.id);
    } catch (e) {
      this.logger.warn(`trading task "${t.taskType}" for deal ${t.dealId} failed: ${(e as Error).message}`);
      return [];
    }
  }

  /** The only way B sends to a customer / vendor: A's TradeSendService, else a logged draft. */
  async sendOrDraft(orgId: string, input: TradeSendInput): Promise<TradeSendResult> {
    if (this.sender) {
      const res = await this.sender.send(orgId, input);
      if (!res.sent) {
        await this.trading.logEvent(orgId, input.dealId, {
          kind: res.blocked ? 'blocked_send' : 'draft',
          actor: 'bot',
          reason: res.blocked ?? 'Message saved as a draft.',
          data: { purpose: input.purpose, to: input.to, vendorLeadId: input.vendorLeadId ?? null, draftId: res.draftId ?? null },
        });
      }
      return res;
    }
    await this.trading.logEvent(orgId, input.dealId, {
      kind: 'draft',
      actor: 'bot',
      reason: 'Send path not connected yet: message saved as a draft.',
      data: { purpose: input.purpose, to: input.to, vendorLeadId: input.vendorLeadId ?? null, text: input.text, media: input.media ?? [] },
    });
    return { sent: false, draftId: undefined };
  }
}
