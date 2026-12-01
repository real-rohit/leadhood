import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { notifications } from '../../core/database/schema/notifications.js';
import { eq, and, desc, isNull } from 'drizzle-orm';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { FcmPushService } from './fcm-push.service.js';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly fcmPush: FcmPushService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /**
   * Newest unread, capped: some users have 20k+ unread and the bell only shows "99+".
   * Sending them all made every bell refresh ~1s and several MB.
   */
  async getUnread(organizationId: string, userId: string) {
    return this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, userId),
          isNull(notifications.readAt),
          isNull(notifications.deletedAt),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(200);
  }

  async getAll(organizationId: string, userId: string) {
    return this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, userId),
          isNull(notifications.deletedAt),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(100);
  }

  async markAsRead(organizationId: string, userId: string, id: string) {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, userId),
        ),
      )
      .returning();

    if (updated.length === 0) {
      throw new NotFoundException('Notification not found');
    }

    this.realtimeGateway.server
      .to(`user_${userId}`)
      .emit('notification_updated', updated[0]);

    return updated[0];
  }

  async markAllAsRead(organizationId: string, userId: string) {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, userId),
          isNull(notifications.readAt),
          isNull(notifications.deletedAt),
        ),
      )
      .returning();

    this.realtimeGateway.server
      .to(`user_${userId}`)
      .emit('notifications_all_read');

    return { count: updated.length };
  }

  async createNotification(
    organizationId: string,
    userId: string,
    title: string,
    content: string,
    type:
      | 'workflow_alert'
      | 'lead_assigned'
      | 'message_received'
      | 'task_due'
      | 'ai_spend_cap_exceeded'
      | 'ai_tuneup_due'
      | 'ai_budget_alert'
      | 'hunt_match',
    metadata: Record<string, any> = {},
    options?: { push?: boolean },
  ) {
    const [notification] = await this.db
      .insert(notifications)
      .values({
        organizationId,
        userId,
        title,
        content,
        type,
        metadata,
      })
      .returning();

    // Only the recipient's sockets: an org-wide emit made every open tab and phone refetch
    // its own notifications for each one (a 4k-lead bulk reassign = ~8 req/s per viewer).
    this.realtimeGateway.emitToUser(
      organizationId,
      userId,
      'notification_created',
      {
        userId,
        organizationId,
        notification,
      },
    );

    // Best-effort FCM — never fail the caller if push delivery breaks.
    if (options?.push !== false) {
      const opsRecordId = metadata.opsRecordId || metadata.recordId;
      const conversationId = metadata.conversationId
        ? String(metadata.conversationId)
        : '';
      // Prefer conversation for chat taps; otherwise ops record / task for deep links.
      const payload = conversationId
        ? conversationId
        : opsRecordId
          ? `ops_record|${opsRecordId}`
          : metadata.taskId
            ? `task_reminder|${metadata.taskId}`
            : '';
      void this.fcmPush
        .sendToUser(userId, {
          title,
          body: content,
          organizationId,
          data: {
            type: opsRecordId ? 'ops_record' : type,
            notificationId: notification.id,
            conversationId,
            leadId: metadata.leadId ? String(metadata.leadId) : '',
            taskId: metadata.taskId ? String(metadata.taskId) : '',
            recordId: opsRecordId ? String(opsRecordId) : '',
            opsRecordId: opsRecordId ? String(opsRecordId) : '',
            event: metadata.event ? String(metadata.event) : '',
            payload,
          },
        })
        .catch((err) =>
          this.logger.warn(`FCM push after notification failed: ${String(err)}`),
        );
    }

    return notification;
  }

  /**
   * Push-only alert for inbound customer messages (no DB row flood).
   * Used when the assigned agent may have the app backgrounded.
   */
  async pushIncomingMessage(
    userId: string,
    opts: {
      title: string;
      body: string;
      conversationId: string;
      leadId?: string | null;
      organizationId?: string | null;
    },
  ) {
    try {
      await this.fcmPush.sendToUser(userId, {
        title: opts.title,
        body: opts.body,
        organizationId: opts.organizationId,
        data: {
          type: 'message_received',
          conversationId: opts.conversationId,
          leadId: opts.leadId ? String(opts.leadId) : '',
          payload: opts.conversationId,
        },
      });
    } catch (err) {
      this.logger.warn(`Incoming message FCM failed: ${String(err)}`);
    }
  }
}
